"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { financialToday, localDateKey } from "./local-date";
import { warmLedgerPages } from "./ledger-navigation";
import { api, ApiError, clearApiCache, type ApiAccount, type ApiInvestmentDashboard, type ApiScenarioPreview, type ApiTransaction } from "@/lib/api-client";
import {
  ageFromBirthDate,
  buildCashflowSeries,
  formatShortDate,
  formatTimestamp,
  twelveMonthWindow,
} from "@/lib/dashboard-data-helpers";
import { RESPONSE_CACHE_TTL_MS } from "@/lib/response-cache";
import { retirementPortfolioBalance } from "@/lib/retirement-portfolio";
import {
  formatCurrency,
  type Account,
  type AllocationSlice,
  type CashflowPoint,
  type FinancialHealth,
  type Insight,
  type Institution,
  type Kpi,
  type NetWorthPoint,
  type Recommendation,
  type Scenario,
  type Transaction,
} from "@/lib/data";

const ACCOUNT_TYPE_LABEL: Record<ApiAccount["type"], Account["type"]> = {
  investment: "Investment",
  depository: "Depository",
  retirement: "Retirement",
  credit: "Credit",
  loan: "Loan",
  property: "Property",
};

const ASSET_CLASS_LABEL: Record<string, string> = {
  equity: "Equities",
  fixed_income: "Fixed Income",
  real_estate: "Real Estate",
  cash: "Cash",
  alternatives: "Alternatives",
  unclassified: "Unclassified funds",
};

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

// ---------------------------------------------------------------------------
// Shape held in context — already mapped onto the display types in lib/data.
// ---------------------------------------------------------------------------

type AllocationMeta = {
  targetEquityPercent: number;
  driftPercent: number;
  isWithinTolerance: boolean;
};

type ProfileSummary = {
  currentAge: number | null;
  currentRetirementBalance: number;
  netWorthToday: number;
  targetRetirementAge: number;
  expectedReturn: string; // decimal string, e.g. "0.065" — as the API expects
  inflationRate: string;
  defaultWithdrawalRate: number;
  monthlySurplusEstimate: number;
};

type UserAccountDetails = {
  fullName: string;
  email: string;
  baseCurrency: string;
  dateOfBirth: string | null;
  targetRetirementAge: number;
  targetEquityAllocation: number; // 0-1 fraction, as the API expects
  defaultWithdrawalRate: number; // 0-1 fraction
  includeSocialSecurity: boolean;
  targetSavingsRate: number | null;
  cashReserveTarget: number | null;
};

type InvestmentState = {
  dashboard: ApiInvestmentDashboard | null;
  error: string | null;
  loading: boolean;
  retry: () => void;
};
const InvestmentContext = createContext<InvestmentState | null>(null);

export type LedgerWindow = {
  since: string;
  historyStart: string | null;
  rows: ApiTransaction[];
  activeCategoryIds: ReadonlySet<string>;
};

type DataState = {
  ledgerWindow: LedgerWindow | null;
  kpis: Kpi[];
  projectionNote: string;
  netWorthSeries: NetWorthPoint[];
  allocation: AllocationSlice[];
  allocationMeta: AllocationMeta | null;
  cashflowSeries: CashflowPoint[];
  accounts: Account[];
  institutions: Institution[];
  transactions: Transaction[];
  recommendations: Recommendation[];
  scenarios: Scenario[];
  insights: Insight[];
  financialHealth: FinancialHealth | null;
  profile: ProfileSummary | null;
  userAccount: UserAccountDetails | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
};

type DashboardData = Pick<DataState, "kpis" | "projectionNote" | "netWorthSeries" | "allocation" | "allocationMeta" | "cashflowSeries" | "ledgerWindow">;
type AccountsData = Pick<DataState, "accounts" | "institutions">;
type InsightsData = Pick<DataState, "recommendations" | "insights" | "financialHealth">;
type ProfileData = Pick<DataState, "profile" | "userAccount">;
type DataMeta = Pick<DataState, "error" | "refresh"> & { generation: number };

