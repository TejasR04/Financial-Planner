// Isolated, tab-memory sample data. No demo request ever falls through to the server.
import type { ApiAccount, ApiInstitution, ApiTransaction, ApiMerchantBudgetRule, ApiBudgetCategory, ApiScenario, ApiHolding, ApiInvestmentContributionRule, ApiNetWorthHistoryPoint, ApiLiability } from "@/lib/api-client";
import { cashFlowAmounts, isCardPayment } from "@/lib/cash-flow";
import { budgetCashFlowAmounts } from "@/lib/budget-cash-flow";
import { localDateKey } from "@/lib/local-date";

import { liquidBalance } from "./liquid-assets";

const classifyPosition = (h: ApiHolding) => ({ ...h,
  asset_class: h.symbol.toUpperCase().startsWith("CUR:") || h.symbol.toUpperCase() === "SPAXX" ? "cash" : h.asset_class,
});

const now = () => new Date().toISOString();
const money = (n: number) => n.toFixed(2);
const isDebt = (type: string) => type === "credit" || type === "loan";
const normalizeBalance = (type: string, balance: string) => isDebt(type) ? money(-Math.abs(Number(balance))) : balance;
let nextDemoId = 0;
const id = () => `demo-local-${++nextDemoId}`;

function matchesTransactionSearch(transaction: ApiTransaction, search: string) {
  const query = search.trim().toLowerCase().replace(/\s+/g, " ");
  const amountQuery = query.replace(/[$,]/g, "");
  return transaction.merchant.toLowerCase().includes(query)
    || amountQuery !== "" && Number.isFinite(Number(amountQuery)) && Math.abs(Number(transaction.amount)) === Math.abs(Number(amountQuery));
}
function seed() {
  const syncedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const institution: Omit<ApiInstitution, "account_count"> = {
    id: "demo-plaid-bank",
    name: "Sample Bank (simulated)",
    provider: "plaid",
    status: "healthy",
    last_synced_at: syncedAt,
  };
  const accounts: ApiAccount[] = [
    ["checking", "Everyday checking", "depository", "8400"],
    ["savings", "Emergency savings", "depository", "24500"],
    ["brokerage", "Index fund portfolio", "investment", "78000"],
    ["retirement", "Workplace 401(k)", "retirement", "146000"],
    ["credit", "Rewards card", "credit", "1250"],
    ["loan", "Student loan", "loan", "18500"],
  ].map(([key, name, type, balance], i) => {
    const linked = key === "savings" || key === "credit";
    return {
      id: key, name, type: type as ApiAccount["type"], balance: normalizeBalance(type, balance),
      reported_cash_balance: null, reported_cash_is_liquid: false, currency: "USD",
      mask: `${4100 + i}`, apy: type === "depository" ? "0.04" : null,
      status: linked ? "connected" : "manual",
      institution: linked ? institution.name : null,
      institution_id: linked ? institution.id : null,
      institution_status: linked ? institution.status : null,
      institution_last_synced_at: linked ? institution.last_synced_at : null,
      updated_at: linked ? syncedAt : now(),
    };
  });
  const checking = accounts[0];
  const credit = accounts[4];
  const categories: ApiBudgetCategory[] = [["Housing", "2200"], ["Groceries", "650"], ["Dining", "350"], ["Transport", "300"], ["Utilities", "250"], ["Shopping", "300"]].map(([name, monthly_limit], i) => ({ id: `budget-${i}`, name, monthly_limit, group_name: i === 2 || i === 5 ? "Wants" : "Needs", sort_order: i, active: true }));
  const transactions: ApiTransaction[] = [];
  for (let month = 0; month < 12; month++) {
    const date = new Date(); date.setDate(1); date.setMonth(date.getMonth() - month);
    const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    for (let i = 0; i < 9; i++) {
      const category = categories[i % categories.length];
      const income = i === 0;
      const unassigned = month === 0 && i === 2;
      const account = i === 2 || i === 5 ? credit : checking;
      transactions.push({ id: `tx-${month}-${i}`, account_id: account.id, posted_at: `${monthKey}-${String(Math.min(i + 1, new Date().getDate())).padStart(2, "0")}`, merchant: income ? "Sample employer" : ["Rent", "Green Market", "Neighborhood Cafe", "Metro", "Electric company", "Home store"][i % 6], category: income ? "Income" : category.name, amount: income ? "7200" : money(-[2100, 240, 95, 120, 180, 140][i % 6]), type: income ? "income" : "expense", status: month === 0 && i === 3 ? "pending" : "cleared", budget_category_id: income || unassigned ? null : category.id, budget_category_name: income || unassigned ? null : category.name, ignored_from_budget: false, account_name: account.name, account_archived: false, bank_managed: Boolean(account.institution_id) });
    }
  }
  const scenarios: ApiScenario[] = [
    { id: "baseline", name: "Steady growth", description: "Keep saving for retirement at 65", is_baseline: true, retirement_age: 65, savings_rate: "0.2", monthly_contribution: "1500", expected_return: "0.06", inflation_rate: "0.025", withdrawal_rate: "0.04", desired_monthly_income_today: "4000", created_at: now(), updated_at: now() },
    { id: "early", name: "Retire earlier", description: "Save more to retire at 60", is_baseline: false, retirement_age: 60, savings_rate: "0.3", monthly_contribution: "2200", expected_return: "0.06", inflation_rate: "0.025", withdrawal_rate: "0.035", desired_monthly_income_today: "4000", created_at: now(), updated_at: now() },
  ];
  const holdings: ApiHolding[] = [
    { id: "holding-1", account_id: "brokerage", symbol: "VTI", quantity: "200", cost_basis: "42000", market_value: "58000", asset_class: "equity", as_of: localDateKey(), pricing_mode: "manual", last_price: null },
    { id: "holding-2", account_id: "brokerage", symbol: "BND", quantity: "270", cost_basis: "19500", market_value: "20000", asset_class: "fixed_income", as_of: localDateKey(), pricing_mode: "manual", last_price: null },
    { id: "holding-3", account_id: "retirement", symbol: "VT", quantity: "1000", cost_basis: "115000", market_value: "146000", asset_class: "equity", as_of: localDateKey(), pricing_mode: "manual", last_price: null },
  ];
  // Simulated observations are confined to the in-memory demo. The last day
  // is always computed from the editable accounts in the request handlers.
  const investmentHistory: { date: string; value: string }[] = [];
  const netWorthHistory: ApiNetWorthHistoryPoint[] = [];
  const today = new Date();
  for (let days = 365; days > 0; days--) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
    const key = localDateKey(date);
    const invested = days === 1 ? 222842.11 : 224000 - days * 86 + 2400 * Math.sin(days / 17)
      + 1150 * Math.sin(days / 5) + 540 * Math.sin(days * 1.41);
    const assets = invested + 32900 - days * 5 + 900 * Math.sin(days / 8);
    const liabilities = 19750 + Math.floor(days / 30) * 480 + 120 * Math.sin(days / 6);
    investmentHistory.push({ date: key, value: money(invested) });
    netWorthHistory.push({ date: key, liquid_assets: money(assets - invested), assets: money(assets), liabilities: money(liabilities),
      net: money(Number(money(assets)) - Number(money(liabilities))) });
  }
  return { institution, accounts, transactions, categories, scenarios, holdings, archived: [] as ApiAccount[],
    netWorthHistory, investmentHistory,
    user: { id: "demo-user", full_name: "Demo User", email: "demo@example.com", base_currency: "USD", date_of_birth: `${new Date().getFullYear() - 34}-03-12` },
    profile: { target_retirement_age: 65, target_equity_allocation: "0.8", default_withdrawal_rate: "0.04", include_social_security: false, expected_return: "0.06", inflation_rate: "0.025", target_savings_rate: "0.2", cash_reserve_target: "24000" },
    income: [{ id: "salary", name: "Sample salary", annual_amount: "86400", growth_rate: "0.03", active: true }],
    recommendations: [{ id: "rec-1", title: "Build your emergency reserve", body: "Keep six months of living expenses in accessible savings.", category: "Savings", impact_value: "1200", effort: "low", confidence: 0.9, status: "new", generated_at: now() }],
    awaitingReview: new Set(["tx-0-1", "tx-0-2", "tx-0-3", "tx-2-2"]),
    rules: [] as ApiMerchantBudgetRule[],
    automatic: new Map<string, string>(),
    liabilities: {
      loan: { id: "loan", account_id: "loan", principal: "18500", interest_rate: "0.045", minimum_payment: "250", term_months: 84, origination_date: null },
      credit: { id: "credit", account_id: "credit", principal: "1250", interest_rate: "0.19", minimum_payment: "50", term_months: null, origination_date: null },
    } as Record<string, ApiLiability>, balanceRules: [] as Record<string, unknown>[], contributionRules: [] as ApiInvestmentContributionRule[],
  };
}
let db = seed();

