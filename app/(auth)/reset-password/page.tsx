"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api-client";

import { AccountEntry, EntryError, entryFormClass, entryInputClass } from "@/components/account-entry";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") ?? "");
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password"));
    setError(null);
    if (!token) {
      setError("This password-reset link is invalid or has expired.");
      return;
    }
    if (password !== fields.get("password_confirmation")) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await api.auth.confirmPasswordReset(token, password);
      setComplete(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reset your password.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AccountEntry title="Choose a new password">
      <form method="post" onSubmit={handleSubmit} className={entryFormClass}>
        {complete ? (
          <p className="text-[13px] leading-relaxed text-muted-foreground" role="status">
            Your password has been reset. You can now sign in with it.
          </p>
        ) : (
          <>
            <div>
              <label htmlFor="password" className="text-[13px] font-medium text-foreground">New password</label>
              <input
                id="password"
                name="password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                className={`${entryInputClass} mt-1.5`}
              />
            </div>
            <div>
              <label htmlFor="confirmation" className="text-[13px] font-medium text-foreground">Confirm new password</label>
              <input
                id="confirmation"
                name="password_confirmation"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                className={`${entryInputClass} mt-1.5`}
              />
            </div>
            {error && <EntryError message={error} />}
            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? "Resetting…" : "Reset password"}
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
