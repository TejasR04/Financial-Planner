"""Apply signed-in budget rules without mutating the ledger during reports."""
from dataclasses import replace
from typing import Any
from uuid import UUID

from app.domain.category_mapping import match_existing_category
from app.domain.merchant_rules import merchant_matches_rule, rule_specificity
from app.services.budget_service import BudgetTransactionInput


def classify_budget_inputs(
    inputs: list[BudgetTransactionInput], active: list[tuple[UUID, str]], rules: list[Any],
) -> list[BudgetTransactionInput]:
    """Match the write path. The first match wins, newest first on equal specificity."""
    ids = {key for key, _ in active}
    eligible = sorted(
        (rule for rule in rules if rule.budget_category_id is None or rule.budget_category_id in ids),
        key=lambda rule: rule_specificity(rule.merchant_pattern), reverse=True,
    )
    result = []
    for row in inputs:
        category = row.budget_category_id if row.budget_category_id in ids else None
        kind, excluded = row.type, row.ignored_from_budget
        if row.reviewed_at is None:
            rule = next((r for r in eligible if merchant_matches_rule(row.merchant, r.merchant_pattern)), None)
            if rule and rule.budget_category_id is not None:
                category = rule.budget_category_id
                if kind != "transfer":
                    kind = "expense"
            elif rule and rule.transaction_type:
                kind, category, excluded = rule.transaction_type, None, False
            elif row.budget_category_id is None and kind == "expense" and not excluded:
                category = match_existing_category(row.provider_category, active)
        result.append(replace(row, budget_category_id=category, type=kind, ignored_from_budget=excluded))
    return result


def read_budget_inputs(rows: list[Any], categories: list[Any], rules: list[Any]) -> list[BudgetTransactionInput]:
    active = [(category.id, category.name) for category in categories if category.active]
    inputs = [
        BudgetTransactionInput(
            row.merchant, row.amount, row.status, row.budget_category_id, row.type, row.ignored_from_budget,
            row.category, row.posted_at, reviewed_at=getattr(row, "reviewed_at", None),
            is_duplicate_bilt_housing_charge=bool(getattr(row, "is_duplicate_bilt_housing_charge", False)),
        )
        for row in rows
    ]
    return classify_budget_inputs(inputs, active, rules)
