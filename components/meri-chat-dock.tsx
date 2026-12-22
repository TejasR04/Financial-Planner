"use client";

import { Grip, MessageCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { GeminiAssistant } from "@/components/gemini-assistant";
import { useMeriChat } from "@/components/meri-chat-context";
import { useAuth } from "@/lib/auth-context";
import { cn } from "@/lib/utils";

type Position = "left" | "center" | "right";

export function MeriChatDock() {
  const { isDemo } = useAuth();
  const { popupOpen, setPopupOpen, draftFocusRequest } = useMeriChat();
  const [position, setPosition] = useState<Position>("right");
  const [size, setSize] = useState({ width: 480, height: 700 });
  const panelRef = useRef<HTMLDialogElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const gestureCleanup = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!popupOpen || !panel) return;
    const mobile = window.matchMedia?.("(max-width: 639px), (max-height: 480px) and (pointer: coarse)");
    const viewport = window.visualViewport;
    const fit = () => {
      // iOS can move the visual viewport as well as shrink it for the keyboard.
      panel.style.setProperty("--chat-y", (viewport?.offsetTop ?? 0) + "px");
      panel.style.setProperty("--chat-x", (viewport?.offsetLeft ?? 0) + "px");
      panel.style.setProperty("--chat-width", (viewport?.width ?? window.innerWidth) + "px");
      panel.style.setProperty("--chat-height", (viewport?.height ?? window.innerHeight) + "px");
    };
    const update = () => {
      if (panel.open) panel.close?.();
      gestureCleanup.current?.();
      panel.toggleAttribute("data-fullscreen", !!mobile?.matches);
      if (mobile?.matches && panel.showModal) {
        fit();
        panel.showModal();
        panel.focus({ preventScroll: true });
      } else {
        panel.setAttribute("open", "");
      }
    };
    update();
    mobile?.addEventListener("change", update);
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      mobile?.removeEventListener("change", update);
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      if (panel.open) panel.close?.();
    };
  }, [popupOpen]);

  useEffect(() => {
    if (!popupOpen) return;
    const frame = requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel || panel.hasAttribute("data-fullscreen")) return;
      (panel.querySelector<HTMLTextAreaElement>("textarea:not(:disabled)") ?? panel).focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [popupOpen, draftFocusRequest]);

  useEffect(() => () => gestureCleanup.current?.(), [popupOpen]);

  function closePopup() {
    setPopupOpen(false);
    requestAnimationFrame(() => launcherRef.current?.focus());
  }

  function cyclePosition() {
    setPosition((current) => current === "right" ? "center" : current === "center" ? "left" : "right");
  }

  function startMove(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest("a, button, input, textarea"))) return;
    gestureCleanup.current?.();
    const panel = panelRef.current;
    if (!panel || panel.hasAttribute("data-fullscreen")) return;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const bounds = panel.getBoundingClientRect();
    let active = event.pointerType !== "touch";
    let moved = false;
    const hold = event.pointerType === "touch" ? window.setTimeout(() => { active = true; }, 320) : null;
    const cleanup = () => {
      if (hold !== null) window.clearTimeout(hold);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      panel.style.translate = "";
      gestureCleanup.current = null;
    };
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      const dx = next.clientX - startX;
      const dy = next.clientY - startY;
      if (!active) {
        if (Math.hypot(dx, dy) > 8 && hold !== null) window.clearTimeout(hold);
        return;
      }
      moved = moved || Math.hypot(dx, dy) > 8;
      const x = Math.max(-bounds.left, Math.min(dx, window.innerWidth - bounds.right));
      const y = Math.max(-bounds.top, Math.min(dy, window.innerHeight - bounds.bottom));
      panel.style.translate = `${x}px ${y}px`;
    };
    const finish = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      cleanup();
      if (!active || !moved) return;
      const fraction = next.clientX / window.innerWidth;
      setPosition(fraction < 1 / 3 ? "left" : fraction > 2 / 3 ? "right" : "center");
    };
    const cancel = (next: globalThis.PointerEvent) => {
      if (next.pointerId === pointerId) cleanup();
    };
    gestureCleanup.current = cleanup;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
  }

  function startResize(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    gestureCleanup.current?.();
    event.stopPropagation();
    event.preventDefault();
    const panel = panelRef.current;
    if (!panel || panel.hasAttribute("data-fullscreen")) return;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const bounds = panel.getBoundingClientRect();
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      gestureCleanup.current = null;
    };
    const move = (next: globalThis.PointerEvent) => {
      if (next.pointerId !== pointerId) return;
      const direction = position === "right" ? -1 : 1;
      const width = Math.max(Math.min(320, window.innerWidth - 32),
        Math.min(window.innerWidth - 32, bounds.width + direction * (next.clientX - startX)));
      const height = Math.max(Math.min(360, window.innerHeight - 96),
        Math.min(window.innerHeight - 96, bounds.height - (next.clientY - startY)));
      setSize({ width: Math.round(width), height: Math.round(height) });
    };
    const finish = (next: globalThis.PointerEvent) => {
      if (next.pointerId === pointerId) cleanup();
    };
    gestureCleanup.current = cleanup;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const changes: Record<string, [number, number]> = {
      ArrowLeft: [-32, 0], ArrowRight: [32, 0], ArrowUp: [0, 32], ArrowDown: [0, -32],
    };
    const change = changes[event.key];
    if (!change) return;
    event.preventDefault();
    setSize((current) => ({
      width: Math.max(Math.min(320, window.innerWidth - 32), Math.min(window.innerWidth - 32, current.width + change[0])),
      height: Math.max(Math.min(360, window.innerHeight - 96), Math.min(window.innerHeight - 96, current.height + change[1])),
    }));
  }

  if (isDemo) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-40 [body:has([aria-modal=true])_&]:hidden">
      {popupOpen && (
        <dialog ref={panelRef} role="dialog" onCancel={(event) => { event.preventDefault(); closePopup(); }} aria-label="Meri chat" tabIndex={-1} data-position={position}
          onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closePopup(); } }}
          style={{ width: `min(${size.width}px, calc(100vw - 2rem))`, height: `min(${size.height}px, calc(100dvh - 6rem))` }}
          className={cn("meri-panel pointer-events-auto absolute inset-auto bottom-4 m-0 flex max-h-none max-w-none flex-col overflow-visible rounded-xl bg-card text-foreground shadow-2xl outline-none sm:bottom-6",
            position === "left" ? "left-4 sm:left-6" : position === "center" ? "left-1/2 -translate-x-1/2" : "right-4 sm:right-6")}
        >
          <GeminiAssistant popup position={position} onMoveStart={startMove} onCyclePosition={cyclePosition} onClose={closePopup} />
          <div role="button" tabIndex={0} aria-label="Resize Meri chat" title="Drag to resize; arrow keys also work"
            onPointerDown={startResize} onKeyDown={resizeWithKeyboard}
            className={cn("absolute -top-2 flex size-6 touch-none items-center justify-center rounded-md bg-card/90 text-muted-foreground cursor-nwse-resize focus-visible:outline-2 focus-visible:outline-primary",
              position === "right" ? "-left-2" : "-right-2")}>
            <Grip className="size-4" />
          </div>
        </dialog>
      )}
      {!popupOpen && (
        <button ref={launcherRef} type="button" aria-label="Open Meri chat" onClick={() => setPopupOpen(true)}
          aria-haspopup="dialog" className="pointer-events-auto absolute bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 flex min-h-11 items-center gap-2 rounded-full border border-border bg-card px-4 py-2.5 text-sm font-semibold text-primary shadow-md hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:bottom-6 sm:right-6">
          <MessageCircle className="size-5" /> Meri
        </button>
      )}
    </div>
  );
}
