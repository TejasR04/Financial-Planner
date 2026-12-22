# Follow-up for recurring paycheck and rent classification

Keep this investigation independent of the UI port. No change to classification is authorized as part of this UI commit.

The user reports recurring paychecks of the same amount sometimes appear as income and sometimes receive a different classification. Recurring rent payments can also be inconsistent. The desired labels and actual mismatches should be checked against examples before changing rules. The cause is unconfirmed.

Compare two correct and two affected occurrences for each merchant when available. Use account-scoped, redacted examples. Trace original merchant/description, provider category, amount sign, posted date, pending-to-posted ID changes and modified or removed records. Compare stored type, user overrides, merchant rules, review state, budget category, exclusions, and the rendered ledger and cash-flow totals. Check ordering ties and pagination independently of classification.

Reproduce across repeat sync, manual override, pending replacement, duplicate amounts, and similarly named merchants. Verify one stored entry per posted transaction, stable explicit choices and consistent totals across Transactions, Budget, Overview, Meri and the daily report. Never infer a recurring category from amount alone.

If reproduced, land a focused regression test and fix in a separate commit based on main, independent of UI commits. Preserve existing uncommitted work. No production data edits.
