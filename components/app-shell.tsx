"use client";

import { useAuth } from "@/lib/auth-context";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ThemeProvider } from "@/components/theme-provider";
import { Sidebar } from "@/components/sidebar";
import { Topbar } from "@/components/topbar";
import { CommandPalette } from "@/components/command-palette";
import { useDataError } from "@/lib/data-provider";
import { DialogShell } from "@/components/ui/dialog-shell";
import { MeriChatProvider } from "@/components/meri-chat-context";
import { MeriChatDock } from "@/components/meri-chat-dock";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { isDemo } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const dataError = useDataError();
  const pathname = usePathname();
  const scrollArea = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (scrollArea.current) scrollArea.current.scrollTop = 0;
  }, [pathname]);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 931px)");
    const closeOnDesktop = () => { if (media.matches) setMobileOpen(false); };
    media.addEventListener("change", closeOnDesktop);
    return () => media.removeEventListener("change", closeOnDesktop);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mac = /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const modifier = mac ? e.metaKey : e.ctrlKey;
      if (modifier && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        // Opening search would unmount an active transaction editor and lose its draft.
        if (!commandOpen && !mobileOpen && document.querySelector('[aria-modal="true"]')) return;
        setMobileOpen(false);
        setCommandOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [commandOpen, mobileOpen]);

  return (
    <ThemeProvider>
      <MeriChatProvider>
        <div className="flex h-dvh overflow-hidden bg-background text-foreground" inert={mobileOpen || commandOpen}>
          <div className={collapsed ? "hidden" : "contents"}><Sidebar /></div>
          <main ref={scrollArea} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <div className="meridian-surface">
              <Topbar
                collapsed={collapsed}
                onToggleSidebar={() => setCollapsed(value => !value)}
                onOpenCommand={() => setCommandOpen(true)}
                onOpenNavigation={() => setMobileOpen(true)}
              />
              {isDemo && <div role="status" className="border-b border-border py-2 text-xs leading-5 text-muted-foreground">Demo mode. Sample data resets on exit or reload. Projections are illustrative. Meri and bank links are off.</div>}
              {dataError && (
                <div role="alert" className="border-b border-warning/30 bg-warning/10 px-5 py-2 text-xs text-foreground">
                  {dataError}
                </div>
              )}
              {children}
            </div>
          </main>
        </div>
        {mobileOpen && (
          <DialogShell ariaLabel="Navigation" onClose={() => setMobileOpen(false)}
            overlayClassName="justify-start p-0"
            panelClassName="h-dvh max-h-dvh w-[min(280px,85vw)] rounded-none border-0">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </DialogShell>
        )}
        <CommandPalette open={commandOpen} onOpenChange={setCommandOpen} />
        <div className="contents" inert={mobileOpen || commandOpen}><MeriChatDock /></div>
      </MeriChatProvider>
    </ThemeProvider>
  );
}
