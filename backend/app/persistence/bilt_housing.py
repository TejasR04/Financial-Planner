"""Recognize the additional card charge in a complete Bilt Housing payment."""

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import aliased

from app.persistence.models import AccountModel, TransactionModel

POSTING_WINDOW_DAYS = 7


def duplicate_bilt_housing_charge():
    """Match the card debit independently of the ledger's visible date and account filters."""
    charge = TransactionModel
    payment = aliased(TransactionModel)
    withdrawal = aliased(TransactionModel)
    cash_account = aliased(AccountModel)
    competing_charge = aliased(TransactionModel)
    def near(posted_at, reference):
        return posted_at.between(reference - POSTING_WINDOW_DAYS, reference + POSTING_WINDOW_DAYS)

    other_charge_exists = (
        select(1)
        .where(
            competing_charge.id != charge.id,
            competing_charge.account_id == charge.account_id,
            competing_charge.amount == charge.amount,
            competing_charge.type.in_(("expense", "transfer")),
            competing_charge.deleted_at.is_(None),
            func.upper(func.trim(competing_charge.merchant)) == "BILT",
            or_(
                near(competing_charge.posted_at, payment.posted_at),
                near(competing_charge.posted_at, withdrawal.posted_at),
            ),
        )
        .correlate(charge, payment, withdrawal)
        .exists()
    )
    matching_payment_exists = (
        select(1)
        .select_from(payment)
        .join(withdrawal, withdrawal.amount == -payment.amount)
        .join(cash_account, cash_account.id == withdrawal.account_id)
        .where(
            payment.account_id == charge.account_id,
            payment.amount == -charge.amount,
            payment.deleted_at.is_(None),
            func.upper(func.trim(payment.merchant)) == "PAYMENT - BILT HOUSING",
            near(payment.posted_at, charge.posted_at),
            cash_account.user_id == AccountModel.user_id,
            cash_account.type.in_(("depository", "investment")),
            cash_account.archived_at.is_(None),
            withdrawal.type == "expense",
            withdrawal.deleted_at.is_(None),
            func.upper(func.trim(withdrawal.merchant)).in_((
                "BILT CARD - HOUSING WITHDRAWAL",
                "BILT CARD - HOUSING WITHDRAWAL WITHDRAWAL",
            )),
            near(withdrawal.posted_at, charge.posted_at),
            near(withdrawal.posted_at, payment.posted_at),
            ~other_charge_exists,
        )
        .correlate(charge, AccountModel)
        .exists()
    )
    candidate = and_(
        AccountModel.type == "credit",
        charge.amount < 0,
        charge.type.in_(("expense", "transfer")),
        func.upper(func.trim(charge.merchant)) == "BILT",
    )
    # CASE gates the correlated lookup even when the planner reorders filters.
    return case((candidate, matching_payment_exists), else_=False)
