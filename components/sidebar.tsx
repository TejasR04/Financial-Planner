"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, Settings, X } from "lucide-react";
import { MeridianLogo } from "@/components/meridian-logo";
import { MeridianLandscape } from "@/components/meridian-landscape";
import { navGroups } from "@/lib/nav";
import { cn } from "@/lib/utils";
import { useDataGeneration, useUserAccount } from "@/lib/data-provider";
import { useReviewQueue } from "@/lib/review-queue";
import { useAuth } from "@/lib/auth-context";

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const user = useUserAccount();
  const { logout } = useAuth();
  const { rows } = useReviewQueue(useDataGeneration());
  const displayName = user?.fullName.trim() || user?.email || "Account";
  const initials = displayName.split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join("");

  return (
    <aside className={cn(
      "flex h-full shrink-0 flex-col overflow-y-auto border-r border-sidebar-border bg-sidebar",
      onNavigate ? "w-full" : "hidden min-[931px]:flex min-[931px]:w-[193px] min-[1101px]:w-[226px]",
    )}>
      <div className="flex shrink-0 items-center justify-between px-4 pt-6 pb-7 min-[1101px]:px-6 min-[931px]:pb-10">
        {onNavigate && (
          <button type="button" onClick={onNavigate} aria-label="Close navigation" className="order-last grid size-11 place-items-center rounded-md hover:bg-sidebar-accent"><X className="size-5" /></button>
        )}
        <MeridianLogo markClassName="w-[34px]" wordmarkClassName="min-[931px]:max-[1101px]:text-[27px]" />
      </div>
      <nav aria-label="Main" className="shrink-0 space-y-7 px-3.5">
        {navGroups.map(group => (
          <div key={group.label}>
            <p className="mb-2.5 px-3.5 text-[11px] font-medium tracking-[0.1em] text-muted-foreground uppercase">{group.label}</p>
            <ul>
              {group.items.map(({ href, label, icon: Icon }) => {
                const active = pathname === href;
                return (
                  <li key={href}>
                    <Link href={href} onClick={onNavigate} aria-current={active ? "page" : undefined}
                      aria-description={href === "/transactions" && rows?.length ? `${rows.length} awaiting review` : undefined}
                      className={cn(
                        "group relative flex min-h-11 items-center gap-3 rounded-[7px] px-3.5 font-[450] tracking-[-0.02em] transition-colors min-[931px]:max-[1101px]:gap-2 min-[931px]:max-[1101px]:px-2",
                        active
                          ? "bg-sidebar-accent font-[550] text-sidebar-accent-foreground before:absolute before:-left-3.5 before:h-[22px] before:w-[3px] before:rounded-r before:bg-primary"
                          : "text-sidebar-foreground hover:bg-sidebar-accent/65 hover:text-foreground",
                      )}>
                      <Icon className="size-[18px] shrink-0 motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" strokeWidth={1.6} />
                      <span className="min-w-0 flex-1">{label}</span>
                      {href === "/transactions" && rows && rows.length > 0 && (
                        <span aria-hidden="true" title={`${rows.length} awaiting review`} className="font-mono text-xs text-muted-foreground">{rows.length}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <MeridianLandscape />
      <div className="flex shrink-0 items-center gap-2 border-t border-sidebar-border px-3 py-3.5">
        <span className="grid size-[34px] shrink-0 place-items-center rounded-full border border-sidebar-border bg-sidebar-accent text-xs font-semibold text-sidebar-accent-foreground">{initials}</span>
        <div className="min-w-0 flex-1 text-[13px]">
          <div className="truncate font-semibold" title={displayName}>{displayName}</div>
          <span className="block truncate text-xs text-muted-foreground" title={user?.email}>Personal</span>
        </div>
        <div className="flex shrink-0 items-center">
          <Link href="/settings" onClick={onNavigate} aria-current={pathname === "/settings" ? "page" : undefined}
            aria-label="Settings" title="Settings"
            className="grid size-8 place-items-center rounded-md text-sidebar-foreground hover:bg-sidebar-accent aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-primary pointer-coarse:size-11">
            <Settings className="size-[18px]" strokeWidth={1.6} />
          </Link>
          <button type="button" aria-label="Sign out" title="Sign out" onClick={() => void logout().catch(() => undefined)}
            className="grid size-8 place-items-center rounded-md text-sidebar-foreground hover:bg-sidebar-accent pointer-coarse:size-11">
            <LogOut className="size-[17px]" strokeWidth={1.6} />
          </button>
        </div>
      </div>
    </aside>
  );
}
