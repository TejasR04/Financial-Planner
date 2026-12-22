from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.domain.entities import Transaction
from app.domain.enums import TransactionType
from app.persistence.models import (
    AccountModel,
    BudgetCategoryModel,
    MerchantBudgetRuleModel,
    TransactionModel,
    UserModel,
)
from app.persistence.repositories.budget_repository import BudgetRepository
from app.persistence.repositories.transaction_repository import TransactionRepository


@pytest.mark.asyncio
async def test_paycheck_rule_replaces_dining_and_survives_plaid_refresh():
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

    engine.dispose()
