"""Preserve provider basis and price availability, and incomplete allocation scores."""
import sqlalchemy as sa
from alembic import op

revision = "c10d2e3f4a70"
down_revision = "b10c2d3e4f60"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Legacy zero values and observation dates cannot certify missing metadata.
    op.add_column("holdings", sa.Column("zero_basis_reported", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("holdings", sa.Column("provider_price_date", sa.Date(), nullable=True))
    op.alter_column("financial_health_scores", "diversification", existing_type=sa.Integer(), nullable=True)


def downgrade() -> None:
    # Refuse a lossy downgrade if new rows have no reliable equity exposure.
    op.alter_column("financial_health_scores", "diversification", existing_type=sa.Integer(), nullable=False)
    op.drop_column("holdings", "provider_price_date")
    op.drop_column("holdings", "zero_basis_reported")
