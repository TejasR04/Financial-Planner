from dataclasses import replace
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.domain.entities import Transaction
from app.domain.enums import TransactionStatus, TransactionType
from app.persistence.models import (
    AccountModel,
    BudgetCategoryModel,
    MerchantBudgetRuleModel,
    TransactionModel,
    UserModel,
)
from app.persistence.repositories.budget_repository import BudgetRepository
from app.persistence.repositories.transaction_repository import TransactionRepository


@pytest.fixture
def ledger():
    engine = create_engine("sqlite://")
    # The PostgreSQL audit listener also runs when all unit modules are imported.
    with engine.connect() as connection:
        connection.connection.driver_connection.create_function("set_config", 3, lambda *args: None)
    for model in (UserModel, AccountModel, BudgetCategoryModel, MerchantBudgetRuleModel, TransactionModel):
        model.__table__.create(engine)
    with Session(engine) as db:
        # Execute real repository statements against an in-memory ledger.
        session = SimpleNamespace(
            add=db.add,
            execute=AsyncMock(side_effect=db.execute),
            scalar=AsyncMock(side_effect=db.scalar),
            flush=AsyncMock(side_effect=db.flush),
        )
        user_id, account_id, dining_id = uuid4(), uuid4(), uuid4()
        db.add_all([
            UserModel(id=user_id, email="payroll@example.com", hashed_password="unused", full_name="Payroll"),
            AccountModel(id=account_id, user_id=user_id, name="Checking", type="checking", currency="USD", balance=0),
            BudgetCategoryModel(id=dining_id, user_id=user_id, name="Drinks & Dining", monthly_limit=0),
        ])
        db.flush()

        yield db, session, user_id, account_id, dining_id
    engine.dispose()


@pytest.mark.asyncio
async def test_paycheck_rule_replaces_dining_and_survives_plaid_refresh(ledger):
    db, session, user_id, account_id, dining_id = ledger
    payroll = Transaction(
        id=uuid4(), account_id=account_id, posted_at=date(2026, 9, 1), merchant="Acme Payroll 8734109852",
        category="FOOD_AND_DRINK_RESTAURANT", amount=Decimal("1800.00"), type=TransactionType.EXPENSE,
        external_transaction_id="first-paycheck",
    )
    transactions = TransactionRepository(session)
    budgets = BudgetRepository(session)

    await transactions.apply_plaid_updates([payroll], [])
    dining_rule = await budgets.create_rule(user_id, dining_id, "Acme Payroll")
    await budgets.create_rule(user_id, dining_id, "Payroll")
    existing = db.get(TransactionModel, payroll.id)
    assert existing.budget_category_id == dining_id

    income_rule = await budgets.create_rule(user_id, None, payroll.merchant, TransactionType.INCOME)
    assert income_rule.id == dining_rule.id
    assert len(await budgets.list_rules(user_id)) == 2
    assert existing.type == "income"
    assert existing.budget_category_id is None

    next_payroll = Transaction(
        id=uuid4(), account_id=account_id, posted_at=date(2026, 9, 15), merchant="Acme Payroll 1387416025",
        category=payroll.category, amount=payroll.amount, type=TransactionType.EXPENSE,
        external_transaction_id="second-paycheck",
    )
    await transactions.apply_plaid_updates([payroll, next_payroll], [])
    await budgets.apply_category_defaults_for_user(user_id)
    await transactions.apply_plaid_updates([next_payroll], [])
    await budgets.apply_category_defaults_for_user(user_id)

    for row in db.scalars(select(TransactionModel)):
        assert row.type == row.user_type_override == "income"
        assert row.provider_type == "expense"
        assert row.budget_category_id is None

    await transactions.set_user_classification(user_id, next_payroll.id, TransactionType.TRANSFER)
    await transactions.apply_plaid_updates([next_payroll], [])
    await budgets.apply_category_defaults_for_user(user_id)
    assert db.get(TransactionModel, next_payroll.id).type == "transfer"

    await budgets.create_rule(user_id, dining_id, "Pay")
    assert db.get(TransactionModel, payroll.id).type == "income"
    assert db.get(TransactionModel, next_payroll.id).type == "transfer"


