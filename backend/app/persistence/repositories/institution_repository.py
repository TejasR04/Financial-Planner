from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID, uuid4

from sqlalchemy import select

from app.core.crypto import decrypt_secret, encrypt_secret
from app.core.exceptions import NotFoundError, ProviderError
from app.domain.entities import Institution
from app.domain.enums import InstitutionStatus, ProviderType
from app.persistence.models import InstitutionModel
from app.persistence.repositories.base import BaseRepository


class InstitutionRepository(BaseRepository[InstitutionModel]):
    model = InstitutionModel

    async def name_map_for_user(self, user_id: UUID) -> dict[UUID, str]:
        """Return {institution_id: name} for every institution owned by the
        user. Used to enrich AccountResponse with a human-readable
        institution name without adding a persistence concern to the
        Account domain entity.
        """
        query = select(InstitutionModel.id, InstitutionModel.name).where(
            InstitutionModel.user_id == user_id
        )
        result = await self.session.execute(query)
        return {row.id: row.name for row in result.all()}

    async def get_by_external_item_id(self, external_item_id: str) -> InstitutionModel | None:
        query = select(InstitutionModel).where(InstitutionModel.external_item_id == external_item_id)
        result = await self.session.execute(query)
        return result.scalar_one_or_none()

    async def list_plaid_for_user(self, user_id: UUID) -> list[Institution]:
        query = select(InstitutionModel).where(
            InstitutionModel.user_id == user_id,
            InstitutionModel.provider == ProviderType.PLAID.value,
        )
        result = await self.session.execute(query.order_by(InstitutionModel.name))
        return [_to_domain(row) for row in result.scalars().all()]

    async def list_for_user(self, user_id: UUID) -> list[Institution]:
        result = await self.session.execute(
            select(InstitutionModel)
            .where(InstitutionModel.user_id == user_id)
            .order_by(InstitutionModel.name, InstitutionModel.id)
        )
        return [_to_domain(row) for row in result.scalars().all()]

    async def get_for_user(self, user_id: UUID, institution_id: UUID) -> Institution:
        result = await self.session.execute(
            select(InstitutionModel).where(
                InstitutionModel.id == institution_id,
                InstitutionModel.user_id == user_id,
            )
        )
        row = result.scalar_one_or_none()
        if row is None:
            raise NotFoundError("Institution", str(institution_id))
        return _to_domain(row)

    async def lock_for_sync(
        self,
        user_id: UUID,
        institution_id: UUID,
        expected_cursor: str | None,
    ) -> Institution | None:
        """Lock immediately before applying a patch if its cursor is current.

        Remote provider reads happen before this call. A cursor mismatch means
        another sync already committed a newer patch and this stale response
        must be discarded.
        """
        cursor_matches = (
            InstitutionModel.plaid_sync_cursor.is_(None)
            if expected_cursor is None
            else InstitutionModel.plaid_sync_cursor == expected_cursor
        )
        result = await self.session.execute(
            select(InstitutionModel)
            .where(
                InstitutionModel.id == institution_id,
                InstitutionModel.user_id == user_id,
                InstitutionModel.provider == ProviderType.PLAID.value,
                cursor_matches,
            )
            .with_for_update()
        )
        row = result.scalar_one_or_none()
        if row is None:
            existing = await self.session.scalar(
                select(InstitutionModel.id).where(
                    InstitutionModel.id == institution_id,
                    InstitutionModel.user_id == user_id,
                    InstitutionModel.provider == ProviderType.PLAID.value,
                )
            )
            if existing is None:
                raise NotFoundError("Institution", str(institution_id))
            return None
        return _to_domain(row)

    async def delete_for_user(self, user_id: UUID, institution_id: UUID) -> None:
        result = await self.session.execute(
            select(InstitutionModel).where(
                InstitutionModel.id == institution_id,
                InstitutionModel.user_id == user_id,
            )
        )
        row = result.scalar_one_or_none()
        if row is None:
            raise NotFoundError("Institution", str(institution_id))
        await self.session.delete(row)
        await self.session.flush()

    async def get_sync_cursor(self, institution_id: UUID) -> str | None:
        row = await self._get_or_raise("Institution", institution_id)
        return row.plaid_sync_cursor

    async def mark_sync_success(self, institution_id: UUID, cursor: str | None, *, partial: bool = False) -> Institution:
        row = await self._get_or_raise("Institution", institution_id)
        row.plaid_sync_cursor = cursor
        row.status = (InstitutionStatus.PARTIAL if partial else InstitutionStatus.HEALTHY).value
        row.last_synced_at = datetime.now(timezone.utc)
        await self.session.flush()
        return _to_domain(row)

    async def mark_sync_error(self, institution_id: UUID) -> Institution:
        row = await self._get_or_raise("Institution", institution_id)
        row.status = InstitutionStatus.ERROR.value
        await self.session.flush()
        return _to_domain(row)

    async def create_from_plaid(
        self,
        user_id: UUID,
        name: str,
        external_item_id: str,
        access_token: str,
    ) -> Institution:
        """Persist a newly-linked Plaid Item. `access_token` is encrypted
        before it ever reaches the session/DB and the plaintext is never
        returned — callers get back the domain `Institution`, which has no
        token field at all.
        """
        try:
            encrypted_token = encrypt_secret(access_token)
        except RuntimeError as exc:
            # Misconfigured PLAID_TOKEN_ENCRYPTION_KEY — surface as a clean
            # 502 rather than a raw 500 with an internal traceback.
            raise ProviderError(str(exc)) from exc

        row = InstitutionModel(
            id=uuid4(),
            user_id=user_id,
            name=name,
            provider=ProviderType.PLAID.value,
            status=InstitutionStatus.HEALTHY.value,
            external_item_id=external_item_id,
            plaid_access_token_encrypted=encrypted_token,
        )
        self.session.add(row)
        await self.session.flush()
        return _to_domain(row)

    async def get_decrypted_access_token(self, institution_id: UUID) -> str:
        """Only call this from within PlaidProvider. Everywhere else should
        work with the domain Institution, which never carries the token."""
        row = await self._get_or_raise("Institution", institution_id)
        if row.plaid_access_token_encrypted is None:
            raise ValueError(f"Institution {institution_id} has no stored Plaid access token")
        return decrypt_secret(row.plaid_access_token_encrypted)

    async def get_decrypted_access_token_for_user(self, institution_id: UUID, user_id: UUID) -> str:
        """Return an Item token only after confirming it belongs to the
        authenticated user. This is used solely to mint a Link update-mode
        token; the plaintext access token never leaves the backend.
        """
        query = select(InstitutionModel).where(
            InstitutionModel.id == institution_id,
            InstitutionModel.user_id == user_id,
            InstitutionModel.provider == ProviderType.PLAID.value,
        )
        result = await self.session.execute(query)
        row = result.scalar_one_or_none()
        if row is None:
            raise NotFoundError("Institution", str(institution_id))
        if row.plaid_access_token_encrypted is None:
            raise ProviderError("Linked institution cannot be reconnected")
        return decrypt_secret(row.plaid_access_token_encrypted)


def _to_domain(row: InstitutionModel) -> Institution:
    return Institution(
        id=row.id,
        user_id=row.user_id,
        name=row.name,
        provider=ProviderType(row.provider),
        status=InstitutionStatus(row.status),
        last_synced_at=row.last_synced_at,
        external_item_id=row.external_item_id,
    )
