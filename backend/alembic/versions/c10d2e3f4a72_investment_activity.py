"""Store a rolling, normalized activity window per investment account."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "c10d2e3f4a72"
down_revision = "c10d2e3f4a71"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "investment_activity",
        sa.Column("account_id", postgresql.UUID(as_uuid=True),
                  sa.ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("observed_from", sa.Date(), nullable=False),
        sa.Column("as_of", sa.Date(), nullable=False),
        sa.Column("events", postgresql.JSONB(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("investment_activity")
