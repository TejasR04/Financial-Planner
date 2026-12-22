# Meridian UI implementation review

The [interactive prototype](meridian-interactive.html) is the visual and interaction baseline. Compare [desktop](meridian-refined.png) and [mobile](meridian-refined-mobile.png) before changing layout. The working React routes own behavior. This review extends the [first pass](meridian-ui-plan.md) and records proposed changes, not shipped features.

**First complete journey** — On Overview, hover a month, pin it, open spending, select a transaction, correct its category and return to the same month. The updated amount, category, review count and ledger must agree. This tests the design, data model and navigation together before converting every page.

## What comes from the prototype

| Reference in the HTML | Keep | Replace when wiring real data |
|---|---|---|
| Sidebar, toolbar, compact and focus modes | Mountain artwork, pale rail, fine dividers, quiet controls, blue active state, wide chart | Fixed date, user, review count, sample sync dialog and local search |
| chart(), changeMetric(), pointer handlers | Direct inspection, drag comparison, keyboard control, range selection, expandable chart | Generated daily series, fixed YTD length, invented debt and liquid history |
| showMonth(), cash(), details() | Hover preview, persistent selection, previous/next within the source list | Index-based rows, hardcoded categories, local-only changes |
| filter(), queue(), update() | Fast review entry, clear filters and visible progress | Review inferred from Uncategorized, four recent rows, locally computed totals |
| go() | Section names and grouping | Accounts, Budget, Investments, Projections and Insights are summary lists. Settings only offers visibility. Build these from their current routes. |

Paths below are relative to the repo. Screen names refer to [app/(app)](../app/(app)) and shared components to [components](../components). Proposed sizes and behaviors are design decisions to validate.

## 1. Shared layout and typography

Inspect [app-shell](../components/app-shell.tsx), sidebar, topbar, page-container, panel, ui/dialog-shell, [layout](../app/layout.tsx) and [global styles](../app/globals.css).

- Keep the existing auth guard, demo boundary, mobile menu, theme, sign-out, keyboard commands, link-account action, sync issues and Meri dock. Preserve sidebar state when opening chart focus mode. Closing restores scroll and keyboard focus.
- Use **one content container** for toolbar and body. The prototype uses a 226 px rail, 193 px at 1100 px and below, a drawer at 930 px and below, and a 1660 px main cap. React currently caps PageContainer at 1360 px. Replace that constraint once. Avoid stacking page, panel and chart padding. Center the capped content in the space remaining after the rail.
- Start with the prototype's fluid gutters (4vw bounded at 26–80 px, 20 px on phones). Use 8 px between related controls, 16 px inside groups, 24 px between sections and 32 px before major transitions. Keep the chart heading, first metric, cash-flow title and left axis on one guide. Align the last range control, final metric and ledger amounts on the right. Reserve symmetrical chart margins for end labels.
- Keep the three metrics equal width. For the lower pair use equal tracks with a 24–40 px gap. Align heading baselines and first content rows. Stack when either panel would fall below 360 px usable width. Test both rail states. Avoid fixed equal heights that leave blank space below a short list.
- **Type trial** — Use the app's existing Inter first, against a Segoe UI reference. Compare Geist Sans only if Inter still looks too dense. Use 14/20 px body, 13/18 metadata, 20/26 semibold sections, 30/36 page titles and a fluid 36–56 px main number. Use tabular Inter for money and Geist Mono for symbols and identifiers. Keep cents on the baseline. Reserve sign and cents space, align amounts right and avoid changing font size on hover.
- Give list rows a minimum 48 px height and touch controls 44 px hit areas. On narrow screens put date and account under merchant, keep amount visible and move secondary columns into details. Let long names wrap in details. Keep full precision available if the summary abbreviates a number.
- Keep the visibility toggle across navigation. Mask values in tooltips, chart readouts, accessible names, search, drawers and chat previews. Close exposed overlays when enabling it. Use a deliberate reveal for exports. Treat this as a display preference.

**Check** at 390, 768, 930/931, 1100/1101, 1440 and 3440 px, both themes and 200% zoom. Compare the same fixtures before and after fonts load. Include a long institution name, negative seven-figure amount, pending badge and expanded Meri. No page-level horizontal scroll or moving amount columns.

## 2. Data and refresh before restyling

Trace [data-provider](../lib/data-provider.tsx), [API types](../lib/api-client.ts), topbar and each route's load effect.

