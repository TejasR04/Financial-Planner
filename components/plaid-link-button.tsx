"use client";

import { useAuth } from "@/lib/auth-context";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePlaidLink } from "react-plaid-link";
import { Loader2, Plus } from "lucide-react";

import { Button, type buttonVariants } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api-client";
import { useDataRefresh } from "@/lib/data-provider";
import type { VariantProps } from "class-variance-authority";

type Status = "idle" | "fetching_token" | "linking" | "error";

type Props = {
  label?: string;
  className?: string;
  onLinked?: () => void;
  institutionId?: string;
  autoOpen?: boolean;
  compactOnMobile?: boolean;
} & VariantProps<typeof buttonVariants>;

/**
 * Drop-in replacement for the old no-op "Link account" button.
 *
 * Security note: this component only ever handles two short-lived,
 * single-purpose values — a `link_token` (scoped to this user, expires in
 * minutes, can't read any data on its own) and a one-time `public_token`
 * (single-use, expires in ~30 min). The actual Plaid `access_token` is
 * created and stored server-side and never sent to the browser.
 */
export function PlaidLinkButton(props: Props) {
  const { isDemo } = useAuth();
  if (!isDemo) return <LivePlaidLinkButton {...props} />;
  // Keep the third-party SDK unmounted in the offline demo.
  return <Button disabled variant={props.variant} size={props.size} className={props.className}
    title="Bank connections are disabled in demo mode" aria-label={props.label ?? "Link account"}>
    <Plus /><span className={props.compactOnMobile ? "hidden md:inline" : undefined}>{props.label ?? "Link account"}</span>
  </Button>;
}

function LivePlaidLinkButton({
  label = "Link account",
  className,
  onLinked,
  institutionId,
  autoOpen = false,
  compactOnMobile = false,
  variant,
  size,
}: Props) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const refresh = useDataRefresh();
  const autoOpenHandled = useRef(false);

  const onSuccess = useCallback(
    async (publicToken: string) => {
      setStatus("linking");
      setErrorMessage(null);
      try {
        if (institutionId) {
          // Update-mode Link keeps the existing Item/access token. Its
          // public token must not be exchanged as though it were a new Item.
          const syncResult = await api.plaid.refresh();
          const failedInstitution = syncResult.data.find(
            (institution) => institution.institution_id === institutionId && institution.error,
          );
          if (failedInstitution?.error) {
            throw new ApiError(502, failedInstitution.error);
          }
        } else {
          await api.plaid.exchangePublicToken(publicToken);
        }
        refresh();
        onLinked?.();
        setStatus("idle");
      } catch (err) {
        setErrorMessage(
          err instanceof ApiError ? err.message : "Couldn't finish linking that account. Try again.",
        );
        setStatus("error");
      } finally {
        setLinkToken(null);
      }
    },
    [institutionId, refresh, onLinked],
  );

  const onExit = useCallback(() => {
    setLinkToken(null);
    setStatus((current) => (current === "linking" ? current : "idle"));
  }, []);

  const { open, ready } = usePlaidLink({
    token: linkToken ?? "",
    onSuccess,
    onExit,
  });

  // Plaid Link needs a render cycle after the token is set before `ready`
  // flips true; open it as soon as it does rather than making the user
  // click twice.
  useEffect(() => {
    if (linkToken && ready) {
      open();
    }
  }, [linkToken, ready, open]);

  const handleClick = useCallback(async () => {
    setErrorMessage(null);
    setStatus("fetching_token");
    try {
      const { link_token } = await api.plaid.createLinkToken(institutionId);
      setLinkToken(link_token);
      setStatus("idle");
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : "Couldn't start account linking. Try again.",
      );
      setStatus("error");
    }
  }, [institutionId]);

  useEffect(() => {
    if (autoOpen && !autoOpenHandled.current) {
      autoOpenHandled.current = true;
      void handleClick();
    }
  }, [autoOpen, handleClick]);

  const busy = status === "fetching_token" || status === "linking";

  return (
    <div className="relative inline-block">
      <Button variant={variant} size={size} className={className} onClick={handleClick} disabled={busy} aria-label={label}>
        {busy ? <Loader2 className="animate-spin" /> : <Plus />}
        <span className={compactOnMobile ? "hidden md:inline" : undefined}>{label}</span>
      </Button>
      {errorMessage && (
        <p className="absolute right-0 top-full z-50 mt-1.5 w-56 rounded-md border border-destructive/30 bg-background p-2 text-xs text-destructive shadow-md">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
