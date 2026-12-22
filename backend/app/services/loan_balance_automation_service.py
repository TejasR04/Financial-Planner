from __future__ import annotations

import calendar
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.domain.merchant_rules import merchant_matches_rule
from app.core.exceptions import NotFoundError, ValidationError
from app.core.config import get_settings
from app.core.financial_date import financial_today
from app.persistence.models import (
    AccountModel,
    LiabilityModel,
    LoanBalanceAdjustmentModel,
    LoanBalanceRuleModel,
    TransactionModel,
)


ZERO = Decimal("0")
CENT = Decimal("0.01")


def _local_day(value: datetime) -> date:
    return value.astimezone(ZoneInfo(get_settings().financial_timezone)).date()


def _rule_start(rule: LoanBalanceRuleModel, account: AccountModel) -> date:
    reset = getattr(account, "loan_balance_reset_at", None)
    return _local_day(max(reset, rule.created_at) if reset else rule.created_at)


@dataclass
class _Payment:
    day: date
    rule: LoanBalanceRuleModel
    requested: Decimal
    transaction_id: UUID | None = None
    adjustment: LoanBalanceAdjustmentModel | None = None
    applied: Decimal = ZERO

    @property
    def event_key(self) -> str:
        if self.transaction_id is not None:
            return f"transaction:{self.transaction_id}"
        return f"scheduled:{self.day.isoformat()}"


def _next_month(value: date, scheduled_day: int) -> date:
    year = value.year + (1 if value.month == 12 else 0)
    month = 1 if value.month == 12 else value.month + 1
    return value.replace(year=year, month=month, day=min(scheduled_day, calendar.monthrange(year, month)[1]))


