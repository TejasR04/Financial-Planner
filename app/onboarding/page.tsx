"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api, ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";

import { AccountEntry, EntryError, entryFormClass, entryInputClass } from "@/components/account-entry";

export default function OnboardingPage() {
  const { status, isDemo } = useAuth();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const [fullName, setFullName] = useState("");
  const [dob, setDob] = useState("");
  const [retirementAge, setRetirementAge] = useState(65);
  const [equityAllocation, setEquityAllocation] = useState(60);
  const [withdrawalRate, setWithdrawalRate] = useState(4);
  const [includeSS, setIncludeSS] = useState(true);

  useEffect(() => {
    if (isDemo) {
      router.replace("/");
      return;
    }
    if (status === "unauthenticated") {
      router.replace("/login");
      return;
    }
    if (status !== "authenticated") return;

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    (async () => {
      try {
        const [user, profile] = await Promise.all([
          api.users.me(),
          api.users.planningProfile(),
        ]);
        if (cancelled) return;
        setFullName(user.full_name);
        setDob(user.date_of_birth ?? "");
        setRetirementAge(profile.target_retirement_age);
        setEquityAllocation(Math.round(parseFloat(profile.target_equity_allocation) * 100));
        setWithdrawalRate(Math.round(parseFloat(profile.default_withdrawal_rate) * 1000) / 10);
        setIncludeSS(profile.include_social_security);
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof ApiError ? err.message : "Couldn't load your profile details.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [status, isDemo, router, loadAttempt]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const [aboutResult, planningResult] = await Promise.allSettled([
      api.users.updateMe({
        full_name: fullName,
        base_currency: "USD",
        date_of_birth: dob || undefined,
      }),
      api.users.updatePlanningProfile({
        target_retirement_age: retirementAge,
        target_equity_allocation: String(equityAllocation / 100),
        default_withdrawal_rate: String(withdrawalRate / 100),
        include_social_security: includeSS,
      }),
    ]);

    if (aboutResult.status === "fulfilled" && planningResult.status === "fulfilled") {
      router.push("/");
      return;
    }

    const describeFailure = (result: PromiseSettledResult<unknown>) =>
      result.status === "rejected"
        ? result.reason instanceof ApiError
          ? result.reason.message
          : "request failed"
        : null;
    const failures = [
      aboutResult.status === "fulfilled"
        ? "About you saved"
        : `About you couldn't be saved (${describeFailure(aboutResult)})`,
      planningResult.status === "fulfilled"
        ? "retirement plan saved"
        : `retirement plan couldn't be saved (${describeFailure(planningResult)})`,
    ];
    setError(`${failures.join("; ")}. You can retry Save and continue safely.`);
    setSaving(false);
  }

  if (isDemo || status !== "authenticated" || loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <p className="text-[13px] text-muted-foreground">Loading…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <AccountEntry title="Set up your plan" wide>
        <EntryError message={loadError} />
        <Button className="mt-3" variant="outline" size="sm" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
          Retry
        </Button>
      </AccountEntry>
    );
  }

  return (
    <AccountEntry title="Set up your plan" description="Enter the details used in your retirement projections. You can update them in Settings." wide>
      <form
        method="post"
        onSubmit={handleSubmit}
        className={entryFormClass}
      >
        <div>
          <h2 className="mb-3 text-sm font-semibold">
            About you
          </h2>
          <div className="flex flex-col gap-3">
            <div>
              <label htmlFor="full-name" className="text-[13px] text-foreground">Full name</label>
              <input id="full-name" name="full_name" autoComplete="name"
                className={`${entryInputClass} mt-1.5`}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="date-of-birth" className="text-[13px] text-foreground">Date of birth</label>
                <input id="date-of-birth" name="date_of_birth" autoComplete="bday"
                  className={`${entryInputClass} mt-1.5`}
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  required
                />
              </div>
              <div>
                <label htmlFor="base-currency" className="text-[13px] text-foreground">Base currency</label>
                <input id="base-currency"
                  className={`${entryInputClass} mt-1.5`}
                  value="USD — US Dollar"
                  disabled
                />
              </div>
            </div>
          </div>
        </div>

        <div>
          <h2 className="mb-3 text-sm font-semibold">
            Retirement plan
          </h2>
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="retirement-age" className="text-[13px] text-foreground">Target retirement age</label>
                <input id="retirement-age"
                  className={`${entryInputClass} mt-1.5`}
                  type="number"
                  value={retirementAge}
                  onChange={(e) => setRetirementAge(Number(e.target.value))}
                  min={30}
                  max={90}
                />
              </div>
              <div>
                <label htmlFor="equity-allocation" className="text-[13px] text-foreground">Target equity %</label>
                <div className="relative"><input id="equity-allocation" className={`${entryInputClass} mt-1.5 pr-7`} type="number" inputMode="decimal" value={equityAllocation} onChange={(e) => setEquityAllocation(Number(e.target.value))} min={0} max={100} /><span className="pointer-events-none absolute bottom-2 right-2.5 text-[13px] text-muted-foreground">%</span></div>
              </div>
            </div>
            <div className="grid grid-cols-2 items-end gap-3">
              <div>
                <label htmlFor="withdrawal-rate" className="text-[13px] text-foreground">Withdrawal rate %</label>
                <div className="relative"><input id="withdrawal-rate" className={`${entryInputClass} mt-1.5 pr-7`} type="number" inputMode="decimal" step="0.1" value={withdrawalRate} onChange={(e) => setWithdrawalRate(Number(e.target.value))} /><span className="pointer-events-none absolute bottom-2 right-2.5 text-[13px] text-muted-foreground">%</span></div>
              </div>
              <label className="flex h-9 items-center gap-2 text-[13px] text-foreground">
                <input
                  type="checkbox"
                  checked={includeSS}
                  onChange={(e) => setIncludeSS(e.target.checked)}
                  className="size-4 rounded border-border"
                />
                Include Social Security
              </label>
              <p className="text-[11px] text-muted-foreground sm:col-span-2">Saved for future planning. Social Security benefits are not yet included in projection results.</p>
            </div>
          </div>
        </div>

        {error && (
          <EntryError message={error} />
        )}

        <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => router.push("/")}
            disabled={saving}
          >
            Skip for now
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? "Saving…" : "Save and continue"}
          </Button>
        </div>
      </form>
    </AccountEntry>
  );
}
