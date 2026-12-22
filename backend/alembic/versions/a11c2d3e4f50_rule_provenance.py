"""Track automatic classifications without rewriting older manual reviews."""

from alembic import op
import sqlalchemy as sa

revision = "a11c2d3e4f50"
down_revision = "a10b2c3d4e5f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Unattributed historical reviews are deliberately protected. A deleted
    # rule can leave its historical provenance without changing the ledger.
    op.add_column("transactions", sa.Column("applied_merchant_rule_id", sa.Uuid(), nullable=True))


def downgrade() -> None:
    op.drop_column("transactions", "applied_merchant_rule_id")
