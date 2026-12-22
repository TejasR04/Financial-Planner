from datetime import datetime, timezone
from dataclasses import replace
import asyncio
from contextlib import suppress
import json
import logging
import re
from typing import Callable, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.agent import AgentOrchestrator, GeminiConfigurationError, GeminiTemporaryError
from app.ai.context import build_user_financial_context
from app.ai.privacy import redact_message
from app.ai.tools.activity_tools import ActivityScope
from app.api.deps import get_current_user, get_db
from app.domain.entities import Liability, User
from app.core.rate_limit import PerKeyConcurrencyLimiter, SlidingWindowRateLimiter
from app.persistence.repositories.agent_message_repository import (
    AgentConversationRepository,
    AgentMessageRepository,
)
from app.persistence.snapshot_builder import build_financial_snapshot

router = APIRouter(prefix="/agent", tags=["agent"])
logger = logging.getLogger("meridian.agent")


class ChatHistoryEntry(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    conversation_id: UUID | None = None
    time_zone: str | None = Field(default=None, max_length=100)
    history: list[ChatHistoryEntry] = Field(default_factory=list, max_length=30)


class ChatResponse(BaseModel):
    conversation_id: str
    reply: str
    tool_calls: list[dict]
    structured_results: list[dict]


class AgentMessageResponse(BaseModel):
    id: str
    role: Literal["user", "assistant"]
    content: str
    created_at: datetime


class AgentConversationResponse(BaseModel):
    id: str
    title: str
    created_at: datetime
    updated_at: datetime
    message_count: int


chat_rate_limiter = SlidingWindowRateLimiter(limit=10, window_seconds=60)
chat_concurrency_limiter = PerKeyConcurrencyLimiter(limit=1)
_FOLLOW_UP_WORDS = re.compile(
    r"\b(compare to|compared to|previous months?|prior months?|past months?|other months?|"
    r"what about (?:last|this|the same)|how about (?:last|this|the same)|"
    r"same period|those months?|historical average)\b",
    re.IGNORECASE,
)


def _activity_selection_query(message: str, history: list[dict[str, str]]) -> str:
    """Carry a user topic through a chain of comparison/follow-up requests."""
    if not _FOLLOW_UP_WORDS.search(message):
        return message
    parts = [message]
    for item in reversed(history):
        if item.get("role") != "user":
            continue
        prior = item["content"]
        parts.append(f"Prior user request: {prior}")
        if not _FOLLOW_UP_WORDS.search(prior):
            break
    return "\n".join(parts)


def _conversation_title(message: str) -> str:
    title = " ".join(message.split())
    if len(title) <= 80:
        return title
    return f"{title[:77].rstrip()}..."


def _message_response(row) -> AgentMessageResponse:
    return AgentMessageResponse(
        id=str(row.id), role=row.role, content=row.content, created_at=row.created_at
    )


def _chat_local_now(time_zone: str | None, instant: datetime | None = None) -> tuple[datetime, str]:
    """Resolve the current instant in the browser's timezone, or server local time."""
    instant = instant or datetime.now(timezone.utc)
    if time_zone:
        try:
            return instant.astimezone(ZoneInfo(time_zone)), time_zone
        except (ValueError, ZoneInfoNotFoundError):
            pass
    local_now = instant.astimezone()
    return local_now, local_now.tzname() or "system local"


@router.get("/conversations", response_model=list[AgentConversationResponse])
async def conversations(
    current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list[AgentConversationResponse]:
    rows = await AgentConversationRepository(db).list_for_user(current_user.id)
    return [
        AgentConversationResponse(
            id=str(conversation.id),
            title=conversation.title,
            created_at=conversation.created_at,
            updated_at=conversation.updated_at,
            message_count=message_count,
        )
        for conversation, message_count in rows
    ]


@router.get(
    "/conversations/{conversation_id}/messages",
    response_model=list[AgentMessageResponse],
)
async def conversation_messages(
    conversation_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[AgentMessageResponse]:
    conversation = await AgentConversationRepository(db).get_for_user(
        current_user.id, conversation_id
    )
    if conversation is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
    rows = await AgentMessageRepository(db).list_for_conversation(
        current_user.id, conversation_id, limit=100
    )
    return [_message_response(row) for row in rows]


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Response:
    repository = AgentConversationRepository(db)
    conversation = await repository.get_for_user(current_user.id, conversation_id)
    if conversation is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
    await repository.delete(conversation)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/history", response_model=list[AgentMessageResponse])
async def history(
    current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list[AgentMessageResponse]:
    conversations = await AgentConversationRepository(db).list_for_user(current_user.id, limit=1)
    if not conversations:
        return []
    rows = await AgentMessageRepository(db).list_for_conversation(
        current_user.id, conversations[0][0].id
    )
    return [_message_response(row) for row in rows]


@router.delete("/history", status_code=status.HTTP_204_NO_CONTENT)
async def clear_history(
    current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> Response:
    await AgentMessageRepository(db).clear_all(current_user.id)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/chat", response_model=ChatResponse)
async def chat(
    body: ChatRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ChatResponse:
    return await _run_chat(body, current_user, db)


async def _run_chat(
    body: ChatRequest,
    current_user: User,
    db: AsyncSession,
    on_progress: Callable[[str], None] | None = None,
) -> ChatResponse:
    user_key = str(current_user.id)
    if not chat_rate_limiter.allow(user_key):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many assistant requests.")
    if not chat_concurrency_limiter.acquire(user_key):
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="An assistant request is already running.")
    try:
        if on_progress:
            on_progress("Reading your saved finances")
        try:
            orchestrator = AgentOrchestrator()
        except GeminiConfigurationError as exc:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc

        message = redact_message(body.message.strip())
        message_repo = AgentMessageRepository(db)
        conversation_repo = AgentConversationRepository(db)
        if body.conversation_id is None:
            conversation = await conversation_repo.create(
                current_user.id, _conversation_title(message)
            )
        else:
            conversation = await conversation_repo.get_for_user(
                current_user.id, body.conversation_id
            )
            if conversation is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found."
                )
        conversation_history = []
        if _FOLLOW_UP_WORDS.search(message):
            if body.conversation_id is None:
                conversation_history = [item.model_dump() for item in body.history[-6:]]
            else:
                stored = await message_repo.list_for_conversation(current_user.id, conversation.id, limit=6)
                conversation_history = [{"role": row.role, "content": row.content} for row in stored]
        local_now, _ = _chat_local_now(body.time_zone)
        snapshot = await build_financial_snapshot(db, current_user.id, as_of=local_now.date())
        selection_query = _activity_selection_query(message, conversation_history)
        user_context = await build_user_financial_context(
            db, snapshot, selection_query
        )

        private_labels = [label for account in snapshot.accounts for label in (
            account.name, account.external_account_id, str(account.id),
        )]
        private_labels.extend(source.name for source in snapshot.income_sources)
        private_labels.extend([current_user.email, current_user.full_name])
        debt_details = {liability.account_id: liability for liability in snapshot.liabilities}
        outstanding_debts = tuple(
            replace(debt_details[account.id], principal=abs(account.balance))
            if account.id in debt_details else
            Liability(account.id, account.id, abs(account.balance), None, None, None, None)
            for account in snapshot.accounts if account.is_outstanding_debt
        )
        try:
            result = await orchestrator.handle_message_scoped(
                redact_message(message, private_labels), user_context,
                ActivityScope(db, current_user.id, snapshot.as_of, outstanding_debts),
                on_progress=on_progress,
            )
        except GeminiTemporaryError as exc:
            logger.warning("gemini_temporarily_unavailable", extra={"user_id": user_key})
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Gemini is temporarily busy. Please try again in a moment.",
            ) from exc
        except Exception as exc:
            logger.error("gemini_request_failed", extra={"user_id": user_key})
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Gemini could not complete the analysis. Please try again.",
            ) from exc
        if not result.reply.strip():
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Gemini returned an empty analysis. Please try again.",
            )

        await message_repo.append(current_user.id, conversation.id, "user", message)
        await message_repo.append(current_user.id, conversation.id, "assistant", result.reply)
        await message_repo.prune(current_user.id, conversation.id)
        await conversation_repo.touch(conversation)
        await db.commit()
        return ChatResponse(
            conversation_id=str(conversation.id),
            reply=result.reply, tool_calls=result.tool_calls, structured_results=result.structured_results
        )
    finally:
        chat_concurrency_limiter.release(user_key)


@router.post("/chat/stream")
async def chat_stream(
    body: ChatRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """Newline-delimited progress events and the final saved chat response."""
    async def events():
        queue: asyncio.Queue[dict | None] = asyncio.Queue()

        def progress(label: str) -> None:
            queue.put_nowait({"type": "status", "label": label})

        async def worker() -> None:
            try:
                result = await _run_chat(body, current_user, db, progress)
                queue.put_nowait({"type": "complete", "data": result.model_dump(mode="json")})
            except HTTPException as exc:
                queue.put_nowait({"type": "error", "message": str(exc.detail)})
            except Exception:
                logger.exception("gemini_stream_failed", extra={"user_id": str(current_user.id)})
                queue.put_nowait({"type": "error", "message": "Meri could not complete the analysis. Please try again."})
            finally:
                queue.put_nowait(None)

        task = asyncio.create_task(worker())
        try:
            while True:
                event = await queue.get()
                if event is None:
                    break
                yield json.dumps(event, separators=(",", ":")) + "\n"
        finally:
            if not task.done():
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task

    return StreamingResponse(events(), media_type="application/x-ndjson", headers={
        "Cache-Control": "no-cache", "X-Accel-Buffering": "no",
    })
