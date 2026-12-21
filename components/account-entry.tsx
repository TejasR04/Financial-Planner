"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { MeridianLogo } from "@/components/meridian-logo";
import { cn } from "@/lib/utils";

export const entryInputClass =
  "h-10 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:border-ring focus:ring-2 focus:ring-ring/20";
export const entryFormClass = "flex flex-col gap-4 border-t border-border pt-6";

export function AccountEntry({ title, description, wide, children }: {
  title: string;
  description?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto grid min-h-dvh w-full place-items-center px-5 py-10">
      <div className={cn("w-full max-w-sm", wide && "max-w-lg")}>
        <header className="mb-6 space-y-3">
          <MeridianLogo />
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </header>
        {children}
      </div>
    </main>
  );
}

export function EntryError({ message }: { message: string }) {
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { errorRef.current?.focus(); }, [message]);
  return <p ref={errorRef} tabIndex={-1} role="alert" className="rounded-md border border-destructive/25 px-3 py-2 text-sm text-destructive">{message}</p>;
}
