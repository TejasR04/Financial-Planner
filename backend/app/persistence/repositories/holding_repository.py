from __future__ import annotations

from uuid import UUID, uuid4

from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy import select

from app.core.exceptions import NotFoundError, ValidationError
from app.domain.entities import Holding
from app.domain.enums import AssetClass
from app.domain.holding_valuation import holding_asset_class
from app.domain.investment_contributions import allocate_contribution
from app.persistence.models import AccountModel, HoldingModel
from app.persistence.repositories.base import BaseRepository


class HoldingRepository(BaseRepository[HoldingModel]):
    model = HoldingModel

    async def add_contribution(self, account_id: UUID, amount: Decimal, today: date) -> None:
        """Called with the manual account locked; the caller updates its balance."""
        result = await self.session.execute(
            select(HoldingModel).where(HoldingModel.account_id == account_id).order_by(HoldingModel.id).with_for_update()
        )
        holdings = list(result.scalars().all())
        unallocated = allocate_contribution(holdings, amount)
        if unallocated > 0:
            cash = next((holding for holding in holdings if holding.symbol == "CUR:USD"), None)
            if cash is None:
                cash = HoldingModel(
                    account_id=account_id, symbol="CUR:USD", quantity=Decimal("0"),
                    cost_basis=Decimal("0"), market_value=Decimal("0"), asset_class="cash",
                    as_of=today, pricing_mode="manual",
                )
                self.session.add(cash)
            cash.quantity += unallocated
            cash.cost_basis += unallocated
            cash.market_value += unallocated
            cash.as_of = today
        await self.session.flush()

    async def list_for_account(self, account_id: UUID) -> list[Holding]:
        result = await self.session.execute(select(HoldingModel).where(HoldingModel.account_id == account_id))
        return [_to_domain(row) for row in result.scalars().all()]

    async def list_for_user(self, user_id: UUID) -> list[Holding]:
        result = await self.session.execute(
            select(HoldingModel)
            .join(AccountModel, AccountModel.id == HoldingModel.account_id)
            .where(
                AccountModel.user_id == user_id,
                AccountModel.archived_at.is_(None),
            )
        )
        return [_to_domain(row) for row in result.scalars().all()]

    async def list_automatic_for_user(self, user_id: UUID) -> list[Holding]:
        result = await self.session.execute(
            select(HoldingModel)
            .join(AccountModel, AccountModel.id == HoldingModel.account_id)
            .where(
                AccountModel.user_id == user_id,
                AccountModel.archived_at.is_(None),
                AccountModel.institution_id.is_(None),
                HoldingModel.pricing_mode == "automatic",
            )
        )
        return [_to_domain(row) for row in result.scalars().all()]

    async def apply_market_price_for_user(
        self, user_id: UUID, holding_id: UUID, price: Decimal, as_of: date
    ) -> Holding:
        row = await self.session.scalar(
            select(HoldingModel)
            .join(AccountModel, AccountModel.id == HoldingModel.account_id)
            .where(
                HoldingModel.id == holding_id,
                AccountModel.user_id == user_id,
                AccountModel.archived_at.is_(None),
                AccountModel.institution_id.is_(None),
                HoldingModel.pricing_mode == "automatic",
            )
        )
        if row is None:
            raise NotFoundError("Automatically priced holding", str(holding_id))
        row.last_price = price
        row.market_value = (price * row.quantity).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        row.as_of = as_of
        await self.session.flush()
        return _to_domain(row)

    async def create(self, holding: Holding) -> Holding:
        row = HoldingModel(
            id=holding.id or uuid4(),
            account_id=holding.account_id,
            symbol=holding.symbol,
            quantity=holding.quantity,
            cost_basis=holding.cost_basis,
            market_value=holding.market_value,
            asset_class=holding.asset_class.value,
            as_of=holding.as_of,
            pricing_mode=holding.pricing_mode,
            last_price=holding.last_price,
            provider_security_id=holding.provider_security_id,
            zero_basis_reported=holding.zero_basis_reported,
            provider_price_date=holding.provider_price_date,
        )
        self.session.add(row)
        await self.session.flush()
        return _to_domain(row)

    async def update_for_user(self, user_id: UUID, holding_id: UUID, **fields) -> Holding:
        row = await self.session.scalar(select(HoldingModel).join(AccountModel).where(HoldingModel.id == holding_id, AccountModel.user_id == user_id, AccountModel.archived_at.is_(None)))
        if row is None:
            raise NotFoundError("Holding", str(holding_id))
        account = await self.session.get(AccountModel, row.account_id)
        if account is not None and account.institution_id is not None:
            raise ValidationError("Linked holdings are managed by the institution.")
        if {"symbol", "market_value", "as_of"}.intersection(fields):
            # These edits make the previously stored quote metadata stale.
            # The next market sync can then accept the latest completed close
            # even if it predates a manually entered as_of date.
            row.last_price = None
        for key, value in fields.items():
            setattr(row, key, value)
        await self.session.flush()
        return _to_domain(row)

    async def delete_for_user(self, user_id: UUID, holding_id: UUID) -> None:
        row = await self.session.scalar(select(HoldingModel).join(AccountModel).where(HoldingModel.id == holding_id, AccountModel.user_id == user_id, AccountModel.archived_at.is_(None)))
        if row is None:
            raise NotFoundError("Holding", str(holding_id))
        account = await self.session.get(AccountModel, row.account_id)
        if account is not None and account.institution_id is not None:
            raise ValidationError("Linked holdings are managed by the institution.")
        await self.session.delete(row)
        await self.session.flush()

    async def replace_for_accounts(self, account_ids: list[UUID], holdings: list[Holding]) -> list[Holding]:
        """Replace holdings only for accounts confirmed by a successful
        holdings response. An empty response is therefore meaningful and
        clears stale positions, while a failed API call leaves prior data in
        place.
        """
        if not account_ids:
            return []
        result = await self.session.execute(
            select(HoldingModel).where(HoldingModel.account_id.in_(account_ids)).with_for_update()
        )
        existing = list(result.scalars().all())
        by_security = {(row.account_id, row.provider_security_id): row for row in existing if row.provider_security_id}
        incoming_counts: dict[tuple[UUID, str], int] = {}
        for holding in holdings:
            key = (holding.account_id, holding.symbol)
            incoming_counts[key] = incoming_counts.get(key, 0) + 1
        legacy_counts: dict[tuple[UUID, str], int] = {}
        for existing_row in existing:
            if existing_row.provider_security_id is None:
                key = (existing_row.account_id, existing_row.symbol)
                legacy_counts[key] = legacy_counts.get(key, 0) + 1
        if any(key in incoming_counts and (count > 1 or incoming_counts[key] > 1)
               for key, count in legacy_counts.items()):
            from app.core.audit import set_audit_source
            await set_audit_source(self.session, "identity_transition")
        retained: set[UUID] = set()
        rows = []
        for holding in holdings:
            if holding.account_id not in account_ids:
                raise ValidationError("Holding does not belong to a refreshed account")
            row: HoldingModel | None = by_security.get((holding.account_id, holding.provider_security_id)) if holding.provider_security_id else None
            if row is None:
                # Adopt legacy identities only when symbols match one-to-one.
                candidates = [candidate for candidate in existing
                              if candidate.account_id == holding.account_id
                              and candidate.symbol == holding.symbol
                              and candidate.provider_security_id is None
                              and candidate.id not in retained]
                if len(candidates) == 1 and incoming_counts[(holding.account_id, holding.symbol)] == 1:
                    row = candidates[0]
            if row is None:
                row = HoldingModel(id=holding.id or uuid4(), account_id=holding.account_id)
                self.session.add(row)
            retained.add(row.id)
            for field, value in {
                "symbol": holding.symbol, "quantity": holding.quantity,
                "cost_basis": holding.cost_basis, "market_value": holding.market_value,
                "asset_class": holding.asset_class.value, "as_of": holding.as_of,
                "pricing_mode": holding.pricing_mode, "last_price": holding.last_price,
                "provider_security_id": holding.provider_security_id,
                "zero_basis_reported": holding.zero_basis_reported,
                "provider_price_date": holding.provider_price_date,
            }.items():
                setattr(row, field, value)
            rows.append(row)
        for row in existing:
            if row.id not in retained:
                await self.session.delete(row)
        await self.session.flush()
        return [_to_domain(row) for row in rows]


def _to_domain(row: HoldingModel) -> Holding:
    return Holding(
        id=row.id,
        account_id=row.account_id,
        symbol=row.symbol,
        quantity=row.quantity,
        cost_basis=row.cost_basis,
        market_value=row.market_value,
        asset_class=holding_asset_class(row.symbol, AssetClass(row.asset_class)),
        as_of=row.as_of,
        pricing_mode=getattr(row, "pricing_mode", "manual"),
        last_price=getattr(row, "last_price", None),
        provider_security_id=getattr(row, "provider_security_id", None),
        zero_basis_reported=getattr(row, "zero_basis_reported", False),
        provider_price_date=getattr(row, "provider_price_date", None),
    )
