from datetime import date, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient

from .conftest import register_and_authorize


@pytest.mark.asyncio
async def test_authenticated_user_can_create_and_filter_transactions(client: AsyncClient) -> None:
    headers = await register_and_authorize(client)
    account_response = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={"name": "Everyday Checking", "type": "depository", "balance": "2450.00"},
    )
    assert account_response.status_code == 201, account_response.text
    account_id = account_response.json()["id"]

    transaction_response = await client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "account_id": account_id,
            "posted_at": date.today().isoformat(),
            "merchant": "Corner Market",
            "category": "rent_and_utilities",
            "amount": "-125.45",
            "type": "expense",
        },
    )
    assert transaction_response.status_code == 201, transaction_response.text

    filtered = await client.get("/api/v1/transactions?category=REN", headers=headers)
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1
    assert filtered.json()["data"][0]["merchant"] == "Corner Market"

    other_headers = await register_and_authorize(client, "other@example.com")
    inaccessible = await client.get(f"/api/v1/accounts/{account_id}", headers=other_headers)
    assert inaccessible.status_code == 404


@pytest.mark.asyncio
async def test_budget_assignment_is_reflected_in_monthly_summary(client: AsyncClient) -> None:
    headers = await register_and_authorize(client)
    categories = await client.get("/api/v1/budgets/categories", headers=headers)
    assert categories.status_code == 200
    groceries = next(category for category in categories.json() if category["name"] == "Groceries")

    updated_category = await client.patch(
        f"/api/v1/budgets/categories/{groceries['id']}",
        headers=headers,
        json={"monthly_limit": "300.00"},
    )
    assert updated_category.status_code == 200

    account = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={"name": "Cash", "type": "depository", "balance": "500.00"},
    )
    transaction = await client.post(
        "/api/v1/transactions",
        headers=headers,
        json={
            "account_id": account.json()["id"],
            "posted_at": date.today().isoformat(),
            "merchant": "Neighborhood Grocer",
            "category": "food_and_drink",
            "amount": "-87.50",
            "type": "expense",
        },
    )
    assert transaction.status_code == 201

    assignment = await client.patch(
        f"/api/v1/transactions/{transaction.json()['id']}/budget-category",
        headers=headers,
        json={"budget_category_id": groceries["id"]},
    )
    assert assignment.status_code == 200
    assert assignment.json()["budget_category_name"] == "Groceries"

    summary = await client.get(f"/api/v1/budgets/summary?month={date.today().replace(day=1).isoformat()}", headers=headers)
    assert summary.status_code == 200
    grocery_summary = next(category for category in summary.json()["categories"] if category["name"] == "Groceries")
    assert grocery_summary["budgeted"] == "300.00"
    assert grocery_summary["spent"] == "87.50"
    assert summary.json()["uncategorized"]["transaction_count"] == 0


