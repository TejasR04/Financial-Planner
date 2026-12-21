"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api-client";

import { AccountEntry, EntryError, entryFormClass, entryInputClass } from "@/components/account-entry";

export default function ForgotPasswordPage() {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setError(null);
    setSubmitting(true);
    try {
      await api.auth.requestPasswordReset(String(fields.get("email")));
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't request a password reset.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AccountEntry title="Reset your password">
      <form method="post" onSubmit={handleSubmit} className={entryFormClass}>
        {sent ? (
          <p className="text-[13px] leading-relaxed text-muted-foreground" role="status">
            If an account exists for that email, we&apos;ve sent reset instructions.
          </p>
        ) : (
          <>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              Enter your email and we&apos;ll send you a secure reset link.
            </p>
            <div>
              <label htmlFor="email" className="text-[13px] font-medium text-foreground">Email</label>
              <input
                id="email"
                type="email"
                required
                name="email"
                autoComplete="email"
                className={`${entryInputClass} mt-1.5`}
                placeholder="you@example.com"
              />
            </div>
            {error && <EntryError message={error} />}
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Sending…" : "Send reset link"}
            </Button>
          </>
        )}
      </form>
      <p className="mt-4 text-center text-[13px] text-muted-foreground">
        <Link href="/login" className="font-medium text-primary hover:underline">Back to sign in</Link>
      </p>
    </AccountEntry>
  );
}