1. Topbar refreshes the provider. History listens to useDataGeneration. Transactions also owns reloadTick and Budget has a local reload. Give each visible query one refresh path. Preserve filter, selected month and scroll. Cancel superseded reads. Verify one fetch per affected query after a successful edit or sync.
2. The provider requests a twelve-month ledger, investment dashboard and other route data together. Investments also requests its dashboard. Share the dashboard request and defer scenario previews until relevant. Measure request counts before splitting the provider. Keep demo data isolated. Do not shorten the ledger to eight rows while KPIs, cash flow or CSV still depend on it.
3. Keep the last successful values visible during refresh with an as-of label. Distinguish unavailable from zero. Show institution errors independently from ticker updates. Retrying a failed section should preserve the user's selection.
4. **New data needed** — historical liquid assets, cash-flow-adjusted investment returns and historical account attribution require validated data coverage. A direct transaction permalink also needs a way to resolve an ID outside the loaded list. The [transaction routes](../backend/app/api/v1/routes/transactions.py) expose list and mutation operations but no single-record GET. Use the loaded full record first. Add an owner-scoped lookup for cold opens if required.

## 3. Overview and the shared chart

Start with [Overview](../app/(app)/page.tsx), charts/net-worth-history-chart, charts/net-worth-chart, kpi-card, charts/allocation-chart and rule-based-insights.

1. Put net worth and History / Projection first. Keep Explore assumptions, the assets/liabilities legend and the snapshot start explanation. Keep average monthly cash flow and savings rate visible under Cash flow with the completed-month period. Keep investment allocation, equity target, drift and rule-based insights below the first pair of panels.
2. Use the existing chart renderer with a shared interaction layer for Overview and Investments. Maintain separate preview, pinned point and selected interval. Hover previews. Leaving restores the pin. Click or tap pins. Drag in either direction, sort dates and snap to real observations. Release keeps the selection. Escape clears it before exiting focus mode. Cancelled gestures restore the prior state.
3. Use calendar ranges including Jan 1 for YTD. Show the actual first and last observations if history is shorter. Use time spacing across missing dates. Never insert synthetic observations. For one point show its date and value. For no points explain when recording starts.
4. Display **balance change** as end minus start, with percentage equal to change divided by positive start. A move from $10,000 to $11,000 is +$1,000 (+10%). A $1,000 deposit alone could explain it. At zero or negative starts show dollars only. For debt display a positive amount owed and describe reductions as debt paid down only if payment data supports that explanation. Otherwise say “owed $200 less.” The live history plot negates liabilities, so normalize once for the readout.
5. The live history point contains date, assets, liabilities and net. Keep Liquid assets as a current breakdown until snapshots support the same inclusion rules. Keep the current KPI distinct from an older chart endpoint. Show the date on both when they differ.
6. Provide arrows to move by observation, Shift+arrows to extend, date fields and two-tap start/end selection on touch. Preserve vertical scrolling. Render one stable readout above the plot and keep the tooltip inside the viewport. Recompute coordinates on resize without changing selected dates. Clear incompatible selections on metric or range change.

**Next addition** — Selecting an interval can show recorded income and spending for those dates with a link to the filtered ledger. Label incomplete coverage. Do not present cash flow as a full explanation of net worth movement.

## 4. Cash flow and recent activity

Inspect [cash-flow-panel](../components/cash-flow-panel.tsx), charts/cashflow-chart, cash-flow-details, [budget cash flow](../lib/budget-cash-flow.ts) and transactions-table.

- Preserve Actuals / Outlook, 6/12 months, period totals, average, partial-history flags, CSV and the accessible month/direction controls. Keep period totals fixed. Update a separate month readout on hover or focus. Month label pins the month. The colored bar already opens that direction's transactions, so keep that action and pin the month at the same time. Provide Income and Spending buttons for small or zero bars. Forecasts show assumptions only.
- Keep assigned spending net of refunds and reimbursements, eligible transfers, pending activity and exclusions consistent with the live calculations. Show unassigned outflows separately. Mark the current month MTD. Compare it with the same elapsed days when available. Keep incomplete months out of the completed-month average.
- Make the live eight-row recent list actionable. Show four initially on compact layouts with Show more and View all. Use stable IDs even for identical merchant, date and amount. Preserve pending and account context. Reuse the editor in section 5.
- Add a comparison gesture later. Select two month labels to show the change in income, spending and net, then rank categories contributing to the difference. Only enable ranking when both periods can be reconciled to the displayed totals.

**Check** a refund, pending item, excluded expense, categorized transfer, unassigned purchase and an empty month. The detail list must reconcile to its selected value. Label CSV scope explicitly because the existing export filters ledger rows by date.

## 5. Transactions and the shared detail drawer

Inspect [Transactions](../app/(app)/transactions/page.tsx), transaction-entry-dialog, transaction-edit-dialog, command-palette and ui/dialog-shell.