const DashboardContext = createContext<DashboardData | null>(null);
const AccountsContext = createContext<AccountsData | null>(null);
const TransactionsContext = createContext<Transaction[] | null>(null);
const ScenariosContext = createContext<Scenario[] | null>(null);
const InsightsContext = createContext<InsightsData | null>(null);
const ProfileContext = createContext<ProfileData | null>(null);
type OverviewPanel = "activity" | "allocation" | "insights";
type PanelStatus = Partial<Record<OverviewPanel, "ready" | "failed">>;
const OverviewStatus = createContext<PanelStatus>({});
const RouteReadyContext = createContext(true);
const DataMetaContext = createContext<DataMeta | null>(null);

const emptyState: Omit<DataState, "loading" | "error" | "refresh"> = {
  kpis: [],
  projectionNote: "",
  netWorthSeries: [],
  allocation: [],
  allocationMeta: null,
  cashflowSeries: [],
  ledgerWindow: null,
  accounts: [],
  institutions: [],
  transactions: [],
  recommendations: [],
  scenarios: [],
  insights: [],
  financialHealth: null,
  profile: null,
  userAccount: null,
};

function cashFlowKpis(activitySummary: Awaited<ReturnType<typeof api.activity.summary>> | null): Kpi[] {
  const averageMonthlyIncome = activitySummary?.average_monthly_income == null ? null : parseFloat(activitySummary.average_monthly_income);
  const averageMonthlySurplus = activitySummary?.average_monthly_surplus == null ? null : parseFloat(activitySummary.average_monthly_surplus);

  const savingsRate = averageMonthlyIncome != null && averageMonthlyIncome > 0 && averageMonthlySurplus != null ? (averageMonthlySurplus / averageMonthlyIncome) * 100 : null;
  const rangeLabel = activitySummary?.label ?? "No completed months available";
  return [
    {
      id: "monthly-cash-flow",
      label: "Average monthly cash flow",
      value: averageMonthlySurplus == null ? "—" : formatCurrency(averageMonthlySurplus, { sign: true }),
      raw: averageMonthlySurplus ?? 0,
      hint: `Income less expenses · ${rangeLabel}`,
    },
    {
      id: "savings-rate",
      label: "Savings Rate",
      value: savingsRate == null ? "—" : `${savingsRate.toFixed(1)}%`,
      raw: savingsRate ?? 0,
      hint: `Income retained after expenses · ${rangeLabel}`,
    },
  ];
}

