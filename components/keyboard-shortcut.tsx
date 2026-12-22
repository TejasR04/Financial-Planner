"use client";

import { useEffect, useState } from "react";

export function KeyboardShortcut({ keyName, withAlt = false }: { keyName: string; withAlt?: boolean }) {
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(/Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)), []);
  return (
    <kbd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] leading-4 text-muted-foreground"
      aria-label={`${mac ? "Command" : "Control"}${withAlt ? mac ? " Option" : " Alt" : ""} ${keyName}`}>
      {mac ? "⌘" : "Ctrl"} {withAlt && (mac ? "⌥ " : "Alt ")}{keyName}
    </kbd>
  );
}
