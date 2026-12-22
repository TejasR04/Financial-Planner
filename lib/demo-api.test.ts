import { afterEach, describe, expect, it, vi } from "vitest";
import { investmentReturn } from "./investment-returns";
import { api, setAuthToken, setDemoMode } from "./api-client";

afterEach(() => { setDemoMode(false); setAuthToken(null); vi.restoreAllMocks(); });
describe("isolated demo API", () => {
  it("prioritizes a paycheck rule over broad categories and honors individual reviews", async () => {
    setDemoMode(true);
    const account_id = (await api.accounts.list()).data[0].id;
    const budget_category_id = (await api.budgets.categories())[0].id;
    await api.budgets.createMerchantRule({ merchant_pattern: "Acme Payroll 123456789", transaction_type: "income" });
    await api.budgets.createMerchantRule({ merchant_pattern: "Acme", budget_category_id });
    const tx = await api.transactions.create({
      account_id, merchant: "Acme Payroll 876543210", posted_at: "2026-12-01",
      type: "expense", amount: "1000", category: "Other",
    });
    expect(tx.type).toBe("income");
    await api.transactions.updateClassification(tx.id, "transfer");
    await api.budgets.createMerchantRule({ merchant_pattern: "Acme Payroll", transaction_type: "income" });
    expect((await api.transactions.list({ search: "Acme Payroll" })).data[0].type).toBe("transfer");
  });

  it("supports edits and derived budgets without any backend requests", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    setDemoMode(true);
    const accounts = await api.accounts.list();
    expect(accounts.data.length).toBeGreaterThan(3);
    await api.accounts.rename(accounts.data[0].id, "My sample checking");
    expect((await api.accounts.list()).data[0].name).toBe("My sample checking");
    const category = (await api.budgets.categories())[0];
    await api.budgets.updateCategory(category.id, { monthly_limit: "3000" });
    const month = new Date().toISOString().slice(0, 7);
    expect((await api.budgets.summary(month)).categories[0].budgeted).toBe("3000");
    const transaction = await api.transactions.create({ account_id: accounts.data[0].id, posted_at: `${month}-01`, merchant: "Demo purchase", category: "Shopping", amount: "-25", type: "expense" });
    expect((await api.transactions.list({ search: "Demo purchase" })).data[0].id).toBe(transaction.id);
    await api.transactions.delete(transaction.id);
    expect((await api.transactions.list({ search: "Demo purchase" })).total).toBe(0);
    expect(network).not.toHaveBeenCalled();
  });
  it("blocks Gemini and bank linking at the API boundary", async () => {
    const network = vi.spyOn(globalThis, "fetch"); setDemoMode(true);
    await expect(api.agent.chat("Hello")).rejects.toThrow("disabled in demo");
    await expect(api.agent.history()).rejects.toThrow("disabled in demo");
    await expect(api.plaid.createLinkToken()).rejects.toThrow("disabled in demo");
    expect(network).not.toHaveBeenCalled();
  });
  it("shows a simulated Plaid connection without reaching the bank", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    setDemoMode(true);
    const [institution] = await api.accounts.institutions();
    const accounts = await api.accounts.list();
    const linked = accounts.data.filter(account => account.institution_id === institution.id);
    expect(institution).toMatchObject({
      name: "Sample Bank (simulated)", provider: "plaid", status: "healthy", account_count: 2,
    });
    expect(Date.parse(institution.last_synced_at ?? "")).toBeLessThan(Date.now());
    expect(linked.map(account => account.id)).toEqual(["savings", "credit"]);
    expect(linked.every(account =>
      account.status === "connected" && account.institution_status === institution.status
      && account.institution_last_synced_at === institution.last_synced_at
    )).toBe(true);
    expect(accounts).toMatchObject({ total_assets: "256900.00", total_liabilities: "19750.00", net_worth: "237150.00" });
    await expect(api.accounts.update("savings", { balance: "500" })).rejects.toThrow("Only the name");
    await expect(api.accounts.rename("savings", "Sample reserve")).resolves.toMatchObject({ name: "Sample reserve" });
    const transactions = await api.transactions.list({ accountId: "credit" });
    expect(transactions.data.length).toBeGreaterThan(0);
    expect(transactions.data.every(transaction => transaction.bank_managed)).toBe(true);
    const [purchase] = transactions.data;
    await expect(api.transactions.update(purchase.id, { amount: "-1" })).rejects.toThrow("Only the category");
    await expect(api.transactions.update(purchase.id, { category: "Travel" })).resolves.toMatchObject({ category: "Travel" });
    await expect(api.accounts.sync("credit")).rejects.toThrow("disabled in demo");
    await expect(api.accounts.unlinkInstitution(institution.id)).rejects.toThrow("disabled in demo");
    expect(network).not.toHaveBeenCalled();
  });
  it("preserves signed-in credentials, clears caches, and resets sample edits on exit", async () => {
    const network = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ data: [{ id: "real" }] }), { status: 200 }));
    setAuthToken("real-session"); setDemoMode(true);
    await api.accounts.rename("checking", "Changed");
    setDemoMode(false);
    expect((await api.accounts.list()).data[0].id).toBe("real");
    expect(new Headers(network.mock.calls[0][1]?.headers).get("Authorization")).toBe("Bearer real-session");
    setDemoMode(true);
    expect((await api.accounts.list()).data[0].name).toBe("Everyday checking");
  });
  it("provides populated investments and interactive scenario projections", async () => {
    setDemoMode(true);
    expect((await api.investments.dashboard()).holdings.length).toBeGreaterThan(0);
    const params = { current_age: 34, current_retirement_balance: "146000" };
    const before = await api.scenarios.preview("baseline", params);
    await api.scenarios.update("baseline", { monthly_contribution: "3000" });
    const after = await api.scenarios.preview("baseline", params);
    expect(before.trajectory[0].net).toBe((await api.accounts.list()).net_worth);
    expect(before.trajectory.at(-1)?.age).toBe(65);
    expect(before.retirement_trajectory.at(-1)?.age).toBe(95);
    expect(Number(after.net_worth_at_target_age)).toBeGreaterThan(Number(before.net_worth_at_target_age));
  });

  it("records the current sample net worth alongside its dated history", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    setDemoMode(true);
    const history = await api.accounts.netWorthHistory();
    const latest = history.at(-1)!;
    const accounts = await api.accounts.list();
    expect(history.length).toBeGreaterThan(1);
    expect(latest.net).toBe(accounts.net_worth);
    expect(Number(latest.assets) - Number(latest.liabilities)).toBe(Number(latest.net));
    expect((await api.accounts.netWorthHistory()).length).toBe(history.length);
    expect(network).not.toHaveBeenCalled();
  });

  it("returns account-specific holding history without a network request or invented quote", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    setDemoMode(true);
    const history = await api.investments.holdingHistory("brokerage", " vti ");
    expect(history.account_id).toBe("brokerage");
    expect(history.symbol).toBe("VTI");
    expect(history.history).toHaveLength(1);
    expect(history.history[0].value).toBe("58000.00");
    expect(history.last_price).toBeNull();
    expect(history.price_as_of).toBeNull();
    expect((await api.investments.holdingHistory("retirement", "VTI")).history).toEqual([]);
    expect(network).not.toHaveBeenCalled();
  });

  it("records sample investment account balances separately from portfolio holdings", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    setDemoMode(true);
    const dashboard = await api.investments.dashboard();
    const account = dashboard.accounts.find(a => a.id === "brokerage")!;
    const latest = dashboard.history.at(-1)!;
    expect(dashboard.history.length).toBeGreaterThan(1);
    expect(latest.value).toBe(dashboard.total_value);
    const history = await api.investments.accountHistory(account.id);
    expect(history.account_id).toBe(account.id);
    expect(history.history.at(-1)).toEqual({ date: latest.date, value: "78000.00" });
    expect(history.history.length).toBe(dashboard.history.length);
    const activity = (await api.investments.activity()).filter(a => a.account_id === account.id);
    const period = history.history.slice(-2).map(p => ({ date: p.date, value: Number(p.value) }));
    const result = investmentReturn(period, activity);
    expect(result?.percent).toBeCloseTo(-5);
    expect(result?.gain).toBe(-3842.11);
    expect(result?.net).toBe(5000);
    await expect(api.investments.accountHistory("checking")).rejects.toThrow("Investment account not found.");
    expect(network).not.toHaveBeenCalled();
  });

  it("uses completed sample months for spending averages and outlooks", async () => {
    setDemoMode(true);
    const month = new Date().toISOString().slice(0, 7);
    const summary = await api.budgets.summary(month);
    expect(summary.average_month_count).toBeGreaterThan(0);
    expect(summary.average_daily_spending?.some(value => Number(value) > 0)).toBe(true);
    const before = await api.simulations.cashFlow(6);
    await api.transactions.create({ account_id: "checking", posted_at: `${month}-01`, merchant: "Big current purchase", category: "Shopping", amount: "-99999", type: "expense" });
    expect((await api.simulations.cashFlow(6)).series).toEqual(before.series);
    expect(before.series[0].month_index).toBe(1);
  });
});
