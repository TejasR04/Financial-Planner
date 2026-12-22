# Meridian financial data audit

Started December 22, 2026 • feature/meridian-speed-chat • application revision 16a737c

This is a review of local code and synthetic examples. Production rows, bank feeds and delivered Telegram messages have not been inspected. The implementation table below supersedes the original findings and review line numbers. High means a materially wrong amount or classification is possible. Medium means incomplete, ambiguous or inconsistent reporting. All paths are relative to the repository. The final checkpoint lists remaining tests.

## Implementation checkpoint, December 22, 2026

Backend commit 203dc9c and frontend commit f1dbfea on feature/meridian-speed-chat. Changes are local. No production database, personal transactions, live Plaid connection or external Hermes task was modified.

| IDs | Implementation and evidence | Limits and follow-up |
| --- | --- | --- |
| B1, H1 | Hermes remaining now includes uncategorized spending. The original fixture returns $610.40 remaining and $149.60 pending. New captures return a separate month-to-date cash_flow aggregate through the financial date. See test_agent_summary.py and test_daily_reports.py. | Old snapshots do not acquire missing fields. Missing amounts remain unavailable. Confirm real delivery and message size. |
| B2, B3, B4 | Current Budget, category drilldown, Meri and reporting stop at the financial date. The review panel splits incoming and outgoing by status. Partial first months keep unobserved days blank. See test_budget_service.py and budget-page.test.tsx. | Transactions can still show the entire calendar month. Future entries can be viewed in the ledger. The original review card already labeled all-time scope. |
| T1, T4, T5, C1 | Specific merchant rules win by distinct matching word count, with newer rules breaking ties. Reviewed choices are protected. Confirmed same-account pending predecessors carry overrides into settlement. Signed income reversals flow through charts, drilldowns and averages. See test_paycheck_rules.py, test_activity_history.py and budget-cash-flow.test.ts. | Pre-migration reviewed rows have no rule provenance and stay protected. Inspect any historical incorrect paychecks manually before changing them. A feed without predecessor IDs cannot guarantee continuity. |
| T2, T3 | Explicit purchase refund markers on depository credits reduce spending. Payroll and tax labels are protected. Added PostgreSQL coverage for a cross-month Bilt trio and competing charge in test_financial_workflows.py. | Ambiguous credits are left unchanged. Retained conservative Bilt matching. No evidence yet that an actual current rent payment is doubled. PostgreSQL coverage has not run. |
| N1, N2, M5 | Net worth uses signed assets less outstanding debt including overdrafts. Meri gets the scenario starting balance separately from retirement accounts. See test_relevant_activity.py. | Correction to N1 below. AccountRepository.create and update already normalize positive manual debt. The discrepancy was reproduced on unnormalized domain objects. It is not evidence that normal new account saves produce positive debt. |
| L1–L4 | Manual loans use simple interest on principal, actual days divided by 365, with interest paid first. Payments replay in chronological order and future merchant payments are excluded. Repeated refreshes do not compound accrued interest. Monthly payment dates recover after February. See test_loan_balance_automation.py. | Estimate only. The first checkpoint, a new balance or a changed APR limits historical replay. Prior records are not reconstructed. Confirm post-migration idempotence with real PostgreSQL locks. |
| C2, C3, C4, F2 | Chart failures show unavailable instead of invented zero months. CSV stops at today's financial date. Interval explanations distinguish inclusive activity from observed balance changes. New York is the frontend default with NEXT_PUBLIC_FINANCIAL_TIMEZONE override. The provider checks for midnight and refreshes cached data. | Keep browser build configuration aligned with backend financial_timezone. Existing user-selected filters are preserved. Test a real device crossing midnight. |
| M1–M4 | Meri's count follows the cash-flow filter. ISO ranges retain both endpoints. Assigned transfers count in detail totals. Local context fetches the complete range if it exceeds 2,000 rows and withholds totals when counts disagree. Tested with 2,001 rows in test_relevant_activity.py. | Large windows can require a second full database read. Profile memory and query cost before scaling. Test live model tool selection separately. |
| I1–I5, F1 | Investment history states active-account scope. Matching symbols aggregate consistently, mixed quotes are suppressed and exact small values are available. Explicit provider zero basis is distinct from missing basis. Quote dates can be unknown. Funds with unverified exposure no longer count automatically as equity. See test_investment_valuation.py, test_portfolio_allocation_service.py and investments-page.test.tsx. | Historical zero basis and missing dates cannot be inferred. New provider classifications apply on resync. Unknown fund mix disables allocation advice and removes diversification from the weighted health score. History still follows active accounts. The chart measures value change, not returns. |
| P1–P3 | Net worth and retirement use month-end deposits. The one-year example now agrees at $1,232.65. Overview passes profile inflation, explains zero contributions and omitted deficit withdrawals, and supports retry. See test_services.py and data-provider.test.tsx. | Deficits are disclosed rather than simulated. Loan payoff in the overview projection remains approximate. |

