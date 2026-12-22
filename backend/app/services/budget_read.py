"""Apply the signed-in budget defaults without modifying rows in reporting sessions."""
from typing import Any

from app.domain.category_mapping import match_existing_category
from app.domain.merchant_rules import merchant_matches_rule
from app.services.budget_service import BudgetTransactionInput


def read_budget_inputs(rows: list[Any], categories: list[Any], rules: list[Any]) -> list[BudgetTransactionInput]:
    active = [(category.id, category.name) for category in categories if category.active]
    ids = {key for key, _ in active}
    eligible = [rule for rule in rules if rule.budget_category_id is None or rule.budget_category_id in ids]
    result = []
    for row in rows:
        category = row.budget_category_id if row.budget_category_id in ids else None
        kind, excluded = row.type, row.ignored_from_budget
        reviewed = getattr(row, "reviewed_at", None)
        if reviewed is None:
            rule = next((r for r in eligible if merchant_matches_rule(row.merchant, r.merchant_pattern)), None)
            if rule and rule.budget_category_id is not None:
                category = rule.budget_category_id
                if kind != "transfer":
                    kind = "expense"
            elif rule and rule.transaction_type:
                kind, category, excluded = rule.transaction_type, None, False
            elif category is None and kind == "expense" and not excluded:
                category = match_existing_category(row.category, active)
        result.append(BudgetTransactionInput(
            row.merchant, row.amount, row.status, category, kind, excluded, row.category, row.posted_at,
            reviewed_at=reviewed, is_duplicate_bilt_housing_charge=bool(getattr(row, "is_duplicate_bilt_housing_charge", False)),
        ))
    return result