export function DataProvider({ children }: { children: React.ReactNode }) {
  const { status: authStatus, isDemo } = useAuth();
  const status = isDemo ? "authenticated" : authStatus;
  const pathname = usePathname();
  // These pages share account, institution and profile data. Their ledgers
  // and detail lists are queried by the individual routes.
  const scope = ["/", "/investments", "/insights", "/projections"].includes(pathname) ? pathname : "accounts";
  const [panels, setPanels] = useState<PanelStatus>({});
  useLayoutEffect(() => { setPanels({}); }, [scope, isDemo, status]);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [state, setState] = useState(emptyState);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [investment, setInvestment] = useState<Pick<InvestmentState, "dashboard" | "error">>({ dashboard: null, error: null });
  const [refreshTick, setRefreshTick] = useState(0);
  const modeRef = useRef(isDemo);

  useLayoutEffect(() => {
    if (modeRef.current === isDemo) return;
    modeRef.current = isDemo;
    setState(emptyState);
    setLoadedScope(null);
    setInvestment({ dashboard: null, error: null });
    setLoading(true);
    setError(null);
  }, [isDemo]);

  useEffect(() => {
    if (status !== "authenticated" || scope !== "/" || loadedScope !== scope || loading || error || isDemo) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;
    const timer = window.setTimeout(() => {
      if (!document.hidden) void warmLedgerPages();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [status, scope, loadedScope, loading, error, isDemo]);

  const financialDay = useRef(localDateKey());
  const lastRefreshAt = useRef(Date.now());
  const refresh = useCallback(() => {
    financialDay.current = localDateKey();
    clearApiCache();
    lastRefreshAt.current = Date.now();
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    if (status !== "authenticated") return;
    const checkDay = () => {
      if (financialDay.current !== localDateKey()) refresh();
    };
    const refreshIfStale = () => {
      checkDay();
      if (status === "authenticated" && Date.now() - lastRefreshAt.current >= RESPONSE_CACHE_TTL_MS) refresh();
    };
    refreshIfStale();
    window.addEventListener("focus", refreshIfStale);
    const timer = window.setInterval(checkDay, 30_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshIfStale);
    };
  }, [pathname, refresh, status]);

  useEffect(() => {
    if (status !== "authenticated") return;
    let cancelled = false;
    const controller = new AbortController();

    async function loadAll() {
      setLoading(true);
      setError(null);
      try {
        const overview = scope === "/";
        const planning = scope === "/projections";
        const insightsPage = scope === "/insights";
        const investments = overview || scope === "/investments";
        const today = financialToday();
        const window = twelveMonthWindow(today);
        const warnings: string[] = [];
        const failed = new Set<string>();
        const optional = async <T,>(label: string, request: Promise<T>, fallback: T, report = true): Promise<T> => {
          try {
            return await request;
          } catch {
            failed.add(label);
            if (report) warnings.push(label);
            return fallback;
          }
        };
        // Each panel publishes only its own complete result. A slow insight or
        // account refresh must not hold the activity chart behind a route gate.
        const publish = (panel: OverviewPanel, fields?: Partial<typeof emptyState>) => {
          if (cancelled) return;
          if (fields) setState(previous => ({ ...previous, ...fields }));
          setPanels(previous => ({ ...previous, [panel]: fields ? "ready" : "failed" }));
        };
        const mapInsights = (insightRows: Awaited<ReturnType<typeof api.insights.list>>): Insight[] => insightRows.map((ins) => ({
          id: ins.id,
          kind: ins.kind,
          text: ins.text,
          meta: ins.meta,
          generatedAt: ins.generated_at,
        }));

        const loadActivity = async () => {
          if (!isDemo) {
            try {
              return await api.activity.overview(controller.signal);
            } catch (err) {
              // During a rolling deployment the previous API may still be serving.
              if (!(err instanceof ApiError && err.status === 404)) throw err;
            }
          }
          const [transactions, categories, summary] = await Promise.all([
            api.transactions.listAll({ since: window.startDate, until: localDateKey(today) }, controller.signal),
            api.budgets.categories(controller.signal),
            api.activity.summary(),
          ]);
          return { transactions, summary, active_category_ids: categories.filter(c => c.active).map(c => c.id) };
        };
        const activity = overview ? loadActivity().then(data => {
          if (cancelled) return null;
          const transactionRows = data.transactions;
          const transactions: Transaction[] = transactionRows.map((t) => ({
            id: t.id,
            record: t,
            postedAt: t.posted_at,
            date: formatShortDate(t.posted_at),
            merchant: t.merchant,
            category: t.budget_category_name ?? (t.type === "credit_card_payment" ? "Credit card payment" : t.type === "income" ? "Income" : t.type === "transfer" ? "Transfer" : "Uncategorized"),
            account: t.account_name ?? "Account",
            amount: parseFloat(t.amount),
            type: t.type,
            status: t.status,
          }));
          const activeCategoryIds = new Set(data.active_category_ids);
          const cashflowSeries = buildCashflowSeries(
            transactionRows,
            window.start,
            window.end,
            today,
            data.summary.history_start,
            activeCategoryIds,
          );
          publish("activity", {
            transactions, cashflowSeries, kpis: cashFlowKpis(data.summary),
            ledgerWindow: { since: window.startDate, rows: transactionRows, activeCategoryIds,
              historyStart: data.summary.history_start },
          });
          return data.summary;
        }).catch(() => { publish("activity"); return null; }) : null;
        if (overview) {
          void api.accounts.allocation().then(allocationAnalysis => {
            // --- allocation --------------------------------------------------
            const allocation: AllocationSlice[] = (allocationAnalysis?.breakdown ?? []).map(
              (b, i) => ({
                name: ASSET_CLASS_LABEL[b.asset_class] ?? b.asset_class,
                value: Math.round(parseFloat(b.weight) * 1000) / 10,
                amount: parseFloat(b.market_value),
                color: CHART_COLORS[i % CHART_COLORS.length],
              }),
            );
            const allocationMeta: AllocationMeta | null = allocationAnalysis?.drift != null && allocationAnalysis.is_within_tolerance != null
              ? {
                  targetEquityPercent: Math.round(parseFloat(allocationAnalysis.target_equity_allocation) * 1000) / 10,
                  driftPercent: Math.round(parseFloat(allocationAnalysis.drift) * 1000) / 10,
                  isWithinTolerance: allocationAnalysis.is_within_tolerance,
                }
              : null;

            publish("allocation", { allocation, allocationMeta });
          }).catch(() => publish("allocation"));
          void api.insights.list().then(rows => publish("insights", { insights: mapInsights(rows) }))
            .catch(() => publish("insights"));
        }
        const [
          user, planningProfile, accountList, institutionRows, scenarioRows, recommendationRows,
          health, investmentDashboard, activitySummary, insightRows,
        ] = await Promise.all([
          api.users.me(),
          api.users.planningProfile(),
          api.accounts.list(),
          optional("institutions", api.accounts.institutions(), []),
          planning ? optional("scenarios", api.scenarios.list(), []) : [],
          insightsPage ? optional("recommendations", api.recommendations.list("new"), []) : [],
          insightsPage ? optional("financial health", api.financialHealth.get(), null) : null,
          investments ? optional("investment details", api.investments.dashboard(), null, false) : null,
          planning ? optional("activity summary", api.activity.summary(), null, false) : activity,
          insightsPage ? optional("insights", api.insights.list(), []) : [],
        ]);

        const currentAge = ageFromBirthDate(user.date_of_birth, today);
        const currentYear = financialToday().getFullYear();

        // --- accounts -------------------------------------------------
        const accounts: Account[] = accountList.data.map((a) => ({
          id: a.id,
          name: a.name,
          institution: a.institution ?? undefined,
          institutionId: a.institution_id ?? undefined,
          institutionStatus: a.institution_status ?? undefined,
          type: ACCOUNT_TYPE_LABEL[a.type],
          mask: a.mask ?? "—",
          balance: parseFloat(a.balance),
          reportedCashBalance: a.reported_cash_balance == null ? null : parseFloat(a.reported_cash_balance),
          reportedCashIsLiquid: a.reported_cash_is_liquid,
          apy: a.apy != null ? parseFloat(a.apy) : undefined,
          status: a.institution_status === "error" || a.institution_status === "action_required" ? "attention" : a.status,
          updated: formatTimestamp(a.institution_last_synced_at ?? a.updated_at),
        }));
        const institutions: Institution[] = institutionRows.map((institution) => ({
          id: institution.id,
          name: institution.name,
          provider: institution.provider,
          status: institution.status,
          lastSyncedAt: institution.last_synced_at,
          accountCount: institution.account_count,
        }));
        // Do not treat months before the first imported transaction as real
        // zero-income months. Plaid history can be shorter than the chart's
        // requested 12-month window.
        // The current month is incomplete and would depress both KPIs early
        // in the month. Keep it on the chart, but calculate the headline
        // cash-flow and savings-rate figures from completed months only.
        const averageMonthlySurplus = activitySummary?.average_monthly_surplus == null ? null : parseFloat(activitySummary.average_monthly_surplus);

        // --- kpis (all values are based on the selected trailing window)
        const netWorthToday = parseFloat(accountList.net_worth);
        const taxableInvestmentIds = new Set(
          accountList.data
            .filter((account) => account.type === "investment" && account.reported_cash_balance == null)
            .map((account) => account.id),
        );
        const cashHoldings = (investmentDashboard?.holdings ?? [])
          .filter((holding) => holding.asset_class === "cash" && taxableInvestmentIds.has(holding.account_id))
          .reduce((sum, holding) => sum + parseFloat(holding.market_value), 0);
        const reportedLiquidCash = accountList.data
          .filter((account) => (account.type === "investment" || account.type === "retirement") && account.reported_cash_is_liquid && account.reported_cash_balance != null)
          .reduce((sum, account) => sum + Math.max(0, Number(account.reported_cash_balance)), 0);
        const liquidAssets = accountList.data
          .filter((a) => a.type === "depository" && parseFloat(a.balance) > 0)
          .reduce((s, a) => s + parseFloat(a.balance), 0) + cashHoldings + reportedLiquidCash;
        const kpis: Kpi[] = [
          {
            id: "net-worth",
            label: "Net Worth",
            value: formatCurrency(netWorthToday),
            raw: netWorthToday,
            hint: "Assets minus liabilities across all linked accounts",
          },
          {
            id: "liquid",
            label: "Liquid Assets",
            value: formatCurrency(liquidAssets),
            raw: liquidAssets,
            hint: "Positive depository balances plus cash holdings in taxable brokerage accounts",
          },
          ...cashFlowKpis(activitySummary),
        ];

        // --- net worth series: today (real) + forward projection -------
        const netWorthSeries: NetWorthPoint[] = [
          {
            month: "Today",
            assets: parseFloat(accountList.total_assets),
            liabilities: parseFloat(accountList.total_liabilities),
            net: netWorthToday,
          },
        ];
        // The current value is enough to paint the app. Fill in the forward
        // chart after the initial screen is visible.
        if (overview && currentAge != null) void api.simulations.netWorth({
          current_age: currentAge,
          retirement_age: planningProfile.target_retirement_age,
          years: Math.max(1, planningProfile.target_retirement_age - currentAge),
          expected_return: planningProfile.expected_return,
          inflation_rate: planningProfile.inflation_rate,
          annual_net_contribution: String(Math.max(0, averageMonthlySurplus ?? 0) * 12),
        }).then((projection) => {
          if (cancelled) return;
          setState((current) => ({
            ...current,
            netWorthSeries: [
              ...netWorthSeries,
              ...projection.series.filter((p) => p.year_index > 0).map((p) => ({
                month: String(currentYear + p.year_index),
                assets: parseFloat(p.assets),
                liabilities: parseFloat(p.liabilities),
                net: parseFloat(p.net),
                projected: true,
              })),
            ],
          }));
        }).catch(() => {
          if (!cancelled) setState(current => ({ ...current, projectionNote: "Projection unavailable." }));
        });

        // --- recommendations ----------------------------------------------
        const recommendations: Recommendation[] = recommendationRows.map((r) => ({
          id: r.id,
          title: r.title,
          body: r.body,
          impact: `${formatCurrency(parseFloat(r.impact_value), { sign: true })} / yr`,
          impactValue: parseFloat(r.impact_value),
          effort: (r.effort.charAt(0).toUpperCase() + r.effort.slice(1)) as Recommendation["effort"],
          category: r.category,
          confidence: r.confidence,
        }));

        // --- scenarios ----------------------------------------------------
        // Expensive projections are loaded separately, and only while the
        // projections route is active. This base load remains fast for every
        // other screen and never presents missing projections as zeroes.
        const retirementBalance = retirementPortfolioBalance(accountList.data);

        const scenarios: Scenario[] = scenarioRows.map((s, i) => ({
          id: s.id,
          name: s.name,
          description: s.description ?? "",
          netWorthAt65: null,
          monthlyIncomeAtLifeExpectancy: null,
          withdrawalRateCapacity: null,
          retirementAge: s.retirement_age,
          monthlyContribution: parseFloat(s.monthly_contribution),
          expectedReturn: parseFloat(s.expected_return),
          inflationRate: parseFloat(s.inflation_rate),
          desiredMonthlyIncomeToday: s.desired_monthly_income_today
            ? parseFloat(s.desired_monthly_income_today)
            : null,
          withdrawalRate: parseFloat(s.withdrawal_rate),
          retirementYear: currentAge == null ? "Age needed" : String(currentYear + s.retirement_age - currentAge),
          successRate: null,
          projectionStatus: currentAge == null ? "unavailable" : "loading",
          color: CHART_COLORS[i % CHART_COLORS.length],
          series: [],
          withdrawals: [],
          years: [],
        }));

        // --- insights + financial health -----------------------------------
        const financialHealth: FinancialHealth | null = health
          ? {
              overall: health.overall,
              liquidity: health.liquidity,
              diversification: health.diversification,
              debtRatio: health.debt_ratio,
              savingsDiscipline: health.savings_discipline,
            }
          : null;

        const profile: ProfileSummary = {
          currentAge,
          currentRetirementBalance: retirementBalance,
          netWorthToday,
          targetRetirementAge: planningProfile.target_retirement_age,
          expectedReturn: planningProfile.expected_return,
          inflationRate: planningProfile.inflation_rate,
          defaultWithdrawalRate: parseFloat(planningProfile.default_withdrawal_rate),
          monthlySurplusEstimate: Math.max(0, Math.round(averageMonthlySurplus ?? 0)),
        };

        const userAccount: UserAccountDetails = {
          fullName: user.full_name,
          email: user.email,
          baseCurrency: user.base_currency,
          dateOfBirth: user.date_of_birth,
          targetRetirementAge: planningProfile.target_retirement_age,
          targetEquityAllocation: parseFloat(planningProfile.target_equity_allocation),
          defaultWithdrawalRate: parseFloat(planningProfile.default_withdrawal_rate),
          includeSocialSecurity: planningProfile.include_social_security,
          targetSavingsRate: planningProfile.target_savings_rate == null ? null : parseFloat(planningProfile.target_savings_rate),
          cashReserveTarget: planningProfile.cash_reserve_target == null ? null : parseFloat(planningProfile.cash_reserve_target),
        };

        if (!cancelled) {
          setLoadedScope(scope);
          if (investments) setInvestment(previous => ({
            dashboard: investmentDashboard ?? previous.dashboard,
            error: investmentDashboard ? null : "Investment details could not be refreshed.",
          }));
          setError(warnings.length ? `Some dashboard data could not be loaded: ${warnings.join(", ")}.` : null);
          setState(previous => ({
            kpis,
            netWorthSeries,
            projectionNote: currentAge == null ? "Add your birth date in Settings to project net worth."
              : averageMonthlySurplus == null ? "No completed history. The projection assumes no new contributions."
              : averageMonthlySurplus < 0 ? "The projection assumes no new contributions and omits withdrawals to cover your current deficit."
              : "The projection invests the average monthly budget surplus. Debt decreases by an estimated 3% per year.",
            allocation: overview ? previous.allocation : [],
            allocationMeta: overview ? previous.allocationMeta : null,
            cashflowSeries: overview ? previous.cashflowSeries : [],
            ledgerWindow: overview ? previous.ledgerWindow : null,
            accounts,
            institutions,
            transactions: overview ? previous.transactions : [],
            recommendations: failed.has("recommendations") ? previous.recommendations : recommendations,
            scenarios,
            insights: overview || failed.has("insights") ? previous.insights : mapInsights(insightRows),
            financialHealth: failed.has("financial health") ? previous.financialHealth : financialHealth,
            profile,
            userAccount,
          }));
        }
      } catch (err) {
        if (!cancelled) {
          setInvestment(previous => ({ ...previous, error: "Could not refresh your account data." }));
          setError(err instanceof Error ? err.message : "Failed to load your essential account data.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadAll();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [status, isDemo, refreshTick, scope]);

  useEffect(() => {
    if (
      status !== "authenticated" ||
      pathname !== "/projections" ||
      !state.profile ||
      state.profile.currentAge == null ||
      state.scenarios.length === 0 ||
      !state.scenarios.some((scenario) => scenario.projectionStatus === "loading")
    ) {
      return;
    }

    let cancelled = false;
    const scenarios = state.scenarios;
    const { currentAge, currentRetirementBalance } = state.profile;
    const currentYear = financialToday().getFullYear();

    void Promise.all(
      scenarios.map(async (scenario) => {
        try {
          const preview = await api.scenarios.preview(scenario.id, {
            current_age: currentAge,
            current_retirement_balance: String(currentRetirementBalance),
            include_monte_carlo: true,
            monte_carlo_trials: 1000,
          });
          return { scenarioId: scenario.id, preview };
        } catch {
          return { scenarioId: scenario.id, preview: null };
        }
      }),
    ).then((results) => {
      if (cancelled) return;
      const previews = new Map(results.map((result) => [result.scenarioId, result.preview]));
      setState((current) => ({
        ...current,
        scenarios: current.scenarios.map((scenario) => {
          const preview: ApiScenarioPreview | null = previews.get(scenario.id) ?? null;
          if (!preview) {
            return {
              ...scenario,
              netWorthAt65: null,
              monthlyIncomeAtLifeExpectancy: null,
              withdrawalRateCapacity: null,
              successRate: null,
              projectionStatus: "unavailable",
              modelMetadata: undefined,
              series: [],
              withdrawals: [],
              years: [],
            };
          }
          return {
            ...scenario,
            // The summary card shows the invested portfolio available for
            // retirement; the chart below separately shows total net worth.
            netWorthAt65: parseFloat(
              preview.retirement_balance_at_target_age
                ?? preview.retirement_trajectory.find((point) => point.age === scenario.retirementAge)?.balance
                ?? preview.net_worth_at_target_age,
            ),
            monthlyIncomeAtLifeExpectancy: scenario.desiredMonthlyIncomeToday
              ?? (preview.monthly_sustainable_withdrawal ? parseFloat(preview.monthly_sustainable_withdrawal) : null),
            withdrawalRateCapacity: preview.monthly_sustainable_withdrawal
              ? parseFloat(preview.monthly_sustainable_withdrawal)
              : null,
            successRate: preview.success_rate != null
              ? Math.round(parseFloat(preview.success_rate) * 1000) / 10
              : null,
            projectionStatus: "available",
            modelMetadata: preview.model_metadata
              ? {
                  modelVersion: preview.model_metadata.model_version,
                  successMetric: preview.model_metadata.success_metric,
                  trials: preview.model_metadata.trials,
                  seed: preview.model_metadata.seed,
                  percentileMethod: preview.model_metadata.percentile_method,
                  exclusions: preview.model_metadata.exclusions,
                }
              : undefined,
            // The scenario chart is a total net-worth projection, so use its
            // matching net-worth trajectory (including current year zero).
            series: preview.trajectory.map((point) => parseFloat(String(point.net)) / 1_000_000),
            withdrawals: preview.retirement_trajectory.map((point) => parseFloat(point.withdrawal)),
            years: preview.trajectory.map((point) => String(currentYear + Number(point.year))),
          };
        }),
      }));
    });

    return () => {
      cancelled = true;
    };
  }, [pathname, state.profile, state.scenarios, status]);

  const dashboardValue = useMemo<DashboardData>(() => ({
    kpis: state.kpis,
    projectionNote: state.projectionNote,
    netWorthSeries: state.netWorthSeries,
    allocation: state.allocation,
    allocationMeta: state.allocationMeta,
    cashflowSeries: state.cashflowSeries,
    ledgerWindow: state.ledgerWindow,
  }), [state.kpis, state.projectionNote, state.netWorthSeries, state.allocation, state.allocationMeta, state.cashflowSeries, state.ledgerWindow]);
  const accountsValue = useMemo<AccountsData>(() => ({
    accounts: state.accounts,
    institutions: state.institutions,
  }), [state.accounts, state.institutions]);
  const insightsValue = useMemo<InsightsData>(() => ({
    recommendations: state.recommendations,
    insights: state.insights,
    financialHealth: state.financialHealth,
  }), [state.recommendations, state.insights, state.financialHealth]);
  const profileValue = useMemo<ProfileData>(() => ({
    profile: state.profile,
    userAccount: state.userAccount,
  }), [state.profile, state.userAccount]);
  const investmentValue = useMemo(() => ({ ...investment, loading, retry: refresh }), [investment, loading, refresh]);
  const metaValue = useMemo<DataMeta>(() => ({ error, refresh, generation: refreshTick }), [error, refresh, refreshTick]);

  return (
    <DataMetaContext.Provider value={metaValue}>
      <ProfileContext.Provider value={profileValue}>
        <AccountsContext.Provider value={accountsValue}>
          <TransactionsContext.Provider value={state.transactions}>
            <DashboardContext.Provider value={loadedScope === scope || scope === "/" ? dashboardValue : emptyState}>
              <InsightsContext.Provider value={insightsValue}>
                <ScenariosContext.Provider value={state.scenarios}>
                  <InvestmentContext.Provider value={investmentValue}>
                    <RouteReadyContext.Provider value={scope === loadedScope && state !== emptyState}>
                      <OverviewStatus.Provider value={panels}>{children}</OverviewStatus.Provider>
                    </RouteReadyContext.Provider>
                  </InvestmentContext.Provider>
                </ScenariosContext.Provider>
              </InsightsContext.Provider>
            </DashboardContext.Provider>
          </TransactionsContext.Provider>
        </AccountsContext.Provider>
      </ProfileContext.Provider>
    </DataMetaContext.Provider>
  );
}

// Render navigation independently so slow data requests never unmount the
// command palette or Meri. Same-route refreshes keep the current view intact.
export function RouteContent({ children, allowOverview = false, panel }: { children: React.ReactNode; allowOverview?: boolean; panel?: OverviewPanel }) {
  const pathname = usePathname();
  const ready = useContext(RouteReadyContext);
  const { error, refresh } = useRequiredContext(DataMetaContext);
  const panels = useContext(OverviewStatus);
  if (panel) {
    if (panels[panel] === "ready") return children;
    if (panels[panel] === "failed") return <button className="py-4 text-primary underline" onClick={refresh}>Retry loading {panel}</button>;
    return <p role="status" className="py-6 text-sm text-muted-foreground">Loading {panel}...</p>;
  }
  if (ready || (allowOverview && pathname === "/")) return children;
  if (error) return <button className="py-4 text-primary underline" onClick={refresh}>Retry loading this page</button>;
  return <p role="status" className="py-8 text-sm text-muted-foreground">Loading your plan…</p>;
}

function useRequiredContext<T>(context: React.Context<T | null>): T {
  const ctx = useContext(context);
  if (!ctx) throw new Error("Data hooks must be used within a DataProvider");
  return ctx;
}

export const useInvestmentDashboard = () => useRequiredContext(InvestmentContext);
export const useKpis = () => useRequiredContext(DashboardContext).kpis;
export const useProjectionNote = () => useRequiredContext(DashboardContext).projectionNote;
export const useNetWorthSeries = () => useRequiredContext(DashboardContext).netWorthSeries;
export const useAllocation = () => useRequiredContext(DashboardContext).allocation;
export const useAllocationMeta = () => useRequiredContext(DashboardContext).allocationMeta;
export const useLedgerWindow = () => useRequiredContext(DashboardContext).ledgerWindow;
export const useCashflowSeries = () => useRequiredContext(DashboardContext).cashflowSeries;
export const useAccountsData = () => useRequiredContext(AccountsContext).accounts;
export const useInstitutionsData = () => useRequiredContext(AccountsContext).institutions;
export const useTransactionsData = () => useRequiredContext(TransactionsContext);
export const useRecommendationsData = () => useRequiredContext(InsightsContext).recommendations;
export const useScenariosData = () => useRequiredContext(ScenariosContext);
export const useCurrentAge = () => useRequiredContext(ProfileContext).profile?.currentAge ?? null;
export const useCurrentRetirementBalance = () => useRequiredContext(ProfileContext).profile?.currentRetirementBalance ?? null;
export const useInsightsData = () => useRequiredContext(InsightsContext).insights;
export const useFinancialHealthData = () => useRequiredContext(InsightsContext).financialHealth;
export const useProfileSummary = () => useRequiredContext(ProfileContext).profile;
export const useUserAccount = () => useRequiredContext(ProfileContext).userAccount;
export const useDataRefresh = () => useRequiredContext(DataMetaContext).refresh;
export const useDataGeneration = () => useRequiredContext(DataMetaContext).generation;
export const useDataError = () => useRequiredContext(DataMetaContext).error;
