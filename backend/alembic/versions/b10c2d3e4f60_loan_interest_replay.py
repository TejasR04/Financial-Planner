"""Keep the accrual window and the total interest already reflected in each loan."""

import sqlalchemy as sa
from alembic import op

revision = "b10c2d3e4f60"
down_revision = "a11c2d3e4f50"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing balances already include any historical interest. Begin replay
    # at the last known checkpoint on first use, without estimating prior days.
    op.add_column("accounts", sa.Column("loan_balance_reset_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("liabilities", sa.Column("interest_start_date", sa.Date(), nullable=True))
    op.add_column("liabilities", sa.Column("interest_charged", sa.Numeric(18, 2), nullable=True))


def downgrade() -> None:
    op.drop_column("liabilities", "interest_charged")
    op.drop_column("liabilities", "interest_start_date")
    op.drop_column("accounts", "loan_balance_reset_at")