### Deployment and remaining checks

- Apply migrations in order a11c2d3e4f50, b10c2d3e4f60 and c10d2e3f4a70 after testing a disposable PostgreSQL copy. Alembic generated the SQL offline and reports one head. Docker Desktop's engine was unavailable. Downgrading the final migration to non-null diversification needs a decision on saved scores with missing values. Keep a backup.
- Run the integration suite using the isolated meridian_test database. Repeat Bilt, pending settlement, historical reports, two simultaneous account refreshes and repeated scheduled payments against the database. Live delivery, actual classification history, cross-device timezone and provider metadata remain unverified.
- Full local runs passed 428 backend unit tests and 168 frontend tests. Final copy and reversal changes also passed the 12 targeted frontend tests. Eight backend warnings concern deprecated lifecycle handlers. TypeScript, ESLint, mypy and Ruff were clean.
- The production build passed. On the final synthetic run with a 300 ms API delay, warmed Budget, Transactions and Overview opened in 132–187 ms without additional API requests. Meri passed browser checks at widths of 320, 390, 410, 768 and 1,440 px. These are local observations.
- The cumulative meridian-audit-fixes.patch replaces the earlier speed/chat patch for a clean checkout of the same base. Do not apply both patches. The feature branch itself already contains both rounds of changes.

## Original review log


### B1 • High • Hermes reports too much remaining when expenses are unassigned

Verified in backend/app/services/agent_summary.py lines 33–53 and app/(app)/budget/page.tsx lines 86–90 and 302. The existing passing fixture in backend/tests/unit/test_agent_summary.py lines 22–33 expects $625.40 remaining on $3,000 with $2,374.60 categorized and $15 unassigned. The Budget card shows $3,000 − $2,374.60 − $15 = $610.40. Hermes already includes the $15 in total_spending. Its pending_included also omits $5 unassigned pending, showing $144.60 instead of $149.60 across all spending. Derive remaining and pending from the same scope as total_spending. Test a refund, a missing unassigned block and a case where unassigned expenses alone push the budget over the limit.

### B2 • Medium • Different cutoffs for the same month

backend/app/api/v1/routes/budgets.py lines 118–126 queries through month end. backend/app/services/daily_reports.py lines 65–66 and 162–170 queries through the capture date. A recorded expense dated December 30 can be included in December Budget but absent from a December 22 capture. Later edits also legitimately differ from a frozen report. Show both cutoffs explicitly. Compare the same capture and date window before diagnosing missing data. This only concerns rows that already exist.

### C1 • Medium • Income reversals disappear from budget cash flow

lib/cash-flow.ts cashFlowAmounts preserves negative income. lib/budget-cash-flow.ts budgetCashFlowAmounts only accepts positive income. For income +$1,000 and a reversal classified as income −$100, those helpers give $900 and $1,000. Confirm which import paths retain signed income and test a manual reversal. Assigned transfers and uncategorized expenses also differ by design between the two helpers. Do not force those scopes to agree without clarifying labels.


### N1 • High • Positive manual debt increases net worth in Accounts API and Meri

Reproduced with real Account and FinancialSnapshot objects. Create a manual depository balance of $1,000 and a manual loan balance of +$200. backend/app/domain/entities.py lines 94–102 considers this loan outstanding. The snapshot net_worth at 202–203 and backend/app/api/v1/routes/accounts.py lines 122–131 sum raw balances to $1,200 despite assets of $1,000 and liabilities of $200. backend/app/ai/context.py line 78 forwards the snapshot result. backend/app/persistence/repositories/net_worth_snapshot_repository.py lines 21–26 and backend/app/services/daily_reports.py lines 87–95 and 293 instead yield $800. The create API accepts either sign (backend/app/schemas/account.py line 35 and accounts.py line 146). Use assets minus liabilities in a single helper. Preserve positive linked credit overpayments as assets. Test positive and negative manual debt, zero debt and linked credit.

