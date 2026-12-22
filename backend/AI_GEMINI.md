# Gemini AI integration

Meridian's `/api/v1/agent/chat` endpoint uses Google's official `google-genai`
Python SDK. The deterministic financial tools remain provider-independent;
the Gemini adapter only translates function declarations, conversation parts,
and function responses.

The UI uses `/api/v1/agent/chat/stream`, which emits newline-delimited JSON
status events while it loads user context or runs a tool, followed by one
complete event containing the saved answer. The non-streaming endpoint remains
available for API clients.

## Configuration

Add these values to `backend/.env` (never commit the key):

```dotenv
GEMINI_API_KEY=your-key-here
GEMINI_MODEL=gemini-3.6-flash
```

The API starts without a key, but `/agent/chat` returns HTTP 503 with an
actionable configuration message until `GEMINI_API_KEY` is present. Restart
the API after changing `.env`:

```bash
docker compose -f backend/docker-compose.yml up --build -d
```

## Tool-calling flow

1. The orchestrator sends the current question with recognized sensitive text
   redacted, aggregate financial context, system instructions, and registered
   Gemini function declarations.
2. Gemini may return one or more function calls.
3. Meridian validates each call with its Pydantic input model and executes the
   deterministic service-backed tool locally.
4. The serialized results are sent back as Gemini function responses.
5. Gemini produces the final natural-language answer. Financial figures must
   come from tool results, not model estimates.

`app/ai/assistant_context.md` is the durable behavior and tool-routing context.
Meridian computes the financial context locally from the signed-in user's
planning profile, assets, debts, income, and spending. Gemini receives totals
and relevant activity summaries for the current question. Merchant and budget
category matching happens locally. Authenticated tools return aggregate cash
flow, budget, and saved-debt payoff results. Individual transactions and
holdings are available in their dedicated Meridian screens.

The web app sends the browser's current timezone with each Meri request. The
API uses the current clock in that timezone to resolve "today" and "this
month". API clients that omit a timezone fall back to the API server's system
timezone. The configured financial timezone is still used by other financial
workflows; it does not set Meri's date.

Conversation messages are stored per user in `agent_messages`; the Insights
view and bottom-right Meri popup share that history and active conversation.
The API uses recent user messages locally to resolve activity follow-ups. Gemini
receives the current question and the resulting activity summary. Free-text
redaction covers recognized formats and matching saved account labels. Users
should keep credentials and account numbers out of chat.

The provider adapter is in
`app/ai/agent.py`; schema conversion and result serialization are in
`app/ai/tool_registry.py`. Provider-free tests use a fake Gemini client, so
they never require a live key.