function ruleWords(pattern: string) {
  const text = pattern.trim().toLowerCase().replaceAll("_", " ");
  if (text.startsWith("online transfer")) return ["online", "transfer"];
  const words = text.replace(/\b(?=[a-z0-9-]{8,}\b)(?=[a-z0-9-]*\d)[a-z0-9-]+\b/g, "").match(/[a-z0-9]+/g) ?? [];
  return [...new Set(words)];
}

function classifyDemoTransaction(row: ApiTransaction) {
  if (!db.awaitingReview.has(row.id) && !db.automatic.has(row.id)) return;
  if (!db.accounts.some(account => account.id === row.account_id)) return;
  const words = new Set(row.merchant.toLowerCase().match(/[a-z0-9]+/g));
  const rule = db.rules.find(candidate => {
    const tokens = ruleWords(candidate.merchant_pattern);
    return tokens.length && tokens.every(word => words.has(word))
      && (!candidate.budget_category_id || db.categories.some(c => c.id === candidate.budget_category_id && c.active));
  });
  if (!rule) return;
  if (rule.transaction_type) {
    row.type = rule.transaction_type;
    row.ignored_from_budget = false;
  } else if (row.type !== "transfer") {
    row.type = "expense";
  }
  row.budget_category_id = rule.budget_category_id;
  row.budget_category_name = rule.budget_category_name;
  db.automatic.set(row.id, rule.id);
  db.awaitingReview.delete(row.id);
}