class LoanBalanceAutomationService:
    def __init__(self, session: AsyncSession):
        self.session = session

    async def list_rules(self, user_id: UUID, account_id: UUID) -> list[LoanBalanceRuleModel]:
        await self._eligible_account(user_id, account_id)
        result = await self.session.execute(
            select(LoanBalanceRuleModel)
            .where(LoanBalanceRuleModel.account_id == account_id, LoanBalanceRuleModel.deleted_at.is_(None))
            .order_by(LoanBalanceRuleModel.created_at)
        )
        return list(result.scalars().all())

    async def create_rule(self, user_id: UUID, account_id: UUID, **fields) -> LoanBalanceRuleModel:
        await self._eligible_account(user_id, account_id)
        rule = LoanBalanceRuleModel(account_id=account_id, **fields)
        self.session.add(rule)
        await self.session.flush()
        await self.apply(user_id, account_id=account_id)
        return rule

    async def delete_rule(self, user_id: UUID, account_id: UUID, rule_id: UUID) -> None:
        await self._eligible_account(user_id, account_id)
        result = await self.session.execute(
            select(LoanBalanceRuleModel).where(
                LoanBalanceRuleModel.id == rule_id,
                LoanBalanceRuleModel.account_id == account_id,
            )
        )
        rule = result.scalar_one_or_none()
        if rule is None:
            raise NotFoundError("Loan balance rule", str(rule_id))
        rule.active = False
        rule.deleted_at = datetime.now(timezone.utc)
        await self.session.flush()

    async def apply(self, user_id: UUID, account_id: UUID | None = None) -> int:
        from app.core.audit import set_audit_source

        await set_audit_source(self.session, "loan_automation")
        targets = [
            AccountModel.user_id == user_id,
            AccountModel.institution_id.is_(None),
            AccountModel.archived_at.is_(None),
            AccountModel.type.in_(("loan", "credit")),
        ]
        if account_id is not None:
            targets.append(AccountModel.id == account_id)
        # Lock in a consistent order before reading any adjustments. The next
        # worker must see the balances, cursors and payments as a single unit.
        query = (
            select(AccountModel)
            .where(*targets)
            .order_by(AccountModel.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        await self.session.flush()
        locked = (await self.session.scalars(query)).all()
        if not locked:
            return 0
        # A join in the locking SELECT could read a pre-lock liability snapshot
        # after waiting for a concurrent account refresh to finish.
        loans = [account.id for account in locked if account.type == "loan"]
        liabilities = {
            row.account_id: row for row in (await self.session.scalars(
                select(LiabilityModel).where(LiabilityModel.account_id.in_(loans))
                .order_by(LiabilityModel.account_id).with_for_update()
                .execution_options(populate_existing=True)
            )).all()
        } if loans else {}
        accounts = {account.id: (account, liabilities.get(account.id)) for account in locked}
        rules = (await self.session.scalars(
            select(LoanBalanceRuleModel)
            .where(LoanBalanceRuleModel.account_id.in_(accounts), LoanBalanceRuleModel.deleted_at.is_(None))
            .order_by(LoanBalanceRuleModel.created_at, LoanBalanceRuleModel.id)
            .execution_options(populate_existing=True)
        )).all()
        return await self.reconcile(user_id, account_id, accounts=accounts, rules=rules)

    async def reconcile(
        self, user_id: UUID, account_id: UUID | None = None, *,
        accounts: dict[UUID, tuple[AccountModel, LiabilityModel | None]] | None = None,
        rules: Sequence[LoanBalanceRuleModel] = (),
    ) -> int:
        """Recompute all payments and interest together, preserving unchanged adjustment IDs."""
        today = financial_today()
        source_account = aliased(AccountModel)
        query = (
            select(LoanBalanceAdjustmentModel, LoanBalanceRuleModel, AccountModel, TransactionModel, source_account)
            .join(LoanBalanceRuleModel, LoanBalanceRuleModel.id == LoanBalanceAdjustmentModel.rule_id)
            .join(AccountModel, AccountModel.id == LoanBalanceAdjustmentModel.account_id)
            .outerjoin(TransactionModel, TransactionModel.id == LoanBalanceAdjustmentModel.transaction_id)
            .outerjoin(source_account, source_account.id == TransactionModel.account_id)
            .where(
                AccountModel.user_id == user_id,
                AccountModel.institution_id.is_(None),
                AccountModel.archived_at.is_(None),
                AccountModel.type.in_(("loan", "credit")),
                LoanBalanceAdjustmentModel.reversed_at.is_(None),
            )
            .order_by(AccountModel.id, LoanBalanceAdjustmentModel.applied_at, LoanBalanceAdjustmentModel.id)
            .with_for_update(of=AccountModel)
        )
        if account_id is not None:
            query = query.where(AccountModel.id == account_id)
        if accounts is not None:
            query = query.where(AccountModel.id.in_(accounts))
        else:
            accounts = {}
        history: dict[UUID, list[Any]] = defaultdict(list)
        for row in (await self.session.execute(query)).all():
            account = row[2]
            accounts.setdefault(account.id, (account, None))
            history[account.id].append(row)

        by_account: dict[UUID, list[LoanBalanceRuleModel]] = defaultdict(list)
        for rule in rules:
            by_account[rule.account_id].append(rule)
        changed = 0
        for key, (account, liability) in accounts.items():
            payments: list[_Payment] = []
            seen: set[UUID] = set()
            reset = getattr(account, "loan_balance_reset_at", None)
            old = []
            for row in history[key]:
                adjustment, rule, _, transaction, source = row
                # For pre-migration balances with no reset timestamp, a capped
                # payment had already paid the debt off. A nonzero credit debt
                # now means subsequent activity cannot use the leftover amount.
                old_payoff = (
                    not reset and liability is None and account.balance != ZERO
                    and adjustment.amount_applied < adjustment.source_amount
                )
                if old_payoff or (reset and adjustment.applied_at <= reset):
                    # Keep the historical record and its unique key, but never
                    # subtract, resize, or replay it against a fresh balance.
                    if adjustment.transaction_id is not None:
                        seen.add(adjustment.transaction_id)
                    continue
                old.append(row)
                # Retain valid historical payments even if the source account
                # was later archived or the rule was removed.
                if rule.mode == "scheduled":
                    paid_date = date.fromisoformat(adjustment.event_key.removeprefix("scheduled:"))
                    payments.append(_Payment(paid_date, rule, adjustment.source_amount, adjustment=adjustment))
                elif (
                    transaction is not None and source is not None
                    and source.user_id == user_id and source.id != account.id
                    and transaction.deleted_at is None and transaction.status == "cleared"
                    and transaction.amount < 0 and _rule_start(rule, account) <= transaction.posted_at <= today
                    and merchant_matches_rule(transaction.merchant, rule.merchant_pattern or "", collapse_transfers=False)
                    and transaction.id not in seen
                ):
                    seen.add(transaction.id)
                    payments.append(_Payment(transaction.posted_at, rule, -transaction.amount, transaction.id, adjustment))
                else:
                    self._reverse(adjustment, "source_removed_or_ineligible")
                    changed += 1

            recorded = {(row[1].id, row[0].event_key) for row in history[key] if row[1].mode == "scheduled"}
            # A short month clamps only that occurrence, never the recurring day.
            scheduled_days: dict[UUID, int] = {}
            for rule_id, event_key in recorded:
                day = date.fromisoformat(event_key.removeprefix("scheduled:")).day
                scheduled_days[rule_id] = max(day, scheduled_days.get(rule_id, 0))
            for rule in by_account[key]:
                if rule.mode == "scheduled":
                    if not rule.active and rule.frequency == "once":
                        continue
                    event_date = rule.next_run_date
                    if event_date is None:
                        continue
                    scheduled_days[rule.id] = max(event_date.day, scheduled_days.get(rule.id, 0))
                    while event_date <= today:
                        payment = _Payment(event_date, rule, rule.amount or ZERO)
                        if (not reset or event_date >= _local_day(reset)) and (rule.id, payment.event_key) not in recorded:
                            payments.append(payment)
                        elif rule.frequency == "once":
                            rule.active = False
                        else:
                            rule.next_run_date = _next_month(event_date, scheduled_days[rule.id])
                        if rule.frequency == "once":
                            break
                        event_date = _next_month(event_date, scheduled_days[rule.id])
                else:
                    payments.extend(await self._merchant_payments(rule, account, user_id, seen, today))

            # Undo the exact amounts reflected in the saved balance before
            # replaying. A manual balance or rate edit starts a new window.
            account.balance = -abs(account.balance) - sum((row[0].amount_applied for row in old), ZERO)
            changed += self._accrue_interest(account, liability, today, payments)
            inserts = []
            for payment in payments:
                prior = payment.adjustment
                if prior is not None:
                    if prior.amount_applied == payment.applied and prior.source_amount == payment.requested:
                        continue
                    self._reverse(prior, "source_changed")
                    changed += 1
                if payment.applied > 0:
                    if prior is None:
                        changed += 1
                        if payment.transaction_id is None:
                            payment.rule.next_run_date = (
                                _next_month(payment.day, scheduled_days[payment.rule.id])
                                if payment.rule.frequency == "monthly" else payment.day
                            )
                            if payment.rule.frequency == "once":
                                payment.rule.active = False
                    inserts.append(LoanBalanceAdjustmentModel(
                        rule_id=payment.rule.id, account_id=account.id,
                        transaction_id=payment.transaction_id, event_key=payment.event_key,
                        amount_applied=payment.applied, source_amount=payment.requested,
                    ))
            for rule in by_account[key]:
                if rule.mode == "merchant" or rule.frequency == "monthly":
                    rule.active = account.balance < 0
            if inserts:
                # Release the active-event unique keys before replacing rows.
                await self.session.flush()
                for entry in inserts:
                    self.session.add(entry)
        await self.session.flush()
        return changed

    @staticmethod
    def _reverse(adjustment: LoanBalanceAdjustmentModel, reason: str) -> None:
        adjustment.reversed_at = datetime.now(timezone.utc)
        adjustment.reversal_reason = reason

    async def _merchant_payments(
        self, rule: LoanBalanceRuleModel, account: AccountModel, user_id: UUID,
        seen: set[UUID], today: date,
    ) -> list[_Payment]:
        result = await self.session.execute(
            select(TransactionModel)
            .join(AccountModel, AccountModel.id == TransactionModel.account_id)
            .where(
                AccountModel.user_id == user_id,
                TransactionModel.account_id != account.id,
                TransactionModel.status == "cleared",
                AccountModel.archived_at.is_(None),
                TransactionModel.amount < 0,
                TransactionModel.deleted_at.is_(None),
                TransactionModel.posted_at.between(_rule_start(rule, account), today),
            )
            .order_by(TransactionModel.posted_at, TransactionModel.id)
        )
        payments = []
        for transaction in result.scalars().all():
            if transaction.id in seen or not merchant_matches_rule(
                transaction.merchant, rule.merchant_pattern or "", collapse_transfers=False
            ):
                continue
            seen.add(transaction.id)
            payments.append(_Payment(transaction.posted_at, rule, -transaction.amount, transaction.id))
        return payments

    @staticmethod
    def _accrue_interest(
        account: AccountModel, liability: LiabilityModel | None, through: date,
        payments: Sequence[_Payment] = (),
    ) -> int:
        """Actual days / 365, simple interest on unpaid principal, interest paid first.

        Only round at payment boundaries and at the requested observation. The
        observation is reversible, so opening the app never capitalizes interest.
        """
        start = through
        rate = previous = ZERO
        if liability is not None:
            start = getattr(liability, "interest_start_date", None) or liability.last_interest_accrual_date or through
            previous = getattr(liability, "interest_charged", None) or ZERO
            rate = max(ZERO, liability.interest_rate or ZERO)
        principal = max(ZERO, -account.balance - previous)
        outstanding = charged = ZERO
        cursor = start

        def accrue(day: date) -> None:
            nonlocal cursor, outstanding, charged
            if day <= cursor:
                return
            interest = (principal * rate * (day - cursor).days / 365).quantize(CENT, rounding=ROUND_HALF_UP)
            charged += interest
            outstanding += interest
            cursor = day

        for payment in sorted(payments, key=lambda p: (p.day, p.event_key, p.rule.id)):
            accrue(payment.day)
            requested = payment.requested
            prior = payment.adjustment
            if liability is not None and prior and payment.day < start and prior.source_amount == requested:
                # Never spend the unused part of an old capped payment against
                # a newly entered loan balance.
                requested = prior.amount_applied
            payment.applied = min(principal + outstanding, requested)
            paid_interest = min(outstanding, payment.applied)
            outstanding -= paid_interest
            principal -= payment.applied - paid_interest
        accrue(through)
        account.balance = -(principal + outstanding)
        if liability is not None:
            liability.interest_start_date = start
            liability.interest_charged = charged
            liability.last_interest_accrual_date = through
        return int(charged != previous)

    async def _eligible_account(self, user_id: UUID, account_id: UUID) -> AccountModel:
        result = await self.session.execute(
            select(AccountModel).where(
                AccountModel.id == account_id,
                AccountModel.user_id == user_id,
                AccountModel.archived_at.is_(None),
            )
        )
        account = result.scalar_one_or_none()
        if account is None:
            raise NotFoundError("Account", str(account_id))
        if account.institution_id is not None or account.type not in {"loan", "credit"}:
            raise ValidationError("Automatic balance reductions are only available for manual loan or credit accounts.")
        return account
