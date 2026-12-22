import json

from app.api.v1.routes.reports import router
from app.services.agent_summary import agent_summary


def test_reporting_surface_is_limited_to_two_gets():
    assert [(route.path, route.methods) for route in router.routes] == [
        ("/reports/current", {"GET"}), ("/reports/daily", {"GET"}),
    ]


def test_large_legacy_report_stays_small_and_matches_site_totals():
    private = "hidden-test-value"
    category = {"name": private, "active": True, "monthly_limit": "3000",
                "spent": "2230", "pending": "144.60", "id": private}
    result = agent_summary({
        "report_id": private, "accounts": [{"name": private, "mask": private}] * 500,
        "summary": {"currency": "USD", "assets": "12000", "liabilities": "500", "net_worth": "11500"},
        "investments": {"account_value": "4000", "holdings": [private] * 500},
        "budgets": {"month": "2026-12-01", "categories": [category, dict(category, active=False)],
                    "uncategorized": {"spent": "10", "pending": "5"}},
        "changes": {"audited_event_preview": [private] * 200, "baseline": False,
                    "summary_totals": {"net_worth": {"change": "-5.01"}}},
        "freshness": {"warnings": [{"message": private}]},
    })
    assert private not in json.dumps(result)
    assert len(json.dumps(result)) < 900
    assert result["summary"]["net_worth"] == "11500.00"
    assert result["investments"]["account_value"] == "4000.00"
    assert result["budgets"] == {
        "month": "2026-12-01", "budgeted": "3000.00", "categorized_spending": "2374.60",
        "remaining": "610.40", "unassigned_spending": "15.00", "pending_included": "149.60",
        "total_spending": "2389.60",
    }
    assert result["freshness_warning"]
    assert result["change_since_previous_capture"]["net_worth"] == "-5.01"


def test_failed_or_incomplete_capture_does_not_leak_errors_or_invent_zeroes():
    assert agent_summary({"status": "failed", "error": "secret", "date": "2026-12-10"}) == {
        "status": "failed", "date": "2026-12-10", "captured_at": None,
    }
    result = agent_summary({"summary": {"net_worth": "secret", "currency": "secret"}})
    assert result["summary"]["net_worth"] is None
    assert result["budgets"] is None
    assert "secret" not in json.dumps(result)


def test_read_only_defaults_share_rule_priority_and_keep_reviewed_overrides():
    from decimal import Decimal
    from types import SimpleNamespace
    from uuid import uuid4

    from app.services.budget_read import read_budget_inputs

    dining = uuid4()
    categories = [SimpleNamespace(id=dining, name="Dining", active=True)]
    rules = [
        SimpleNamespace(merchant_pattern="Acme Payroll", budget_category_id=None, transaction_type="income"),
        SimpleNamespace(merchant_pattern="Payroll", budget_category_id=dining, transaction_type=None),
    ]
    fields = dict(merchant="Acme Payroll", amount=Decimal("2000"), status="cleared", posted_at=None,
                  budget_category_id=dining, type="expense", category="FOOD_AND_DRINK", ignored_from_budget=False)
    rows = [SimpleNamespace(**fields), SimpleNamespace(**fields, reviewed_at=True)]
    first, second = read_budget_inputs(rows, categories, rules)
    assert (first.type, first.budget_category_id) == ("income", None)
    assert (second.type, second.budget_category_id) == ("expense", dining)
    assert rows[0].type == "expense"

def test_reporting_handles_refunds_missing_history_and_overspending():
    data = {"categories": [{"active": True, "monthly_limit": 50, "spent": 45, "pending": 0}]}
    assert agent_summary({"budgets": data})["budgets"]["remaining"] is None
    for amount, expected in [(10, "-5.00"), (-10, "15.00")]:
        report = agent_summary({
            "budgets": {**data, "uncategorized": {"spent": amount, "pending": 0}},
            "cash_flow": {"since": "2026-12-01", "through": "2026-12-22", "income": 500,
                          "spending": 200, "net_cash_flow": 300, "merchant": "private"},
        })
        assert report["budgets"]["remaining"] == expected
        assert report["cash_flow"]["net_cash_flow"] == "300.00"
        assert "private" not in json.dumps(report)