export function resetDemoData() { db = seed(); }

function sampleHistory(reference = now().slice(0, 7)) {
  const current = now().slice(0, 7);
  const end = reference < current ? reference : current;
  const first = db.transactions.reduce((date, row) => row.posted_at < date ? row.posted_at : date, "9999-12-31");
  const [year, month] = end.split("-").map(Number);
  const months = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(year, month - 13 + index, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }).filter(key => `${key}-01` >= first);
  const rows = db.transactions.filter(row => months.includes(row.posted_at.slice(0, 7)));
  const activeCategoryIds = new Set(db.categories.filter(category => category.active).map(category => category.id));
  const average = rows.reduce((sum, row) => {
    const amounts = budgetCashFlowAmounts(row, activeCategoryIds);
    return { income: sum.income + amounts.income, expenses: sum.expenses + amounts.expenses };
  }, { income: 0, expenses: 0 });
  return { months, income: average.income / Math.max(1, months.length), expenses: average.expenses / Math.max(1, months.length) };
}

function sampleBudgetAmount(row: ApiTransaction) {
  if (row.ignored_from_budget || isCardPayment(row)) return 0;
  return row.type === "expense" || (row.type === "transfer" && row.budget_category_id) ? -Number(row.amount) : 0;
}

function sampleBudget(month: string) {
  const today = localDateKey();
  const categories = db.categories.filter((category) => category.active);
  const activeIds = new Set(categories.map((category) => category.id));
  const rows = db.transactions.filter((row) => row.posted_at.startsWith(month) && (!today.startsWith(month) || row.posted_at <= today) && db.accounts.some((account) => account.id === row.account_id));
  const tally = (rows: ApiTransaction[]) => rows.reduce((total, row) => {
    total[row.status === "pending" ? "pending" : "spent"] += sampleBudgetAmount(row);
    return total;
  }, { spent: 0, pending: 0 });
  const unassigned = rows.filter((row) => (!row.budget_category_id || !activeIds.has(row.budget_category_id)) && sampleBudgetAmount(row) !== 0);
  const unassignedTotals = tally(unassigned);
  const reconciliation = { expenses: 0, excluded: 0, reimbursements: 0, transfers: 0, budget: 0, pending: 0 };
  for (const row of rows) {
    const expense = cashFlowAmounts(row).expenses;
    const budget = sampleBudgetAmount(row);
    reconciliation.expenses += expense;
    reconciliation.excluded += row.ignored_from_budget ? expense : 0;
    if (row.type === "transfer" && budget > 0) reconciliation.transfers += budget;
    if (row.type === "transfer" && budget < 0) reconciliation.reimbursements -= budget;
    reconciliation.budget += budget;
    reconciliation.pending += row.status === "pending" ? budget : 0;
  }
  const [year, monthNumber] = month.split("-").map(Number);
  const days = new Date(year, monthNumber, 0).getDate();
  const elapsedDays = today.startsWith(month) ? Number(today.slice(-2)) : days;
  return {
    ...sampleSpending(month),
    month: `${month}-01`,
    categories: categories.map((category) => {
      const { spent, pending } = tally(rows.filter((row) => row.budget_category_id === category.id));
      return { budget_category_id: category.id, name: category.name, group_name: category.group_name,
        budgeted: category.monthly_limit, spent: money(spent), pending: money(pending),
        remaining: money(Number(category.monthly_limit) - spent - pending), forecast: money((spent + pending) * days / elapsedDays) };
    }),
    uncategorized: { spent: money(unassignedTotals.spent), pending: money(unassignedTotals.pending), transaction_count: unassigned.length },
    reconciliation: { cash_flow_expenses: money(reconciliation.expenses), excluded_expenses: money(reconciliation.excluded),
      reimbursements: money(reconciliation.reimbursements), categorized_transfer_spending: money(reconciliation.transfers),
      budget_spending: money(reconciliation.budget), pending: money(reconciliation.pending) },
  };
}