1. Keep month navigation, date presets, open-ended dates, account, category, direction, type, disconnected accounts, cash-flow-only filter and merchant/amount search. Retain debouncing, cancelled requests, server totals and 50-row pagination. Show active filters as removable chips. Keep the filtered total distinct from selected-row totals.
2. Extend the existing URL parsing for budget_category_id, since, until, direction, cash_flow_only and type. Preserve account, query, page, archived toggle and scroll on return. Keep sensitive search text in session state if it should stay out of URL history.
3. Open a side drawer on desktop and full-height sheet on phones. Accept transaction ID, ordered source IDs, source query and return focus target. Adapt recent activity to supply a complete ApiTransaction before editing. Do not assume a missing account means manual. Keep linked date, merchant and amount locked. Keep classification, eligible category, exclusion, pending status and delete confirmation.
4. Checkbox, category picker and menu clicks must bypass row opening. Support Enter and previous/next buttons. Arrow shortcuts should ignore text inputs and selects. When moving past row 50 fetch the next filtered page. Keep a dirty draft on errors. If a saved row leaves the filter, focus its next surviving neighbor or the empty state.
5. Preserve page-only selection, bulk categorization, approval and optional merchant rules. Separate “this transaction” from future rule creation. Report partial success and retry failed IDs only. Keep manual entry and CSV/TSV preview, editable preview validation and import summary. Changing file, account or preview data must invalidate stale approval.

**Check** a duplicated merchant with identical amounts, edit from search, partial bulk failure, category success followed by rule failure, closing with unsaved edits and deleting the last row on a page.

## 6. Budget

Inspect [Budget](../app/(app)/budget/page.tsx), charts/spending-pace-chart and [budget routes](../backend/app/api/v1/routes/budgets.py).

- Keep month switching, spending reconciliation, pending amounts, assigned reimbursements, excluded expenses, outgoing transfers, category creation/deletion, limits, existing order, over-budget sorting and Needs / Wants / Other grouping. The category name already links to the ledger. Keep that link and let the spent amount open a scoped preview.
- Pin a day on the pace chart to compare cumulative spending with the completed-month average through that day. Offer “Through day 12” and “Day 12 only” with exact dates. Stop the comparison where data ends. Preserve the no-history explanation.
- Replace the current save-on-blur limit input with a draft. Drag a limit marker or type a precise value. Show remaining dollars and the revised plan total immediately. Enter or Save commits once, Escape cancels. Keep the original order during editing. The update targets a category ID without a month, so explain its scope before saving.
- Keep the **all-date** review queue separate from this month's unassigned spending. Preserve approval, classification, category assignment and rule creation. Derive the sidebar count from the same queue. Offer “Save and next” with a clear completion state.

**Check** switching months during loading, a February comparison, zero limit, a refund larger than spending, an older item awaiting review and a failed limit save.

## 7. Accounts and debt

Inspect [Accounts](../app/(app)/accounts/page.tsx), account-card, plaid-link-button, manual-account-dialog, financial-details-dialog and debt-plan-dialog.

- Keep institution and link=1 deep links, Show all, Plaid link/reconnect/update, individual and global sync, manual add/edit, mask, APY, archive and unlink. Retain the asset/liability sections and all-positions table. Expand institutions inline to show balances, timestamps, failures and retry. Keep destructive actions separated and confirmed.
- Open account details from the balance. Show a filtered ledger link and the reason cash is included in liquid assets. Retain principal, APR, term, minimum and origination date. Preserve scheduled monthly/one-time reductions, merchant lookup and removal of rules where eligible.
- Preserve holding symbol, quantity, basis, market value, asset class, ticker pricing, reported cash and liquid toggle. Keep manual contribution rules, amount, payment day and removal. Keep account-specific permissions in the shared forms.
- Keep avalanche and snowball plus extra payment and Calculate. Add side-by-side results for the same inputs. Let users drag extra payment with a numeric alternative. Mark the previous result stale until recalculated. Only show interest and payoff differences returned or supported by the model.

**Check** a disconnected institution, account changes during a details request, two accounts holding the same symbol and a missing APR. No previous account's draft may appear under the new title.

## 8. Investments

Inspect [Investments](../app/(app)/investments/page.tsx) and charts/allocation-chart.

- Preserve total, account and position histories, Back to total, latest quote and date, retry, quantity, cost basis, value, unrealized gain/loss, allocation and investment account balances. Keep account ID plus symbol as the selection key.
- Reuse the Overview brush for value history. Preserve 1M, 6M, YTD and All time. The 1D branch takes the last two observations. Show “Last two records” and their dates if they span a longer gap. Distinguish stale quote time from balance time.
- Hover a slice to highlight matching holdings. Click to filter the table and show a removable chip. Keep portfolio weights relative to the full portfolio unless a new denominator is explicitly labeled. Selecting a holding should update the chart without losing the table's scroll position.
- **Return mode is a separate feature.** Verify dated valuations and external flows at the selected scope first. Account transfers can affect an account differently from the combined portfolio. Keep value change, cost-basis gain and investment return separate. Test a deposit-only period, internal transfer and missing valuation before exposing returns.