@pytest.mark.asyncio
async def test_bilt_housing_trio_counts_rent_once_in_ledger_and_budget(client: AsyncClient) -> None:
    headers = await register_and_authorize(client)
    month = date.today().replace(day=1) - timedelta(days=20)
    month = month.replace(day=1)
    day = month + timedelta(days=10)
    categories = await client.get("/api/v1/budgets/categories", headers=headers)
    housing = next(row["id"] for row in categories.json() if row["name"] == "Housing")

    async def create_account(name, account_type):
        response = await client.post("/api/v1/accounts", headers=headers, json={
            "name": name, "type": account_type, "balance": "3000.00",
        })
        assert response.status_code == 201, response.text
        return response.json()["id"]

    card_id = await create_account("Bilt Obsidian Card", "credit")
    cash_id = await create_account("Individual Cash Account", "investment")

    async def create_transaction(account_id, merchant, amount, posted_at, category_id=None):
        response = await client.post("/api/v1/transactions", headers=headers, json={
            "account_id": account_id, "posted_at": posted_at.isoformat(), "merchant": merchant,
            "category": "rent_and_utilities" if category_id else "general_merchandise",
            "amount": amount, "type": "expense",
        })
        assert response.status_code == 201, response.text
        transaction_id = response.json()["id"]
        if category_id and not merchant.startswith("Payment - Bilt"):
            assignment = await client.patch(f"/api/v1/transactions/{transaction_id}/budget-category",
                                            headers=headers, json={"budget_category_id": category_id})
            assert assignment.status_code == 200, assignment.text
        return transaction_id

    duplicate_id = await create_transaction(card_id, "Bilt", "-2180.00", day, housing)
    await create_transaction(card_id, "Payment - Bilt Housing", "2180.00", day + timedelta(days=1), housing)
    await create_transaction(cash_id, "Bilt Card - HOUSING Withdrawal WITHDRAWAL", "-2180.00", day + timedelta(days=2), housing)
    await create_transaction(cash_id, "Internet", "-49.99", day, housing)
    await create_transaction(cash_id, "Utilities", "-144.61", day, housing)
    isolated_id = await create_transaction(card_id, "Bilt", "-2180.00", day + timedelta(days=10))

    ledger = await client.get("/api/v1/transactions", headers=headers, params={
        "budget_category_id": housing, "include_totals": True, "limit": 1,
    })
    assert ledger.status_code == 200, ledger.text
    assert ledger.json()["totals"]["spending"] == "2374.60"

    filtered_card = await client.get("/api/v1/transactions", headers=headers, params={
        "account_id": card_id, "include_totals": True,
    })
    assert filtered_card.status_code == 200, filtered_card.text
    by_id = {row["id"]: row for row in filtered_card.json()["data"]}
    assert by_id[duplicate_id]["is_duplicate_bilt_housing_charge"] is True
    assert by_id[duplicate_id]["type"] == "expense"
    assert by_id[isolated_id]["is_duplicate_bilt_housing_charge"] is False

    overview = await client.get("/api/v1/activity/overview", headers=headers)
    summary = await client.get("/api/v1/activity/summary", headers=headers)
    assert overview.status_code == summary.status_code == 200
    assert overview.json()["summary"] == summary.json()
    visible = {row["id"]: row for row in overview.json()["transactions"]}
    assert visible[duplicate_id]["is_duplicate_bilt_housing_charge"] is True
    assert visible[isolated_id]["is_duplicate_bilt_housing_charge"] is False
    assert filtered_card.json()["totals"]["spending"] == "2180.00"

    summary = await client.get("/api/v1/budgets/summary", headers=headers, params={"month": month.isoformat()})
    assert summary.status_code == 200, summary.text
    housing_summary = next(row for row in summary.json()["categories"] if row["budget_category_id"] == housing)
    assert housing_summary["spent"] == "2374.60"

    # The matching legs can sit outside the selected month. Keep the bank
    # withdrawal and filter out only a uniquely identifiable duplicate.
    boundary = month - timedelta(days=1)
    first = await create_transaction(card_id, "Bilt", "-1900.00", boundary, housing)
    await create_transaction(card_id, "Payment - Bilt Housing", "1900.00", month, housing)
    await create_transaction(cash_id, "Bilt Card - Housing Withdrawal", "-1900.00", month, housing)
    filters = {"account_id": card_id, "since": boundary.isoformat(), "until": boundary.isoformat(),
               "include_totals": True}
    response = await client.get("/api/v1/transactions", headers=headers, params=filters)
    assert response.status_code == 200, response.text
    assert response.json()["data"][0]["id"] == first
    assert response.json()["data"][0]["is_duplicate_bilt_housing_charge"] is True
    assert Decimal(response.json()["totals"]["spending"]) == 0
    await create_transaction(card_id, "Bilt", "-1900.00", boundary, housing)
    ambiguous = await client.get("/api/v1/transactions", headers=headers, params=filters)
    assert ambiguous.status_code == 200, ambiguous.text
    assert len(ambiguous.json()["data"]) == 2
    assert not any(row["is_duplicate_bilt_housing_charge"] for row in ambiguous.json()["data"])


@pytest.mark.asyncio
async def test_agent_reports_missing_gemini_configuration(client: AsyncClient) -> None:
    headers = await register_and_authorize(client, "ai-config@example.com")
    response = await client.post("/api/v1/agent/chat", headers=headers, json={"message": "Summarize my plan"})

    assert response.status_code == 503
    assert "GEMINI_API_KEY" in response.json()["detail"]

    history = await client.get("/api/v1/agent/history", headers=headers)
    assert history.status_code == 200
    assert history.json() == []

    conversations = await client.get("/api/v1/agent/conversations", headers=headers)
    assert conversations.status_code == 200
    assert conversations.json() == []

    cleared = await client.delete("/api/v1/agent/history", headers=headers)
    assert cleared.status_code == 204


@pytest.mark.asyncio
async def test_rule_based_insight_refresh_replaces_previous_results(client: AsyncClient) -> None:
    headers = await register_and_authorize(client, "insight-refresh@example.com")
    account = await client.post(
        "/api/v1/accounts",
        headers=headers,
        json={"name": "Emergency Fund", "type": "depository", "balance": "5000.00"},
    )
    assert account.status_code == 201

    health = await client.post("/api/v1/financial-health/recalculate", headers=headers, json={})
    assert health.status_code == 422, health.text

    first = await client.post("/api/v1/insights/generate", headers=headers)
    second = await client.post("/api/v1/insights/generate", headers=headers)
    listed = await client.get("/api/v1/insights", headers=headers)

    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert listed.status_code == 200
    assert len(listed.json()) == len(second.json())
    assert "need a completed month" in listed.json()[0]["text"]
    assert {row["text"] for row in listed.json()} == {row["text"] for row in second.json()}
    assert {row["id"] for row in listed.json()}.isdisjoint(
        {row["id"] for row in first.json()}
    )
