"""Record observed liquidity without inferring balances for older dates."""
from alembic import op
import sqlalchemy as sa

revision = "c10d2e3f4a71"
down_revision = "c10d2e3f4a70"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("net_worth_snapshots", sa.Column("liquid_assets", sa.Numeric(18, 2), nullable=True))


def downgrade() -> None:
    op.drop_column("net_worth_snapshots", "liquid_assets")
