from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest

from app.domain.entities import Account, Holding, User
from app.domain.enums import AccountType, AssetClass
from app.domain.holding_valuation import holding_asset_class, unrealized_gain_loss
from app.api.v1.routes import investments
from app.persistence.repositories.holding_repository import _to_domain


@pytest.mark.parametrize("symbol", ["CUR:USD", "cur:usd", "SPAXX"])
def test_cash_positions_are_not_equity_gains_even_for_legacy_imports(symbol):
    assert holding_asset_class(symbol, AssetClass.EQUITY) == AssetClass.CASH
    assert unrealized_gain_loss(symbol, AssetClass.EQUITY, Decimal(0), Decimal(10000)) is None
    assert unrealized_gain_loss(symbol, AssetClass.EQUITY, Decimal(9000), Decimal(10000)) is None
    holding = _to_domain(SimpleNamespace(id=uuid4(), account_id=uuid4(), symbol=symbol,
        asset_class="equity", quantity=Decimal(10000), cost_basis=Decimal(0), market_value=Decimal(10000), as_of=date.today()))
    assert holding.asset_class == AssetClass.CASH


def test_unavailable_basis_is_not_profit_and_real_losses_are_preserved():
    assert unrealized_gain_loss("VTI", AssetClass.EQUITY, Decimal(0), Decimal(500)) is None
    assert unrealized_gain_loss("VTI", AssetClass.EQUITY, Decimal(600), Decimal(500)) == -100


@pytest.mark.asyncio
async def test_dashboard_gain_totals_only_include_eligible_holdings(monkeypatch):
    user = User(uuid4(), "test@example.com", "Test")
    account = Account(uuid4(), user.id, "Brokerage", AccountType.INVESTMENT, Decimal(20000))
    holdings = [Holding(uuid4(), account.id, symbol, Decimal(1), Decimal(cost), Decimal(value), cls, date.today())
                for symbol, cost, value, cls in [
                    ("VTI", "1000", "1200", AssetClass.EQUITY),
                    ("SPAXX", "0", "10000", AssetClass.CASH),
                    ("CUR:USD", "0", "5000", AssetClass.CASH),
                    ("UNKNOWN", "0", "3000", AssetClass.EQUITY),
                ]]
    for name, repo in {
        "AccountRepository": SimpleNamespace(list_for_user=AsyncMock(return_value=[account])),
        "InstitutionRepository": SimpleNamespace(list_for_user=AsyncMock(return_value=[])),
        "HoldingRepository": SimpleNamespace(list_for_user=AsyncMock(return_value=holdings)),
        "InvestmentValueSnapshotRepository": SimpleNamespace(daily_totals_for_user=AsyncMock(return_value=[])),
    }.items():
        monkeypatch.setattr(investments, name, lambda db, repo=repo: repo)
    result = await investments.get_investment_dashboard(user, None)
    assert all(h.last_price is None and h.price_as_of is None for h in result.holdings)
    assert result.total_value == 20000
    assert result.total_holdings_value == 19200
    assert result.total_cost_basis == 1000
    assert result.total_gain_loss == 200
    assert result.excluded_gain_loss_value == 18000
    assert result.gain_loss_holding_count == 1
    assert all(h.gain_loss is None and h.cost_basis is None for h in result.holdings if h.symbol != "VTI")
    holdings[0].last_price = Decimal("1200")
    quoted = (await investments.get_investment_dashboard(user, None)).holdings
    vti = next(h for h in quoted if h.symbol == "VTI")
    assert vti.last_price == Decimal("1200")
    assert vti.price_as_of == holdings[0].as_of
    holdings.pop(0)
    assert (await investments.get_investment_dashboard(user, None)).total_gain_loss is None
    holdings[-1].zero_basis_reported = True
    reported = await investments.get_investment_dashboard(user, None)
    assert reported.total_gain_loss == 3000
    assert reported.total_cost_basis == 0
    assert reported.excluded_gain_loss_value == 15000
    assert next(row.cost_basis for row in reported.holdings if row.symbol == "UNKNOWN") == 0


def test_account_detail_uses_the_same_basis_and_quote_date_as_dashboard():
    from app.schemas.financial_inputs import HoldingResponse

    holding = Holding(uuid4(), uuid4(), "FUND", Decimal("2"), Decimal(0), Decimal("100"),
                      AssetClass.UNCLASSIFIED, date.today(), last_price=Decimal("50"),
                      provider_security_id="private-security")
    fields = HoldingResponse.model_validate(holding).model_dump()
    assert fields["cost_basis"] is fields["price_as_of"] is None
    assert "provider_security_id" not in fields
    holding.zero_basis_reported = True
    assert HoldingResponse.model_validate(holding).cost_basis == 0


def test_health_omits_unavailable_diversification_and_normalizes_other_weights():
    from app.domain.entities import FinancialSnapshot, PlanningProfile
    from app.services.financial_health_service import FinancialHealthService

    user = User(uuid4(), "test@example.com", "Test")
    account = Account(uuid4(), user.id, "Cash", AccountType.DEPOSITORY, Decimal("6000"))
    snapshot = FinancialSnapshot(user, PlanningProfile(user.id), [account])
    score = FinancialHealthService().score(
        snapshot, Decimal("1000"), Decimal("0.20"), Decimal("0.20"), Decimal("0.60"), None,
    )
    assert score.diversification is None
    assert score.overall == 100