function sampleSpending(month: string) {
  const history = sampleHistory(month);
  const [year, monthNumber] = month.split("-").map(Number);
  const days = new Date(year, monthNumber, 0).getDate();
  const cumulative = (key: string, day: number) => db.transactions.filter(row =>
    row.posted_at.startsWith(key) && Number(row.posted_at.slice(-2)) <= day && db.accounts.some((account) => account.id === row.account_id)
  ).reduce((sum, row) => sum + sampleBudgetAmount(row), 0);
  return {
    as_of: localDateKey(),
    daily_spending: Array.from({ length: days }, (_, day) => `${month}-${String(day + 1).padStart(2, "0")}` <= localDateKey() ? money(cumulative(month, day + 1)) : null),
    average_daily_spending: Array.from({ length: days }, (_, day) => history.months.length ? money(history.months.reduce((sum, key) => sum + cumulative(key, day + 1), 0) / history.months.length) : null),
    average_month_count: history.months.length,
    average_period_start: history.months.length ? `${history.months[0]}-01` : null,
    average_period_end: history.months.length ? `${history.months.at(-1)}-01` : null,
  };
}

function totals() {
  const assets = db.accounts.filter(a => !["credit", "loan"].includes(a.type)).reduce((n, a) => n + Number(a.balance), 0);
  const liabilities = db.accounts.filter(a => ["credit", "loan"].includes(a.type)).reduce((n, a) => n + Math.abs(Number(a.balance)), 0);
  return { total_assets: money(assets), total_liabilities: money(liabilities), net_worth: money(assets - liabilities) };
}
function projection(s: ApiScenario, body: Record<string, unknown>) {
  const age = Number(body.current_age ?? 34);
  const starting = totals();
  const initial = Number(body.current_retirement_balance ?? db.accounts
    .filter(a => a.type === "investment" || a.type === "retirement")
    .reduce((sum, a) => sum + Number(a.balance), 0));
  let balance = initial;
  const retirement = Array.from({ length: Math.max(1, 96 - age) }, (_, year) => {
    const retired = age + year >= s.retirement_age;
    const withdrawal = retired ? Math.min(balance, s.desired_monthly_income_today == null
      ? balance * Number(s.withdrawal_rate) : Number(s.desired_monthly_income_today) * 12) : 0;
    const point = { year, age: age + year, balance: money(balance), withdrawal: money(withdrawal) };
    balance = Math.max(0, balance * (1 + Number(s.expected_return)) + (retired ? -withdrawal : Number(s.monthly_contribution) * 12));
    return point;
  });
  // Keep other assets and liabilities flat in the illustrative demo.
  const trajectory = retirement.slice(0, Math.max(1, s.retirement_age - age + 1)).map(point => {
    const assets = Number(starting.total_assets) - initial + Number(point.balance);
    return { ...point, assets: money(assets), liabilities: starting.total_liabilities,
      net: money(assets - Number(starting.total_liabilities)) };
  });
  const target = trajectory.at(-1)!;
  return { net_worth_at_target_age: target.net, retirement_balance_at_target_age: target.balance,
    monthly_sustainable_withdrawal: money(Number(target.balance) * Number(s.withdrawal_rate) / 12),
    success_rate: null, trajectory, retirement_trajectory: retirement, model_metadata: null };

}

