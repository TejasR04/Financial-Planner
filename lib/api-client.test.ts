import { afterEach, describe, expect, it, vi } from "vitest";
import { warmLedgerPages } from "./ledger-navigation";
import { api, clearApiCache, formatApiErrorDetail, getMcpEndpoint, setAuthToken } from "@/lib/api-client";

afterEach(() => clearApiCache());

describe("API cache invalidation", () => {
  afterEach(() => { setAuthToken(null); vi.restoreAllMocks(); });

  it("keeps profile and ledger reads warm between history observations", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("[]"));
    for (let visit = 0; visit < 2; visit++) {
      await api.users.me();
      await api.users.planningProfile();
      await api.transactions.list();
      await api.accounts.netWorthHistory();
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
    setAuthToken("another-user");
    await api.users.me();
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("warms only the current month and shares the exact ledger query until a write", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"));
    const firstPage = () => api.transactions.list({
      since: "2026-12-01", until: "2026-12-31", limit: 50, offset: 0, includeTotals: true,
    });
    await Promise.all([warmLedgerPages(new Date(2026, 11, 15)), firstPage()]);
    await api.budgets.summary("2026-12");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await api.budgets.summary("2026-11");
    await api.transactions.markReviewed("example");
    await firstPage();
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("reuses reads but reloads after a write or a session change", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ data: [], total: 0 }), { status: 200 }));
    setAuthToken("first-session");
    await api.transactions.list();
    await api.transactions.list();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await api.transactions.markReviewed("one");
    await api.transactions.list();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    setAuthToken("second-session");
    await api.transactions.list();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe("session refresh coordination", () => {
  afterEach(() => { setAuthToken(null); vi.restoreAllMocks(); });

  it("deduplicates concurrent bootstrap refreshes", async () => {
    let resolveRefresh!: (response: Response) => void;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      new Promise<Response>((resolve) => { resolveRefresh = resolve; }));

    const first = api.auth.refresh();
    const second = api.auth.refresh();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveRefresh(new Response(JSON.stringify({ access_token: "fresh" }), { status: 200 }));

    await expect(Promise.all([first, second])).resolves.toEqual([
      { access_token: "fresh", token_type: "bearer" },
      { access_token: "fresh", token_type: "bearer" },
    ]);
  });

  it("does not install a delayed refresh token after the session changes", async () => {
    let resolveRefresh!: (response: Response) => void;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      new Promise<Response>((resolve) => { resolveRefresh = resolve; }));
    const staleRefresh = api.auth.refresh();
    setAuthToken("new-login-token");
    resolveRefresh(new Response(JSON.stringify({ access_token: "stale-token" }), { status: 200 }));
    await expect(staleRefresh).rejects.toMatchObject({ status: 409 });

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: "user" }), { status: 200 }));
    await api.users.me();
    const headers = new Headers(fetchMock.mock.calls.at(-1)?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer new-login-token");
  });

  it("does not refresh or retry an old request under a newly signed-in session", async () => {
    setAuthToken("old-session");
    let resolveOld!: (response: Response) => void;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      new Promise<Response>((resolve) => { resolveOld = resolve; }));
    const oldRequest = api.users.me();

    setAuthToken("new-session");
    resolveOld(new Response(JSON.stringify({ detail: "expired" }), { status: 401 }));

    await expect(oldRequest).rejects.toMatchObject({ status: 409 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shares one refresh across parallel 401 responses", async () => {
    setAuthToken("expired");
    let refreshCalls = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/auth/refresh")) {
        refreshCalls += 1;
        return new Response(JSON.stringify({ access_token: "renewed" }), { status: 200 });
      }
      const auth = new Headers(init?.headers).get("Authorization");
      return auth === "Bearer renewed"
        ? new Response(JSON.stringify({ id: url.pathname }), { status: 200 })
        : new Response(JSON.stringify({ detail: "expired" }), { status: 401 });
    });

    await Promise.all([api.users.me(), api.users.planningProfile()]);
    expect(refreshCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

describe("formatApiErrorDetail", () => {
  it("turns structured validation details into readable field messages", () => {
    expect(formatApiErrorDetail([
      { loc: ["body", "term_months"], msg: "Field required" },
      { loc: ["body", "origination_date"], msg: "Field required" },
    ], "Request failed")).toBe("term months: Field required; origination date: Field required");
  });
});

describe("agent integration tokens", () => {
  afterEach(() => { setAuthToken(null); vi.restoreAllMocks(); });

  it("uses the configured API host root for MCP and exposes token lifecycle endpoints", async () => {
    expect(getMcpEndpoint("https://meridian.example/api/v1/")).toBe("https://meridian.example/mcp");
    expect(getMcpEndpoint("https://example.test/proxy/api/v1?x=1")).toBe("https://example.test/proxy/mcp");

    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "token-1", name: "Hermes", token: "secret-once", prefix: "mer_abc",
        created_at: "2026-10-11T12:00:00Z", expires_at: "2027-10-11T12:00:00Z", scope: "reports:read",
      }), { status: 201 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    setAuthToken("session-token");

    await expect(api.integrations.tokens()).resolves.toEqual({ data: [] });
    const created = await api.integrations.createToken("Hermes");
    await api.integrations.revokeToken("token-1");

    expect(created.token).toBe("secret-once");
    expect(fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname)).toEqual([
      "/api/v1/integrations/tokens",
      "/api/v1/integrations/tokens",
      "/api/v1/integrations/tokens/token-1",
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ name: "Hermes" });
  });
});