### N2 • Medium • Meri drops negative depository balances from assets

For two depository balances of $1,000 and −$50, the same probe returned $950 net worth and $950 in chart assets. backend/app/ai/context.py lines 41–48 only includes positive assets, producing $1,000 assets and $0 liabilities. Use the common totals from N1. Verify the context invariant that assets less liabilities equals net worth for an overdraft.

### I1 • Medium • Archiving changes the investment chart retrospectively

backend/app/persistence/repositories/investment_value_snapshot_repository.py lines 132–157 filters by account status today, then carries forward each active account's last observation. If A and B each held $100 on day one and B is archived on day two, day one becomes $100 instead of the recorded $200. Net worth stores daily totals and keeps day one unchanged. Choose between explicitly labeling history as currently active accounts only and preserving historical membership. Test archive, restore, missing days and a new account's first snapshot.

### I2 • Medium • Missing and genuine zero basis collapse together

backend/app/providers/plaid_client.py line 281 maps missing and zero basis to zero. backend/app/domain/holding_valuation.py excludes cash and nonpositive basis. backend/app/api/v1/routes/investments.py lines 104–108 and 130–157 correctly compares only eligible market value to eligible basis and returns null gain if none qualify. app/(app)/investments/portfolio-breakdown.tsx lines 115–117 shows a dash then. The limitation is that a verified zero basis cannot be represented separately. Preserve a nullable basis or availability flag through ingestion and storage. Do not infer gains for old zero rows. Test a $120 holding with $100 basis, $50 cash and $80 unknown basis, expecting $20 known gain and $130 excluded.

### Investment chart interpretation • Confirmed behavior

components/charts/history-explorer.tsx lines 16–18 and 75–80 calculates a balance delta divided by positive starting value. A deposit from $1,000 to $1,200 with flat prices shows +20% balance change and does not establish a 20% investment return. app/(app)/investments/page.tsx lines 183–184 and 208 explains deposits. The change label is hidden on small screens. Keep the qualifier next to the mobile percentage. YTD uses the first in-year observation, so it excludes the movement from the prior close to that point. Test December 31 to January 2 before adding a performance metric.


### N1 follow-up • Overview also affected

lib/data-provider.tsx lines 344, 365 and 393–399 reads the Accounts API net_worth into the KPI and Today point alongside the separately calculated assets and liabilities. This can make the first projected point disagree with the last observation. The loan automation service lines 108–111 also disables rules for a nonnegative balance. Normalize the manual sign at the input boundary and account for legacy rows.

### L1 • High • Interest depends on how often the application runs

Reproduced by calling LoanBalanceAutomationService._accrue_interest (backend/app/services/loan_balance_automation_service.py lines 238–257) on a −$10,000 loan at 0.10 with last_interest_accrual_date January 1. Calling on January 31 alone produces −$10,082.19. Calling every day from January 2 through January 31 produces −$10,082.51. Each run rounds and adds interest to the next run's principal. Account reads trigger apply (accounts.py lines 120–122). Define the intended accrual convention and implement it independently of request cadence. Test daily, monthly and interrupted runs with the same payment dates.

### L2 • High • A future cleared transaction can reduce a loan today

backend/app/services/loan_balance_automation_service.py lines 205–235 filters merchant payments from rule creation onward with no upper bound. Only the interest date is capped at today. A matching cleared −$100 row dated tomorrow reduces principal immediately if present. Restrict the query through financial today. Test tomorrow, today, pending, deletion and replay. The query also takes the rule timestamp's date directly, so test a rule created during the local evening across UTC midnight.

### L3 • Medium • Multiple loan rules can accrue out of order

The same service lines 103–116 processes rules by account and UUID, finishing each rule before starting another. The interest cursor cannot move backward. If one rule applies a payment on day 20 before another applies one on day 5, the latter payment misses its effect on interest for the intervening days. Reproduce with two rules and swapped IDs. Merge due events by effective date per account before accrual.

### T1 • High • An overlapping category rule can reclassify a paycheck