@pytest.mark.asyncio
@pytest.mark.parametrize("income_first", [True, False])
async def test_broad_rule_cannot_steal_paychecks_or_manual_corrections(ledger, income_first):
    db, session, user_id, account_id, dining_id = ledger
    payroll = Transaction(
        id=uuid4(), account_id=account_id, posted_at=date(2026, 9, 1), merchant="Acme Payroll 8734109852",
        category="FOOD_AND_DRINK_RESTAURANT", amount=Decimal("1800.00"), type=TransactionType.EXPENSE,
        external_transaction_id="first",
    )
    transactions, budgets = TransactionRepository(session), BudgetRepository(session)
    legacy = replace(payroll, id=uuid4(), external_transaction_id="manual")
    await transactions.apply_plaid_updates([payroll, legacy], [])
    await transactions.set_user_classification(user_id, legacy.id, TransactionType.TRANSFER)
    rules = [(None, "Acme Payroll", TransactionType.INCOME), (dining_id, "Acme", None)]
    for category, pattern, treatment in rules if income_first else reversed(rules):
        await budgets.create_rule(user_id, category, pattern, treatment)
    another = replace(payroll, id=uuid4(), external_transaction_id="next", merchant="Acme Payroll 9327419273")
    await transactions.apply_plaid_updates([another], [])
    await budgets.apply_category_defaults_for_user(user_id)
    for tx in [payroll, another]:
        persisted = db.get(TransactionModel, tx.id)
        assert persisted.type == "income"
        assert persisted.budget_category_id is None
        assert persisted.applied_merchant_rule_id is not None
    await transactions.set_user_classification(user_id, another.id, TransactionType.TRANSFER)
    await budgets.create_rule(user_id, None, "Acme Payroll", TransactionType.INCOME)
    for tx in [legacy, another]:
        persisted = db.get(TransactionModel, tx.id)
        assert persisted.type == "transfer"
        assert persisted.applied_merchant_rule_id is None


@pytest.mark.asyncio
@pytest.mark.parametrize("split", [True, False])
async def test_pending_replacement_keeps_review_when_amount_and_merchant_change(ledger, split):
    db, session, user_id, account_id, _ = ledger
    transactions = TransactionRepository(session)
    pending = Transaction(
        id=uuid4(), account_id=account_id, posted_at=date(2026, 9, 1), merchant="ACH",
        category="OTHER", amount=Decimal("900"), type=TransactionType.EXPENSE,
        status=TransactionStatus.PENDING, external_transaction_id="pending",
    )
    posted = replace(pending, id=uuid4(), merchant="Payroll", amount=Decimal("1000"),
                     status=TransactionStatus.CLEARED, external_transaction_id="posted")
    await transactions.apply_plaid_updates([pending], [])
    await transactions.set_user_classification(user_id, pending.id, TransactionType.INCOME)
    if split:
        await transactions.apply_plaid_updates([], ["pending"])
    await transactions.apply_plaid_updates([posted], [] if split else ["pending"],
                                           pending_predecessors={"posted": "pending"})
    await transactions.apply_plaid_updates([posted], ["pending"], pending_predecessors={"posted": "pending"})
    row = db.scalars(select(TransactionModel).where(TransactionModel.deleted_at.is_(None))).one()
    assert row.id == (posted.id if split else pending.id)
    assert row.merchant == "Payroll" and row.amount == Decimal(1000)
    assert row.external_transaction_id == "posted" and row.status == "cleared"
    assert row.type == row.user_type_override == "income"
    assert row.reviewed_at is not None


@pytest.mark.asyncio
async def test_predecessor_must_belong_to_same_account(ledger):
    db, session, user_id, account_id, _ = ledger
    repo = TransactionRepository(session)
    pending = Transaction(
        id=uuid4(), account_id=account_id, posted_at=date(2026, 9, 1), merchant="ACH",
        category="OTHER", amount=Decimal("900"), type=TransactionType.EXPENSE,
        status=TransactionStatus.PENDING, external_transaction_id="pending",
    )
    posted = replace(pending, id=uuid4(), account_id=uuid4(), status=TransactionStatus.CLEARED,
                     external_transaction_id="posted")
    await repo.apply_plaid_updates([pending], [])
    await repo.set_user_classification(user_id, pending.id, TransactionType.INCOME)
    await repo.apply_plaid_updates([posted], [], pending_predecessors={"posted": "pending"})
    assert db.get(TransactionModel, pending.id).type == "income"
    assert db.get(TransactionModel, posted.id).type == "expense"


@pytest.mark.asyncio
async def test_same_id_refresh_keeps_approved_category_and_ignores_archived_accounts(ledger):
    db, session, user_id, account_id, dining_id = ledger
    repo = TransactionRepository(session)
    incoming = Transaction(
        id=uuid4(), account_id=account_id, posted_at=date(2026, 9, 1), merchant="Shop",
        category="OTHER", amount=Decimal("100"), type=TransactionType.EXPENSE,
        status=TransactionStatus.PENDING, external_transaction_id="shop",
    )
    await repo.apply_plaid_updates([incoming], [])
    await repo.update_budget_category(user_id, incoming.id, dining_id)
    await repo.apply_plaid_updates([replace(incoming, type=TransactionType.INCOME, status=TransactionStatus.CLEARED)], [])
    approved = db.get(TransactionModel, incoming.id)
    assert approved.budget_category_id == dining_id and approved.type == "expense"
    assert approved.provider_type == "income"

    unreviewed = replace(incoming, id=uuid4(), external_transaction_id="other")
    await repo.apply_plaid_updates([unreviewed], [])
    db.get(AccountModel, account_id).archived_at = approved.reviewed_at
    db.flush()
    await BudgetRepository(session).create_rule(user_id, None, "Shop", TransactionType.INCOME)
    assert db.get(TransactionModel, unreviewed.id).reviewed_at is None
