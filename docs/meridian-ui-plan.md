# Meridian UI migration plan

First pass · December 21, 2026 · Compare the live React routes with [the interactive study](meridian-interactive.html). The study uses sample arrays, session-only edits and simplified pages. Keep the React routes, business rules and tests as the starting point. Port the visual treatment and individual interactions in stages.

## 1. Establish feature coverage before replacing any screen

Paths in the first column are relative to `app/(app)`. The middle column is a checklist for the new screens. Each row needs a desktop and a touch walkthrough with realistic data before release.

| Route and source | Existing behavior to preserve | Proposed interaction and test |
|---|---|---|
| Shared layout, `layout.tsx`, `components/app-shell.tsx`, `components/topbar.tsx` | Auth guard, demo boundary, theme, command palette, mobile navigation, account linking, sync issues and Meri dock | Collapse the rail without losing keyboard focus. Open the sync timestamp to inspect institution failures and retry. Keep a visible Sync action and announce results on mobile. |
| Overview, `page.tsx` | Net worth history and projection, liquid assets, completed-month average and savings rate, actuals and outlook, CSV, recent transactions, allocation drift and rule-based insights | Keep the chart dominant. Put History and Projection above it. Use the metric strip to switch series. Keep cash-flow details and allocation below. Clicking a recent row opens that exact transaction by ID. |
| Transactions, `transactions/page.tsx` | Add and edit, merchant and amount search, month navigation, date presets, account, category, direction, type, disconnected accounts, cash-flow filter, totals, pagination, bulk review, classification and merchant rules | Keep month and search visible. Show applied filters as removable controls. Preserve query and scroll when a drawer closes. Next and previous follow the filtered order. Test failed saves and partially successful bulk edits. |
| Budget, `budget/page.tsx` | Month, spending pace, pending amounts, category creation, edits, deletion and sorting, review queue, approval, merchant rules and ledger links | Select a category to see the transactions behind its total. Preview the remaining budget while editing a limit. Apply only on save. Keep the all-date review queue separate from the selected month. |
| Accounts, `accounts/page.tsx` | Manual accounts, linked institutions, sync, reconnect, access updates, financial details, debt plan, unlink and archive | Expand an institution inline to show account balances and last successful sync. Preserve deep links and confirmations. Respect the existing working-tree edits. |
| Investments, `investments/page.tsx` | Account balances, holding values, unrealized gains, allocation, account and holding histories and ranges | Select a holding to inspect its history without losing the table position. Keep the account and symbol together. Show data freshness and distinguish balance change from investment performance. |
| Projections, `projections/page.tsx` | Scenario creation, edit, delete, baseline, assumptions, dollar display, comparison and sensitivity | Pin a baseline and inspect both scenarios at the same age. Preview edits locally, run simulations explicitly and discard superseded responses. Keep dollar units visible. |
| Insights, `insights/page.tsx` | Financial health, generated recommendations, deterministic checks, Meri and refresh | Open supporting figures from a recommendation. Separate generated guidance from measured values. Show which refresh failed if only some calls succeeded. |
| Settings, `settings/page.tsx`, `components/settings-forms.tsx` | Profile, planning, institutions, integrations, archives, notifications, restoration restrictions and permanent deletion | Deep-link each section. Use a mobile section picker. Preserve unsaved edits on failed saves. Keep destructive actions away from routine changes. |
| Entry routes, `app/(auth)` and `app/onboarding` | Login, registration, recovery, reset, demo access and onboarding | Carry over type and field spacing. Check keyboard order, inline errors, redirects and password manager behavior. |

## 2. Resolve data differences first

1. **Refresh the active view.** In `lib/data-provider.tsx`, `components/topbar.tsx`, Transactions and Budget, connect successful sync to the visible query. Preserve filters and month. Test with an added transaction and verify the visible total, review queue and overview update once. Avoid double fetching from local reload counters.
2. **Remove the shared wait.** Split the provider's 13 parallel tasks by owner. Let the shell render after authentication. Settings should avoid history, simulations and investment requests until required. Fetch eight recent rows and monthly aggregates for Overview where supported. Load full pages for export and drill-down on demand. Keep tab-memory caching and cancellation.
3. **Validate the chart contract.** `ApiNetWorthHistoryPoint` in `lib/api-client.ts` supplies date, assets, liabilities and net. Liquid assets need a new historical field captured with the same rules as the current KPI. Until available, show today's value only. Never backfill past points from current holdings.
4. **Label the calculation.** Dragging measures ending balance minus starting balance. For a positive starting balance, divide the difference by that balance for percentage change. Show dollars only for a zero or negative base. A deposit can raise the balance with no investment gain. Only offer investment return when the data can account for external flows. Snap to recorded dates and display actual endpoints. Offer date inputs and Shift plus arrows as alternatives to dragging.
5. **Reconcile spending.** The study includes uncategorized outflows. `lib/budget-cash-flow.ts` uses assigned eligible spending with reimbursement and exclusion rules. Preserve the live definition by default. Display unassigned dollars separately. Keep completed-month metrics separate from month-to-date. Name the full ledger export and chart-specific export distinctly.

## 3. Apply the visual system and verify it

- Start with Geist at 14–15 px for controls, 13 px for metadata, 20–22 px section headings and 44–60 px for the main balance. Use tabular figures and align decimal places. Keep Geist Mono for the ledger amounts. Test long names, negatives, million-dollar values and 200% zoom.
- Use an 8 px spacing scale with 4 px adjustments. Align chart edges, section headings, metric labels and amount columns to shared guides. Test the two-column transition using available content width with both sidebar states. Reserve chart height while loading.
- Hover previews a month, tap or click pins it, Escape restores the last selection. Keep actions usable by keyboard and touch. Respect reduced motion. Keep privacy mode consistent across tooltips, details and search.
- Reuse existing dialogs, data hooks and tests. Verify empty, partial, stale, failed, loading, dark and demo states. Compare request traces on cold navigation and after sync. Check 390, 768, 1024, 1440 and ultrawide layouts.

## 4. Delivery order

Start with refresh and data correctness, then shared typography and shell, Overview and Transactions, Budget and Accounts, Investments and Projections, and finally Insights, Settings and entry flows. Each stage needs a feature comparison against the original route and regression tests before replacing it. This first pass is an inventory and proposal. Nested dialogs, edge cases and endpoint coverage still need detailed verification.
