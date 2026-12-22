"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";

import { AccountEntry, EntryError, entryFormClass, entryInputClass } from "@/components/account-entry";

export default function LoginPage() {
  const router = useRouter();
  // Fetch only the route code while the user fills out the form.
  useEffect(() => { router.prefetch("/"); }, [router]);
  const { login, toggleDemo } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError(null);
    setSubmitting(true);
    try {
      await login(String(fields.get("username")), String(fields.get("password")));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AccountEntry title="Sign in" description="Access your financial plan">
      <form
        method="post"
        onSubmit={handleSubmit}
        className={entryFormClass}
      >
        <div>
          <label htmlFor="email" className="text-[13px] font-medium text-foreground">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            name="username"
            autoComplete="username"
            className={`${entryInputClass} mt-1.5`}
            placeholder="you@example.com"
          />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="text-[13px] font-medium text-foreground">
              Password
            </label>
            <Link href="/forgot-password" className="text-[12px] font-medium text-primary hover:underline">
              Forgot password?
            </Link>
          </div>
          <input
            id="password"
            type="password"
            required
            name="password"
            autoComplete="current-password"
            className={`${entryInputClass} mt-1.5`}
          />
        </div>

        {error && (
          <EntryError message={error} />
        )}

        <Button type="submit" className="mt-1 w-full" disabled={submitting}>
          {submitting ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <Button type="button" variant="outline" className="mt-3 w-full" disabled={submitting} onClick={toggleDemo}>Try demo - no sign-in needed</Button>

      <p className="mt-4 text-center text-[13px] text-muted-foreground">
        Don&apos;t have an account?{" "}
        <button
          type="button"
          disabled
          aria-disabled="true"
          title="Registration is closed"
          className="cursor-not-allowed font-medium text-muted-foreground opacity-60"
        >
          Create one
        </button>
      </p>
    </AccountEntry>
  );
}