backend/app/domain/merchant_rules.py lines 16–34 matches all stable tokens anywhere in a merchant, without order, account or amount direction. backend/app/persistence/repositories/budget_repository.py lines 93, 120–128 and 146–186 prioritizes the most recently saved rule. Saving a category rule includes already reviewed rows and sets non-transfer types to expense. A newer category rule for “Acme” can therefore change “Acme Payroll” to an expense despite an older income rule. A positive amount then behaves as a refund. Normal automatic reruns skip reviewed rows. Confirm overlaps using a redacted rule list and order before attributing the actual paycheck issue. Add a preview of affected rows, conflict handling and separate controls for rewriting reviewed history.

### T2 • Medium • Non-card refunds can appear as income

backend/app/providers/plaid_client.py line 312 negates the provider amount. backend/app/providers/plaid_provider.py lines 368–392 treats non-transfer credits on credit cards as expense offsets but defaults positive depository rows to income. A $100 debit purchase and a $25 debit refund can therefore show $100 spending and $25 income rather than $75 net spending. Net cash flow stays −$75. Test linked refund pairs, unrelated deposits, user overrides and pending replacements. Do not classify every bank credit as a refund.

### T3 • Bilt case • Existing guard with limited coverage

The screenshot reconciles to $2,180 + $49.99 + $144.61 = $2,374.60 if rent is counted once. The discrepancy of $2,180 is exactly one extra leg. backend/app/persistence/bilt_housing.py lines 9–71 matches the specific card charge, payment and bank withdrawal within seven days. It deliberately avoids ambiguous competing charges. A changed merchant string, a withdrawal marked transfer or an archived source can prevent the match. backend/tests/integration/test_financial_workflows.py lines 94–146 covers the standard trio and an isolated charge. Unit coverage passed. PostgreSQL integration has not been run here. I cannot confirm this historical issue persists.

### B3 • Medium • Review amounts mix inflows and outflows across months

backend/app/persistence/repositories/budget_repository.py lines 278–292 returns all unreviewed active-account rows. app/(app)/budget/page.tsx lines 90–91 and 410–412 sums absolute values by status. A $1,000 deposit and a $100 purchase display $1,100 posted in review, even on another month's page. This is gross review volume. Label it all dates and split deposits and withdrawals. It should not be compared with net monthly spending.

### Scheduled contributions • Confirmed behavior

backend/app/services/investment_contribution_service.py processes each missed scheduled_for date once, then records account and holding values as of the run date. It does not reconstruct missed historical balances or debit a funding account in this path. Test two missed months and clearly distinguish contributions entered from outside the tracked accounts from transfers between tracked accounts.


### T4 • High • Rule precedence differs between the planning averages and the report

Reproduced directly with ActivityHistory.budget_monthly_cash_flow and read_budget_inputs. Pass one unreviewed +$1,000 income row “Acme Payroll” on November 1, with November the only completed month. Pass two ActivityRule objects newest first, “acme payroll” → income and “acme” → transfer. The reporting reader returns income, while the activity average returns $0 income and $0 expense. backend/app/services/activity_history.py lines 95–112 visits every match. backend/app/services/budget_read.py lines 17–26 stops at the first. backend/app/persistence/activity_history.py lines 34–51 passes the newest-first list. With a category rule first and income second, the report yields a categorized expense and the average $1,000 income. Use one classifier for virtual and persisted treatment. Test before and after the first ledger read, since the latter can persist a rule and hide the inconsistency.

### T5 • High risk • Overrides can be lost when a pending row is replaced

backend/app/providers/plaid_client.py lines 293–314 passes the current external transaction ID and pending flag but no predecessor ID. backend/app/persistence/repositories/transaction_repository.py lines 389–470 reconciles by external ID or an imported CSV candidate. A new posted ID plus removal of the old pending ID can lose manual overrides and review state. Confirm using a synthetic sync with changed merchant and amount, a reviewed pending ID, and a replacement posted ID. Verify same-ID modifications separately. Preserve explicit overrides using a confirmed predecessor link. Avoid fuzzy merging similar paychecks.

### C2 • High • Failed optional requests can create false zeroes on Overview

lib/data-provider.tsx lines 245–266, 324–332 and 532–544 uses empty arrays on failure of recent transactions or budget categories, then still computes cashflowSeries. With history_start present, a failed ledger can display available months with zero values. A failed categories request creates an empty active set, making assigned spending disappear from lib/budget-cash-flow.ts. A general warning and null ledgerWindow do not invalidate the chart values. Simulate each failure independently and show unavailable or visibly stale data instead.

### C3 • Medium • Cash-flow CSV can include future dates

