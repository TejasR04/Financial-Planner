from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel


class InvestmentEvent(BaseModel):
    day: date
    kind: str
    subtype: str
    symbol: str | None
    amount: Decimal | None
    currency: str | None
    quantity: Decimal | None = None
    price: Decimal | None = None
    fees: Decimal | None = None


class AccountActivity(BaseModel):
    account_id: UUID
    source: str
    observed_from: date | None
    as_of: date | None
    first_balance: date | None
    last_balance: date | None
    events: list[InvestmentEvent]