describe("agent chat stream", () => {
  afterEach(() => { setAuthToken(null); vi.restoreAllMocks(); });

  it("parses progress and the answer across network chunk boundaries", async () => {
    setAuthToken("session");
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"type":"status","label":"Looking up trans'));
        controller.enqueue(encoder.encode('actions"}\n{"type":"complete","data":{"conversation_id":"one","reply":"Done","tool_calls":[],"structured_results":[]}}\n'));
        controller.close();
      },
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(stream, { status: 200, headers: { "Content-Type": "application/x-ndjson" } }),
    );
    const events = [];
    for await (const event of api.agent.chatStream("What did I spend?")) events.push(event);
    expect(events).toEqual([
      { type: "status", label: "Looking up transactions" },
      { type: "complete", data: { conversation_id: "one", reply: "Done", tool_calls: [], structured_results: [] } },
    ]);
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("Authorization")).toBe("Bearer session");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).time_zone).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
  });
});

describe("transactions.listAll", () => {
  afterEach(() => vi.restoreAllMocks());

  it("paginates within the backend's 200-row limit", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input));
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const count = offset === 0 ? 200 : 50;
      return new Response(JSON.stringify({
        data: Array.from({ length: count }, (_, index) => ({ id: `${offset + index}` })),
        total: 250,
        limit: 200,
        offset,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const rows = await api.transactions.listAll({ since: "2025-09-01" });

    expect(rows).toHaveLength(250);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [input] of fetchMock.mock.calls) {
      expect(new URL(String(input)).searchParams.get("limit")).toBe("200");
    }
  });

  it("forwards cancellation to every page request", async () => {
    const controller = new AbortController();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new DOMException("Aborted", "AbortError"),
    );
    controller.abort();

    await expect(api.transactions.listAll({}, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("transactions.list", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sends transaction search and user budget category filters separately", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      data: [], total: 0, limit: 50, offset: 0,
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    await api.transactions.list({ search: "12.50", budgetCategoryId: "category-id", cashFlowOnly: true });

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.searchParams.get("search")).toBe("12.50");
    expect(url.searchParams.get("budget_category_id")).toBe("category-id");
    expect(url.searchParams.get("cash_flow_only")).toBe("true");
    expect(url.searchParams.has("category")).toBe(false);
  });
});

describe("accounts archive recovery", () => {
  afterEach(() => vi.restoreAllMocks());

  it("uses explicit archive, archived-list, and restore endpoints", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/archived")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (init?.method === "POST") {
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 204 });
    });

    await api.accounts.archived();
    await api.accounts.restore("account-id");
    await api.accounts.archive("account-id");

    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).pathname).toBe("/api/v1/accounts/archived");
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "POST" });
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).pathname).toBe("/api/v1/accounts/account-id/restore");
    expect(fetchMock.mock.calls[2]?.[1]).toMatchObject({ method: "DELETE" });
    expect(new URL(String(fetchMock.mock.calls[2]?.[0])).pathname).toBe("/api/v1/accounts/account-id");
  });

  it("supports the disconnected imported data summary and purge", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const body = init?.method === "DELETE"
        ? { account_count: 2, transaction_count: 12, deleted: true }
        : { account_count: 2, transaction_count: 12 };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    await expect(api.accounts.disconnectedImportedDataSummary()).resolves.toMatchObject({ account_count: 2 });
    await expect(api.accounts.permanentlyDeleteDisconnectedImportedData()).resolves.toMatchObject({ deleted: true });
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBeUndefined();
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: "DELETE" });
  });
});