export function demoRequest(path: string, options: RequestInit = {}): unknown {
  const url = new URL(path, "https://demo.local");
  const p = url.pathname; const q = url.searchParams;
  const method = options.method ?? "GET";
  const body = options.body ? JSON.parse(String(options.body)) : {};
  if (p.startsWith("/agent/")) throw new Error("Meri is disabled in demo mode.");
  if (p.startsWith("/plaid/") || p.endsWith("/sync") || p.startsWith("/accounts/institutions/")) {
    throw new Error("Bank connections are disabled in demo mode. Linked accounts and their sync status are simulated.");
  }
  if (p === "/users/me") { if (method === "PATCH") Object.assign(db.user, body); return db.user; }
  if (p === "/users/me/planning-profile") { if (method === "PATCH") Object.assign(db.profile, body); return db.profile; }
  if (p === "/accounts/institutions") {
    return [{
      ...db.institution,
      account_count: db.accounts.filter(account => account.institution_id === db.institution.id).length,
    }];
  }
  if (p === "/accounts/archived") return db.archived;
  if (p === "/accounts/disconnected-imported-data") return { account_count: 0, transaction_count: 0, deleted: method === "DELETE" };
  if (p === "/accounts/net-worth/history") {
    const assets = db.accounts.filter(a => !["credit", "loan"].includes(a.type)).reduce((sum, a) => sum + Number(a.balance), 0);
    const liabilities = db.accounts.filter(a => ["credit", "loan"].includes(a.type)).reduce((sum, a) => sum + Math.abs(Number(a.balance)), 0);
    const today = localDateKey();
    const point = { date: today, liquid_assets: money(liquidBalance(db.accounts, db.holdings.map(classifyPosition))),
      assets: money(assets), liabilities: money(liabilities), net: money(assets - liabilities) };
    db.netWorthHistory = [...db.netWorthHistory.filter(row => row.date !== today), point];
    return db.netWorthHistory;
  }
  if (p === "/investments/activity") {
    const day = localDateKey();
    const first = db.investmentHistory[0].date;
    const event = { day, symbol: null, currency: "USD", price: null, fees: null, quantity: null };
    return db.accounts.filter(a => ["investment", "retirement"].includes(a.type)).map(a => ({
      account_id: a.id, observed_from: first, as_of: day, first_balance: first, last_balance: day,
      events: a.id === "brokerage" ? [
        { ...event, kind: "cash", subtype: "deposit", amount: "-5000" },
        { ...event, kind: "buy", subtype: "buy", symbol: "VTI", amount: "4350", quantity: "15", price: "290" },
        { ...event, day: db.investmentHistory.at(-8)!.date, kind: "cash", subtype: "dividend", symbol: "BND", amount: "-82.50" },
      ] : [],
    }));
  }
  if (p === "/investments/accounts/history") {
    const accountId = q.get("account_id");
    const account = db.accounts.find(a => a.id === accountId && ["investment", "retirement"].includes(a.type));
    if (!account) throw new Error("Investment account not found.");
    const prior = db.investmentHistory.map(({ date, value }) => ({
      date, value: money(accountId === "brokerage" ? Number(value) - 146000 : 146000),
    }));
    return { account_id: account.id, history: [...(["brokerage", "retirement"].includes(account.id) ? prior : []),
      { date: localDateKey(), value: money(Number(account.balance)) }] };
  }
  if (p === "/investments/holdings/history") {
    const accountId = q.get("account_id");
    const symbol = (q.get("symbol") ?? "").trim().toUpperCase();
    const holdings = db.holdings.filter(h => h.account_id === accountId && h.symbol.trim().toUpperCase() === symbol);
    const quoted = holdings.filter(h => h.last_price != null).sort((a, b) => b.as_of.localeCompare(a.as_of))[0];
    return {
      account_id: accountId, symbol,
      history: holdings.length ? [{ date: localDateKey(), value: money(holdings.reduce((sum, h) => sum + Number(h.market_value), 0)) }] : [],
      last_price: quoted?.last_price ?? null, price_as_of: quoted?.as_of ?? null,
    };
  }
  if (p === "/accounts/allocation" || p === "/investments/dashboard") {
    const holdings = db.holdings.map(classifyPosition);
    const value = db.holdings.reduce((n, h) => n + Number(h.market_value), 0);
    const breakdown = ["equity", "fixed_income", "cash", "real_estate", "alternatives"].map(asset_class => {
      const market = holdings.filter(h => h.asset_class === asset_class).reduce((n, h) => n + Number(h.market_value), 0);
      return { asset_class, market_value: money(market), weight: String(value ? market / value : 0) };
    }).filter(b => Number(b.market_value));
    if (p === "/accounts/allocation") return { total_market_value: money(value), breakdown, actual_equity_allocation: breakdown.find(b => b.asset_class === "equity")?.weight ?? "0", target_equity_allocation: db.profile.target_equity_allocation, drift: "0.1", is_within_tolerance: false, rebalance_suggestions: [] };
    const eligible = holdings.filter(h => h.asset_class !== "cash" && Number(h.cost_basis) > 0);
    const cost = eligible.reduce((n, h) => n + Number(h.cost_basis), 0);
    const eligibleValue = eligible.reduce((n, h) => n + Number(h.market_value), 0);
    const accounts = db.accounts.filter(a => ["investment", "retirement"].includes(a.type));
    const total = money(accounts.reduce((n, a) => n + Number(a.balance), 0));
    return { total_value: total, total_holdings_value: money(value), total_cost_basis: money(cost), total_gain_loss: eligible.length ? money(eligibleValue - cost) : null,
      gain_loss_holding_count: eligible.length, excluded_gain_loss_value: money(value - eligibleValue),
      account_count: accounts.length, holding_count: holdings.length, accounts,
      holdings: holdings.map(h => ({ ...h, price_as_of: h.last_price != null ? h.as_of : null, cost_basis: Number(h.cost_basis) > 0 ? h.cost_basis : null, account_name: db.accounts.find(a => a.id === h.account_id)?.name ?? "Sample account", gain_loss: eligible.includes(h) ? money(Number(h.market_value) - Number(h.cost_basis)) : null })),
      allocation: breakdown, history: [...db.investmentHistory, { date: localDateKey(), value: total }] };
  }
  const accountMatch = p.match(/^\/accounts\/([^/]+)\/(liability|holdings|balance-rules|contribution-rules|restore|name|reported-cash)(?:\/([^/]+))?$/);
  if (accountMatch) {
    const [, accountId, resource, childId] = accountMatch;
    if (resource === "restore") { const row = db.archived.find(a => a.id === accountId); if (row) { db.accounts.push(row); db.archived = db.archived.filter(a => a.id !== accountId); } return row; }
    if (resource === "name") { const row = db.accounts.find(a => a.id === accountId); if (row) Object.assign(row, body); return row; }
    if (resource === "reported-cash") { const row = db.accounts.find(a => a.id === accountId); if (row) { row.reported_cash_balance = body.balance == null ? null : money(Number(body.balance)); row.reported_cash_is_liquid = row.reported_cash_balance !== null && Boolean(body.is_liquid); } return row; }
    if (resource === "liability") { if (method === "PUT") db.liabilities[accountId] = { ...body, id: accountId, account_id: accountId }; return db.liabilities[accountId] ?? null; }
    if (resource === "holdings") { if (method === "POST") { const row = { ...body, id: id(), account_id: accountId }; db.holdings.push(row); return row; } return db.holdings.filter(h => h.account_id === accountId); }
    if (resource === "contribution-rules") {
      if (method === "DELETE") db.contributionRules = db.contributionRules.filter(rule => rule.id !== childId);
      if (method === "POST") {
        const next = new Date();
        next.setDate(Number(body.day_of_month));
        if (next < new Date()) next.setMonth(next.getMonth() + 1);
        const row = { ...body, id: id(), account_id: accountId, next_run_date: localDateKey(next), active: true, created_at: now() } as ApiInvestmentContributionRule;
        db.contributionRules.push(row);
        return row;
      }
      return db.contributionRules.filter(rule => rule.account_id === accountId);
    }
    if (method === "DELETE") db.balanceRules = db.balanceRules.filter(r => r.id !== childId);
    if (method === "POST") { const row = { ...body, id: id(), account_id: accountId, active: true, created_at: now() }; db.balanceRules.push(row); return row; }
    return db.balanceRules.filter(r => r.account_id === accountId);
  }
  if (p === "/transactions/merchants") return [...new Set(db.transactions.map(t => t.merchant))].filter(m => m.toLowerCase().includes((q.get("search") ?? "").toLowerCase()));
  if (p.startsWith("/transactions/import/")) throw new Error("CSV import is unavailable in demo mode. You can add and edit sample transactions manually.");
  if (p === "/transactions" && method === "GET") {
    const rows = db.transactions.filter(t => (!q.get("account_id") || t.account_id === q.get("account_id")) && (!q.get("since") || t.posted_at >= q.get("since")!) && (!q.get("until") || t.posted_at <= q.get("until")!) && (!q.get("search") || matchesTransactionSearch(t, q.get("search")!)) && (!q.get("merchant") || t.merchant === q.get("merchant")) && (!q.get("type") || t.type === q.get("type")) && (!q.get("category") || t.category === q.get("category")) && (!q.get("budget_category_id") || t.budget_category_id === q.get("budget_category_id")) && (!q.get("direction") || (q.get("direction") === "inflow" ? Number(t.amount) > 0 : Number(t.amount) < 0)) && (q.get("cash_flow_only") !== "true" || ["income", "expense"].includes(t.type))).sort((a, b) => b.posted_at.localeCompare(a.posted_at) || b.id.localeCompare(a.id));
    const income = rows.filter(t => t.type === "income").reduce((n, t) => n + Number(t.amount), 0);
    const spending = -rows.filter(t => t.type === "expense").reduce((n, t) => n + Number(t.amount), 0);
    const offset = Number(q.get("offset") ?? 0), limit = Number(q.get("limit") ?? 50);
    return { data: rows.slice(offset, offset + limit), total: rows.length, limit, offset, totals: { income: money(income), spending: money(spending), net_cash_flow: money(income - spending) } };
  }
  if (p === "/budgets/summary") return sampleBudget((q.get("month") ?? localDateKey()).slice(0, 7));
  if (p === "/budgets/review-queue") return db.transactions
    .filter((row) => db.awaitingReview.has(row.id) && db.accounts.some((account) => account.id === row.account_id))
    .sort((left, right) => right.posted_at.localeCompare(left.posted_at) || right.id.localeCompare(left.id))
    .map((row) => ({ ...row, provider_category: row.category }));
  const reviewMatch = p.match(/^\/transactions\/([^/]+)\/(review|classification|budget-category)$/);
  if (reviewMatch) {
    const [, transactionId, action] = reviewMatch;
    const row = db.transactions.find((transaction) => transaction.id === transactionId);
    if (!row) throw new Error("Sample transaction not found.");
    if (action === "classification" && ["transfer", "income", "credit_card_payment"].includes(body.type)) {
      row.budget_category_id = null;
      row.ignored_from_budget = false;
    }
    if (action !== "review") Object.assign(row, body);
    row.budget_category_name = db.categories.find((category) => category.id === row.budget_category_id)?.name ?? null;
    db.awaitingReview.delete(transactionId);
    db.automatic.delete(transactionId);
    return action === "review" ? undefined : row;
  }
  if (p === "/budgets/merchant-rules" && method === "POST") {
    const merchant_pattern = ruleWords(String(body.merchant_pattern)).join(" ");
    if (!merchant_pattern) throw new Error("Merchant pattern cannot be blank.");
    const category = db.categories.find(row => row.id === body.budget_category_id);
    const existing = db.rules.find(rule => rule.merchant_pattern === merchant_pattern);
    const rule: ApiMerchantBudgetRule = {
      id: existing?.id ?? id(), merchant_pattern, budget_category_id: category?.id ?? null,
      budget_category_name: category?.name ?? null, transaction_type: body.transaction_type ?? null,
    };
    db.rules = [rule, ...db.rules.filter(item => item !== existing)]
      .sort((a, b) => ruleWords(b.merchant_pattern).length - ruleWords(a.merchant_pattern).length);
    db.transactions.forEach(classifyDemoTransaction);
    return rule;
  }
  if (p === "/activity/summary") {
    const { months, income, expenses } = sampleHistory();
    const label = months.length ? `${months[0]} through ${months.at(-1)}` : "No completed months available";
    return { history_start: db.transactions.reduce((date, row) => row.posted_at < date ? row.posted_at : date, "9999-12-31") === "9999-12-31" ? null : db.transactions.reduce((date, row) => row.posted_at < date ? row.posted_at : date, "9999-12-31"), months: months.map(month => `${month}-01`), month_count: months.length, period_start: months.length ? `${months[0]}-01` : null, period_end: months.length ? `${months.at(-1)}-01` : null, label, average_monthly_income: months.length ? money(income) : null, average_monthly_expenses: months.length ? money(expenses) : null, average_monthly_surplus: months.length ? money(income - expenses) : null };
  }
  if (p === "/insights" || p === "/insights/generate") {
    const { months, income, expenses } = sampleHistory();
    return [{ id: "insight-1", kind: income < expenses ? "alert" : "observation", text: months.length ? `Sample monthly income averages $${money(income)} and expenses average $${money(expenses)}, leaving $${money(income - expenses)} per month.` : "A completed month of sample activity is needed for an average.", meta: `${months.length} completed sample months`, generated_at: now() }];
  }
  if (p.startsWith("/financial-health")) return { overall: 82, liquidity: 90, diversification: 75, debt_ratio: 88, savings_discipline: 80, calculated_at: now() };
  if (p === "/recommendations/generate") return db.recommendations;
  if (p === "/scenarios/compare") return { rows: db.scenarios.filter(s => body.scenario_ids.includes(s.id)).map(s => ({ scenario_id: s.id, name: s.name, retirement_age: s.retirement_age, monthly_contribution: s.monthly_contribution, ...projection(s, {}), has_run: true })) };
  const scenarioMatch = p.match(/^\/scenarios\/([^/]+)\/(preview|run|runs|duplicate|sensitivity)$/);
  if (scenarioMatch) {
    const s = db.scenarios.find(s => s.id === scenarioMatch[1]); if (!s) throw new Error("Sample scenario not found.");
    if (scenarioMatch[2] === "duplicate") { const copy = { ...s, id: id(), name: `${s.name} copy`, is_baseline: false }; db.scenarios.push(copy); return copy; }
    const result = projection(s, body);
    if (scenarioMatch[2] === "sensitivity") return { baseline_balance_at_retirement: result.retirement_balance_at_target_age, baseline_success_rate: null, rows: [{ label: "Sample projection", kind: "illustration", value: result.retirement_balance_at_target_age, note: "Illustrative demo calculation" }] };
    if (scenarioMatch[2] === "runs") return { data: [] };
    return { ...result, id: id(), scenario_id: s.id, engine_version: "demo", method: "illustrative", created_at: now() };
  }
  if (p === "/simulations/retirement") {
    const years = Math.max(0, Number(body.retirement_age) - Number(body.current_age));
    let balance = Number(body.current_retirement_balance);
    for (let year = 0; year < years; year++) balance = balance * (1 + Number(body.expected_return ?? 0.06)) + Number(body.annual_contribution);
    const annual = balance * Number(body.withdrawal_rate ?? 0.04);
    return { projected_balance_at_retirement: money(balance), annual_sustainable_withdrawal: money(annual), monthly_sustainable_withdrawal: money(annual / 12), is_feasible: annual >= 48000, shortfall_or_surplus: money(annual - 48000), years_to_retirement: years };
  }
  if (p === "/simulations/net-worth") {
    const t = totals();
    const rate = Number(body.expected_return ?? 0.065);
    const inflation = Number(body.inflation_rate ?? 0.028);
    const monthlyFactor = (1 + rate) ** (1 / 12);
    const payment = Number(body.annual_net_contribution ?? 0) / 12;
    let contributions = 0;
    const series = Array.from({ length: Number(body.years ?? 30) + 1 }, (_, year_index) => {
      const assets = db.accounts.reduce((sum, account) => {
        if (["credit", "loan"].includes(account.type)) return sum;
        const factor = ["investment", "retirement"].includes(account.type) ? 1 + rate
          : account.type === "depository" ? (1 + Number(account.apy ?? 0) / 100) / (1 + inflation) : 1;
        return sum + Number(account.balance) * factor ** year_index;
      }, contributions);
      const liabilities = Number(t.total_liabilities) * 0.97 ** year_index;
      for (let m = 0; m < 12; m++) contributions = contributions * monthlyFactor + payment;
      return { year_index, age: Number(body.current_age ?? 34) + year_index, assets: money(assets),
        liabilities: money(liabilities), net: money(assets - liabilities) };
    });
    return { net_worth_today: t.net_worth, projected_net_worth_at_horizon: series.at(-1)!.net, series };
  }
  if (p === "/simulations/cash-flow") {
    const { income, expenses, months } = sampleHistory();
    if (!months.length) throw new Error("A completed month of history is needed for an outlook.");
    return { series: Array.from({ length: body.months ?? 12 }, (_, index) => ({ month_index: index + 1, income: money(income), expenses: money(expenses), net: money(income - expenses) })), average_monthly_surplus: money(income - expenses), projected_savings_rate: String(income ? (income - expenses) / income : 0), income_source: `Average sample income over ${months.length} completed months`, expense_source: `Average sample expenses over ${months.length} completed months` };
  }
  if (p === "/simulations/debt-optimization") { const debt = db.accounts.filter(a => body.account_ids.includes(a.id)).reduce((n, a) => n + Math.abs(Number(a.balance)), 0); return { strategy: body.strategy, months_to_debt_free: Math.ceil(debt / (250 + Number(body.extra_monthly_payment))), total_interest_paid: money(debt * 0.045), payoff_order: body.account_ids, paid_off: true, warning: "Illustrative sample estimate." }; }
  // Common local CRUD keeps all edits inside this disposable dataset.
  const collections = [
    ["/accounts", db.accounts], ["/transactions", db.transactions], ["/budgets/categories", db.categories], ["/budgets/merchant-rules", db.rules], ["/income-sources", db.income], ["/scenarios", db.scenarios], ["/recommendations", db.recommendations], ["/holdings", db.holdings],
  ] as const;
  for (const [base, typedRows] of collections) {
    if (p !== base && !p.startsWith(`${base}/`)) continue;
    const rows = typedRows as unknown as Record<string, unknown>[];
    const rowId = p.slice(base.length + 1).split("/")[0];
    const row = rows.find(r => r.id === rowId);
    if (method === "GET") {
      if (base === "/accounts") return { data: db.accounts.filter(a => !q.get("type") || a.type === q.get("type")), ...totals() };
      return rowId ? row : rows.filter(r => !q.get("status") || r.status === q.get("status"));
    }
    if (method === "DELETE") { const index = rows.findIndex(r => r.id === rowId); if (index >= 0) { if (base === "/accounts") db.archived.push({ ...db.accounts[index], ...{ archived_at: now() } }); rows.splice(index, 1); } return; }
    if (method === "PATCH" || rowId) {
      if (!row) throw new Error("Sample record not found.");
      if (base === "/accounts" && row.institution_id && Object.keys(body).some(key => key !== "name")) {
        throw new Error("Only the name can be edited for a simulated linked account.");
      }
      if (base === "/transactions" && row.bank_managed && Object.keys(body).some(key => key !== "category")) {
        throw new Error("Only the category can be edited for a simulated linked transaction.");
      }
      Object.assign(row, body);
      if (base === "/accounts" && typeof body.balance === "string") row.balance = normalizeBalance(String(row.type), body.balance);
      if (base === "/transactions") row.budget_category_name = db.categories.find(c => c.id === row.budget_category_id)?.name ?? null;
      return row;
    }
    const defaults = base === "/accounts" ? { currency: "USD", status: "manual", mask: null, apy: null, institution: null, institution_id: null, institution_status: null, updated_at: now() } : base === "/transactions" ? { status: "cleared", budget_category_id: null, budget_category_name: null, ignored_from_budget: false, account_name: db.accounts.find(a => a.id === body.account_id)?.name, account_archived: false, bank_managed: false } : base === "/scenarios" ? { ...db.scenarios[0], is_baseline: false } : { active: true, sort_order: rows.length };
    const created = { ...defaults, ...body, id: id(), created_at: now(), updated_at: now() }; rows.push(created);
    if (base === "/accounts") created.balance = normalizeBalance(created.type, created.balance);
    if (base === "/transactions") {
      db.awaitingReview.add(created.id);
      classifyDemoTransaction(created);
    }
    return created;
  }
  throw new Error("This action is unavailable in demo mode.");
}