components/cash-flow-panel.tsx lines 84–88 filters the period export only by its start. lib/data-provider.tsx requests all transactions since the start of the 12-month window. lib/dashboard-data-helpers.ts lines 72–88 discards later months and dates beyond today. Compare December 22 against December 30 and January 2 rows. Cap the CSV at the same end date. The export intentionally includes all transaction types.

### B4 • Medium • Partial history and future spending distort the pace comparison

backend/app/services/budget_service.py lines 82–95 treats the full first month as covered whenever history begins by month end. Starting on day 15 produces zeroes for days 1–14 instead of unknown observations. The daily curve ends at today, while the rollup at lines 140–173 includes later rows and extrapolates their amounts using elapsed days. Test a $310 expense on December 30 viewed December 10. It adds $0 to today's curve, $310 to the total and $961 to the category forecast ($310 × 31 / 10). Separate planned amounts from actual spending before extrapolating.

### H1 • Medium • Hermes lacks a true ledger spending summary

backend/app/api/v1/routes/reports.py lines 23 and 33 and backend/app/mcp_server.py lines 145 and 164 use the same allowlist in backend/app/services/agent_summary.py lines 56–87. It forwards aggregate assets, liabilities, net worth, investment account value, budgets, freshness and optional changes. Ledger income, net cash flow, holdings basis and unrealized gain are absent. Budget total_spending includes assigned transfers and excludes ignored expenses, so it cannot substitute for ledger spending. A compact server-computed inclusive date range and signed totals would close the reporting gap without exposing transaction data. No live tool-limit failure was reproduced. Current summaries supply captured_at but no top-level date (daily_reports.py lines 596–610), leaving date null. Daily and current responses should specify the effective financial date.

### M1 • Medium • Meri's spending count and totals cover different rows

backend/app/ai/tools/activity_tools.py lines 57–64 takes matching_transaction_count from all ledger rows and totals from totals_for_user, which forces cash_flow_only in backend/app/persistence/repositories/transaction_repository.py lines 160–170. One purchase and nine transfers give ten matches but only one contributing row. Label the counts separately. Meri's budget tool includes unassigned and pending amounts, matching the site's overall spending scope.


### I3 • High • Two securities sharing a symbol give different headline and chart values

backend/app/providers/plaid_client.py lines 273–287 uses a ticker, a name truncated to 20 characters, or UNKNOWN. backend/app/persistence/repositories/holding_repository.py lines 150–185 can preserve distinct provider securities. The history repository lines 53–58 and backend/app/api/v1/routes/investments.py lines 72–83 sum matches by account and uppercased symbol. In contrast, app/(app)/investments/page.tsx lines 87 and 101–105 uses the first matching holding. portfolio-breakdown.tsx line 273 uses just the symbol as a React key. Two UNKNOWN positions worth $40 and $60 produce $100 in history but a $40 headline if the smaller one comes first. Use an internal holding identity throughout or explicitly aggregate both views and suppress mixed quotes.

### I4 • High risk • Fund structure substitutes for asset exposure

backend/app/providers/plaid_provider.py lines 409–423 maps every ETF and mutual fund that did not match the earlier cash checks to equity. A fixed-income fund delivered as type ETF with is_cash_equivalent false will appear in equity. A $600 stock and $400 bond ETF could therefore show 100% equity instead of 60%. Test synthetic securities and introduce verified asset-class overrides or an unclassified bucket. No live holdings were inspected.

### I5 • Medium • Observation time can look like a verified price date

backend/app/providers/plaid_client.py lines 270–287 substitutes financial_today when institution_price_as_of is missing. backend/app/api/v1/routes/investments.py lines 76–89 and 160–161 uses that date as price_as_of if a price exists. app/(app)/investments/page.tsx lines 156–160 then displays “Price as of” today. Preserve an unknown quote date separately from retrieval time. The position chart appends today's current stored value even if the quote is older. Test a Friday quote read Monday and a missing quote date.

### F1 • Medium • Small positions and prices can display as zero

app/(app)/investments/portfolio-breakdown.tsx line 270 caps quantity at four fraction digits. lib/data.ts lines 9–30 caps full money labels at two, including the investment quote in investments/page.tsx line 156. A 0.000031 position rounds to 0 and a $0.004 price to $0.00. Use adaptive significant digits for quantity and unit price, retaining cent precision for totals. The upstream USD-only validation in backend/app/providers/plaid_provider.py line 351 and backend/app/schemas/account.py line 36 makes the shared dollar formatter appropriate for accepted accounts.