## 9. Projections

Inspect [Projections](../app/(app)/projections/page.tsx), new-scenario-dialog, projection-assumptions, scenario-compare, charts/scenario-chart and sensitivity-analysis.

- Preserve create, edit, duplicate then edit, confirm delete, scenario selection, recommended state, today/future dollars, income target, modeled spending, withdrawal capacity, retirement age, contributions, expected real return, Monte Carlo success, sensitivity and Save as scenario.
- Pin one scenario as the comparison reference. Hover an age for a synchronized vertical guide across visible series. Pin the age to compare amounts and differences in a stable table. Show unavailable outside a series' coverage. Apply the dollar toggle consistently across chart, cards, table and tooltip.
- Drag a retirement-age marker or use the existing sliders plus exact inputs. Show changed assumptions immediately. Keep the prior run labeled with its inputs until a new result arrives. Run expensive simulations on demand and ignore out-of-order responses. Keep Save separate. Never interpolate a success probability from the line chart.
- Offer “What changed?” after a run with old/new assumptions and results. Show spending target and modeled spending together so two success percentages can be interpreted against their respective assumptions.

**Check** missing birth date, duplicate before refresh completes, deletion of the pinned reference, different retirement ages, rapid changes and toggling units twice.

## 10. Insights, Meri and search

Inspect [Insights](../app/(app)/insights/page.tsx), recommendation-card, rule-based-insights, gemini-assistant, meri-chat-context, meri-chat-dock and command-palette.

- Preserve health, rule checks, generated insights, mark applied/dismissed and independent rerun errors. The rerun already settles three operations separately. Show which one failed and retain the other results. Let “Show the numbers” open the supporting period or holding when the source is known. Hide the action if no supporting link exists.
- Retain conversation history, new/open/clear/delete, progress and errors, demo restrictions, pop-out, return to Insights, moving, resizing and keyboard controls. Keep the dock clear of drawer actions. Restore its position within the viewport after resize.
- Extend Ctrl/Cmd+K with grouped merchant matches using server search. Keep navigation, link account, theme and full CSV export. Distinguish full export from the Overview date-window export. Open matching transactions through the same drawer.

## 11. Settings and account entry

Inspect [Settings](../app/(app)/settings/page.tsx), settings-forms, integrations-settings, notifications-settings, [auth routes](../app/(auth)) and [onboarding](../app/onboarding/page.tsx).

- Keep Profile, Planning, Institutions, Archived, Integrations and Notifications individually reachable. Use section links on desktop and a selector on mobile. Preserve unsaved changes on failure. Keep birth date, retirement age, equity allocation, withdrawal rate, Social Security preference, savings target, cash reserve and income source add/remove.
- Keep restoration restrictions, disconnected imported data summary and permanent deletion with the DELETE phrase. Show affected counts before confirmation. Reconcile those counts after restore.
- Preserve Hermes token creation, one-time display, hide/copy, MCP endpoint, configuration referencing MERIDIAN_AGENT_TOKEN, listing and confirmed revocation. Keep credentials out of search, URLs, screenshots and configuration examples. Notifications are currently disabled and marked coming soon.
- Keep login, demo access, closed registration, password recovery, token reset and onboarding load/retry/save. Reuse typography and field spacing. Test redirects, password managers, error focus and refresh during onboarding.

## Implementation order and sign-off

| Stage | Deliverable | Evidence required before moving on |
|---|---|---|
| 1 | Freeze the reference, capture deterministic live fixtures and align the shell | Side-by-side screenshots at phone, laptop and ultrawide widths. Theme, menu, sync and command palette still work. |
| 2 | Shared transaction drawer, refresh and cash-flow selection | Complete the first journey above with keyboard and touch. Test failure and retry. Check request counts. |
| 3 | Overview history and investment chart interaction | Unit tests for reversed selection, sparse dates, zero/negative starts and debt signs. Verify focus mode, cancellation and resize. |
| 4 | Budget, accounts and holdings | Reconcile totals before/after review. Exercise manual and linked workflows, imports and archive recovery. |
| 5 | Scenario comparison, Insights, Meri, Settings and entry | Check unit consistency, stale simulations, partial analysis failures, chat continuity, demo and authentication. |
| 6 | Data-dependent additions | Enable only after the historical fields, cash-flow coverage and source links have tests. |

Extend the existing component tests for overview tabs, history, cash-flow details, transactions, budget, spending pace, investments, assumptions, recommendations, integrations and dialogs. Add browser coverage for the cross-page journey and chart gestures alongside [the existing end-to-end tests](../e2e). Run with sample data. These are acceptance criteria for implementation, not a report of passing tests.