### P1 • High • Monthly contributions use two different schedules in one preview

Reproduced with PlanningAssumptions(64, 65), expected_return 0.06, monthly_contribution $100, no accounts or starting portfolio, and annual contribution $1,200. NetWorthProjectionService.project returns $1,200 after one year. RetirementProjectionService.project returns $1,232.65. backend/app/services/scenario_service.py lines 96–111 feeds both services the same annual amount. net_worth_projection_service.py lines 106–113 adds it annually after growth. retirement_projection_service.py lines 59–67 uses monthly deposits. In this controlled case the portfolio is the only asset. Use the same monthly timing and test both preview trajectories and zero return.

### P2 • Medium • Overview ignores the user's inflation rate for cash

lib/data-provider.tsx lines 403–409 sends no inflation rate. backend/app/schemas/simulation.py NetWorthSimulationRequest lacks the field. backend/app/api/v1/routes/simulations.py lines 80–96 builds PlanningAssumptions with the default 2.8% inflation, although net_worth_projection_service.py lines 93–99 adjusts depository APY for inflation. At zero APY and $1,000, one year yields $1,000 / 1.028 = $972.76 even for a profile set to zero inflation. Pass the saved rate and include it in cache identity.

### P3 • High risk • A persistent deficit projects as zero contributions

lib/data-provider.tsx lines 339–342 and 403–424 uses max(0, monthly surplus or 0) × 12. Missing history and a $500 monthly deficit both send zero, omitting a possible $6,000 annual drawdown. The backend explicitly disallows negative contributions. app/(app)/page.tsx lines 35–36 describes a personal projection without that condition. Disclose the assumption or model withdrawals. Also show an error and retry if a failed projection leaves just Today's point. The net-worth service assumes 3% annual liability reduction independently of the actual loan schedule.

### L4 • Medium • Corrections replay principal without recalculating elapsed interest

backend/app/services/loan_balance_automation_service.py lines 121–180 reverses and reapplies merchant adjustments, but leaves the prior accrual date and capitalized interest intact. Test a $100 payment backdated to day 10 after day 30 has accrued, then delete it. Compare with processing the same events in order. Also verify whether archived funding accounts should be excluded on replay as they are in the initial search.

### F2 • Medium • Browser month and reporting month can diverge

lib/local-date.ts lines 1–21 and lib/dashboard-data-helpers.ts use the browser calendar. backend/app/core/financial_date.py and backend/app/core/config.py line 14 use the configured financial timezone, default America/New_York. At January 1 00:30 UTC a UTC browser opens January while the financial date is still December 31. Test local midnight, traveling, and a tab held open over month end. Display a shared as-of date and refresh date-sensitive cached responses at that boundary.


### M2 • High • Meri's context parser collapses selected date ranges

Reproduced with backend/app/ai/relevant_activity.py _requested_period lines 65–79. The question “How much did I spend from 2026-12-01 to 2026-12-22?” returned December 1 for both bounds. The same occurred with the net worth prompt from components/charts/interval-activity.tsx lines 53–64. The context builder at lines 204–215 and 233–241 can also replace explicit comparison periods with a trailing 12-month lookup. This is a parser issue. The model can separately call a correct date-range tool, so an incorrect final answer is not guaranteed. Pass validated structured dates from the chart. Test through, to, a single date and a cross-year range.

### M3 • Medium • Meri can give two different answers for assigned transfers

backend/app/ai/relevant_activity.py lines 244–257 includes expense and transfer rows in budget_totals. Lines 315–334 only include expenses in matching_activity.budget_counted_expense. A single −$100 categorized transfer matching a detail question yields $100 and $0 respectively. Use the shared budget amount calculation for both. Test an incoming reimbursement as well.

### M4 • High risk • Local Meri totals can be computed from only the newest 2,000 rows

backend/app/ai/relevant_activity.py lines 204–215 loads a bounded sample. Lines 244–334 compute aggregate and monthly results from it, including zeroes for absent months. ledger_sample_incomplete marks truncation, but the numeric fields still look complete. Test 2,001 rows with the oldest the only purchase in its month. Compute aggregate totals in SQL over the full period and keep the sample for local name matching only. This is distinct from Hermes transport size.

### M5 • Medium • Planning and Meri need distinct retirement balance labels

lib/retirement-portfolio.ts and lib/data-provider.tsx lines 459, 506 and 597 include taxable investments and retirement accounts as the projection starting portfolio. backend/app/ai/context.py lines 49–56 and 82 provides a narrower positive retirement-account total. A $10,000 brokerage and $5,000 retirement account mean $15,000 for the scenario and $5,000 in that context field. Keep the narrower name, add the exact projection starting portfolio when needed, and test that forecasting consumes the latter.

### C4 • Medium • Snapshot change and date selection have different boundaries

components/charts/net-worth-history-chart.tsx passes the first and last observed dates to components/charts/interval-activity.tsx lines 14–24. Activity includes both dates and labels this explicitly. A deposit already reflected in the first balance will be included in selected income but produce zero balance change when the two balances match. This is an interpretation limit, not a math error. Keep inclusive ledger browsing distinct from a future reconciliation view that would need actual observation timestamps.


## Verification and resume checkpoint

The UI and navigation work was committed first in bcf65a5 and 16a737c. The audit is documentation only. The original checkout remains separate. Continue on feature/meridian-speed-chat in C:/workspace/meridian-ui. Recheck git status before making changes. The accompanying patch, if used elsewhere, targets the file tree of main at 912ea670923b777a3a95bfe00baa306183a039b3. No deployment was performed.

### Checks completed

- Production Next build succeeded. Frontend 161 tests across 45 files passed, backend 391 unit tests passed with eight warnings. TypeScript, ESLint, mypy and Ruff reported no errors. These tests describe current behavior and do not establish financial correctness.
- Production browser run with synthetic responses and an artificial 300 ms API delay. Two repeat Overview timings fell from 874 and 874 ms to 169 and 180 ms. First Transactions after warmup fell from 940 to 147 ms. Budget opened in 168 and 154 ms after warmup with zero extra API requests. The original Budget selector fired prematurely, so there is no valid Budget speedup ratio. Meri checked at 320, 390, 410, 768 and 1440 px, including a 355 px short viewport, draft retention and Escape. No physical phone or live server was used.
- Checked all 320 combinations of five transaction types, ±$15, pending or cleared, assigned or unassigned, included or ignored, duplicate flag on or off, and shop or Bilt payment merchant. budget_amount agreed with reconcile_budget budget_spending in all 320.
- Compared Python cash_flow_amounts and assigned budget spending with actual TypeScript cashFlowAmounts and budgetCashFlowAmounts expense outputs on 960 combinations. Used the five types, two signs, two assignment states, two ignored states, two duplicate states, four merchant patterns and three provider categories. Zero mismatches under identical inputs. The check intentionally separated the different income policies in C1. It did not exercise SQL filtering or provider ingestion.
- Direct local probes reproduced B1, N1, N2, T4, L1, P1 and M2. Other findings are based on the referenced source paths and conditional examples. No real account records were needed.

### Original regression plan (see current checkpoint above)

1. Write regression tests for T1, T4 and T5 using two overlapping rules, both creation orders, one reviewed paycheck, an unreviewed paycheck and a pending-to-posted replacement. Compare the same synthetic ledger before and after opening Budget. Include archived accounts.
2. Run the PostgreSQL financial workflow integration suite against an isolated test database. Exercise T3 with the exact three legs, a second legitimate charge, two nearby pending entries, a renamed withdrawal and a month boundary. Verify the SQL plan and count query on a large synthetic ledger. PostgreSQL integration remains unverified.
3. Use one frozen clock and dataset for Budget, Transactions, Overview, Meri and both Hermes transports. Check B1, B2, C1–C3, H1 and M1–M4. Include refunds, uncategorized activity, 2,001 rows, errors and page boundaries. Check actual tool response size separately from Telegram delivery.
4. Tie N1 and N2 to an account-sign test matrix. Run L1–L4 against event histories with missed months, leap day, a backdated reversal and alternate rule IDs. Validate manual balance changes against the account history on the same date.
5. Verify I1–I5 with synthetic holding identifiers, missing basis, cash, duplicate ticker symbols, stale quotes and account archive/restore. Compare P1–P3 against deterministic monthly schedules and a fixed-seed Monte Carlo run. Check small amounts, dark mode, mobile views, export formatting and month rollover.
6. Keep fixes separate from this catalogue. For each verified change, record its commit, regression test and remaining limitations here. The live Plaid feed, actual personal classifications and delivered Hermes text remain unverified.
