"use client";

import {
  Fragment,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowUpRight,
  ChartNoAxesCombined,
  Landmark,
  Wallet,
  CircleAlert,
  History,
  Plus,
  Send,
  Sparkles,
  Trash2,
  ExternalLink,
  MoveHorizontal,
  X,
  Wrench,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { useMeriChat } from "@/components/meri-chat-context";
import { cn } from "@/lib/utils";
import { useAmountsHidden } from "@/lib/visibility";
import Link from "next/link";

const SUGGESTIONS = [
  { label: "Analyze my plan", prompt: "Analyze my current financial plan and identify the three most important things to address.", icon: ChartNoAxesCombined },
  { label: "Retirement readiness", prompt: "Can I retire at my saved target age based on the information in Meridian?", icon: Landmark },
  { label: "Use my surplus", prompt: "How should I use my current monthly surplus?", icon: Wallet },
];

function renderInlineMarkdown(value: string): ReactNode[] {
  return value
    .split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g)
    .map((part, index) => {
      if (part.startsWith("**") && part.endsWith("**")) {
        return (
          <strong key={`${part}-${index}`} className="font-semibold">
            {renderInlineMarkdown(part.slice(2, -2))}
          </strong>
        );
      }
      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={`${part}-${index}`}
            className="rounded bg-muted px-1 py-0.5 font-mono text-[0.92em]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      if (part.startsWith("*") && part.endsWith("*")) {
        return <em key={`${part}-${index}`}>{part.slice(1, -1)}</em>;
      }
      return <Fragment key={`${part}-${index}`}>{part}</Fragment>;
    });
}

function AssistantContent({ content }: { content: string }) {
  return (
    <div className="space-y-2">
      {content.split("\n").map((line, index) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={`space-${index}`} className="h-1" />;
        if (trimmed === "---") {
          return <div key={`rule-${index}`} className="my-2 border-t border-border" />;
        }
        const heading = /^#{1,6}\s+(.+)$/.exec(trimmed);
        if (heading) {
          return (
            <p key={`heading-${index}`} className="pt-1 font-semibold text-foreground">
              {renderInlineMarkdown(heading[1])}
            </p>
          );
        }

        const ordered = /^(\d+)\.\s+(.*)$/.exec(trimmed);
        if (ordered) {
          return (
            <div key={`ordered-${index}`} className="flex gap-2">
              <span className="shrink-0 font-mono text-muted-foreground">{ordered[1]}.</span>
              <p>{renderInlineMarkdown(ordered[2])}</p>
            </div>
          );
        }

        const bullet = /^[*-]\s+(.*)$/.exec(trimmed);
        if (bullet) {
          return (
            <div key={`bullet-${index}`} className="flex gap-2 pl-1">
              <span className="text-muted-foreground">•</span>
              <p>{renderInlineMarkdown(bullet[1])}</p>
            </div>
          );
        }

        return <p key={`line-${index}`}>{renderInlineMarkdown(trimmed)}</p>;
      })}
    </div>
  );
}

type PopupPosition = "left" | "center" | "right";

function LiveGeminiAssistant({ popup = false, onMoveStart, onCyclePosition, onClose, position }: {
  popup?: boolean;
  onMoveStart?: (event: PointerEvent<HTMLDivElement>) => void;
  onCyclePosition?: () => void;
  onClose?: () => void;
  position?: PopupPosition;
}) {
  const { messages, conversations, activeConversationId, input, setInput, loadingHistory,
    loadingConversation, sending, progress, error, confirmClear, setConfirmClear, showHistory, setShowHistory,
    setPopupOpen, openConversation, startNewChat, sendMessage, clearConversation, deleteConversation } = useMeriChat();
  const scrollRef = useRef<HTMLDivElement>(null);
  const hidden = useAmountsHidden();
  const [deleteId, setDeleteId] = useState<string>();
  const busy = sending || loadingHistory || loadingConversation;

  function returnToInsights() {
    setPopupOpen(false);
    requestAnimationFrame(() => document.getElementById("meri")?.scrollIntoView({ block: "start" }));
  }

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    if (typeof container.scrollTo === "function") {
      container.scrollTo({ top: container.scrollHeight, behavior: "smooth" });
    } else {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages, sending]);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!hidden && !busy) void sendMessage(input);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!hidden && !busy) void sendMessage(input);
    }
  }

  return (
    <section className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card", popup && "h-full")}>
      <div
        onPointerDown={popup ? onMoveStart : undefined}
        onContextMenu={popup ? (event) => event.preventDefault() : undefined}
        className={cn("flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-border px-3 py-2 sm:px-4", popup && "sm:cursor-grab sm:touch-none sm:select-none")}
      >
        <div className="flex min-w-0 items-center gap-2.5 py-1">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Sparkles aria-hidden="true" className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base leading-tight font-semibold tracking-tight text-foreground">Meri</h2>
            <p className={cn("text-xs leading-tight text-muted-foreground", popup && "max-sm:sr-only")}>Gemini-powered financial guide</p>
          </div>
        </div>
        <div className="ml-auto flex items-center">
          <Button
            size="icon"
            variant="ghost"
            className="size-10"
            aria-expanded={showHistory}
            aria-label={conversations.length ? `History (${conversations.length})` : "History"}
            title="History"
            onClick={() => setShowHistory((current) => !current)}
          >
            <History />
          </Button>
          <Button size="icon" variant="ghost" className="size-10" onClick={startNewChat} disabled={busy} aria-label="New chat" title="New chat">
            <Plus />
          </Button>
          {messages.length > 0 && (
            <Button size="icon" variant="ghost" className="size-10" disabled={busy} onClick={() => setConfirmClear(true)} aria-label="Delete chat" title="Delete chat">
              <Trash2 />
            </Button>
          )}
          {popup ? (
            <>
              <Button size="icon" variant="ghost" className="hidden size-10 sm:inline-flex" onClick={onCyclePosition} aria-label={`Move Meri from ${position ?? "right"} to another side`} title="Drag the header or click to change position">
                <MoveHorizontal />
              </Button>
              <Link href="/insights#meri" onClick={returnToInsights} aria-label="Return to Insights" title="Return to Insights" className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                <ChartNoAxesCombined aria-hidden="true" className="size-4" />
              </Link>
              <Button size="icon" variant="ghost" className="size-10" onClick={onClose} aria-label="Close Meri popup" title="Close Meri popup"><X /></Button>
            </>
          ) : (
            <Button size="icon" variant="ghost" className="size-10" onClick={() => setPopupOpen(true)} aria-label="Open Meri as popup" title="Pop out"><ExternalLink /></Button>
          )}
        </div>
      </div>

      {confirmClear && messages.length > 0 && (
        <div className="flex shrink-0 items-center justify-end gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
          <span className="mr-auto text-xs text-foreground">Delete this chat?</span>
          <Button size="default" variant="ghost" onClick={() => setConfirmClear(false)}>Cancel</Button>
          <Button size="default" variant="destructive" disabled={busy} onClick={() => void clearConversation()}>Delete</Button>
        </div>
      )}

      {showHistory && (
        <div className="shrink-0 border-b border-border bg-muted/35 px-3 py-2 sm:px-4">
          <p className="mb-2 text-xs font-semibold text-foreground">Previous chats</p>
          {conversations.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted-foreground">No previous chats yet.</p>
          ) : (
            <div className="max-h-[min(13rem,30dvh)] space-y-1 overflow-y-auto overscroll-contain">
              {conversations.map((conversation) => (
                <div
                  key={conversation.id}
                  className={cn(
                    "flex items-center gap-2 rounded-md border px-2 py-1.5",
                    conversation.id === activeConversationId
                      ? "border-primary/35 bg-primary/5"
                      : "border-transparent hover:bg-accent",
                  )}
                >
                  <button
                    type="button"
                    className="min-h-10 min-w-0 flex-1 text-left"
                    disabled={busy}
                    onClick={() => { setDeleteId(undefined); void openConversation(conversation.id); }}
                  >
                    <span className="block truncate text-xs font-medium text-foreground">
                      {hidden ? "Conversation" : conversation.title}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      {new Date(conversation.updated_at).toLocaleDateString()} · {conversation.message_count} messages
                    </span>
                  </button>
                  {deleteId === conversation.id ? (
                    <div className="flex gap-1">
                      <Button type="button" size="xs" variant="ghost" onClick={() => setDeleteId(undefined)}>Cancel</Button>
                      <Button type="button" size="xs" variant="destructive" disabled={busy} onClick={() => {
                        setDeleteId(undefined);
                        void deleteConversation(conversation.id);
                      }}>Delete</Button>
                    </div>
                  ) : (
                    <Button type="button" size="icon" className="size-10" variant="ghost" disabled={busy}
                      aria-label={hidden ? "Delete conversation" : `Delete ${conversation.title}`}
                      onClick={() => setDeleteId(conversation.id)}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div ref={scrollRef} className={cn("overflow-y-auto overscroll-contain bg-muted/25 p-3 sm:p-4", popup ? "min-h-0 flex-1" : "min-h-64 max-h-[460px]")}>
        {loadingHistory || loadingConversation ? (
          <div className="flex min-h-48 items-center justify-center text-[13px] text-muted-foreground">
            Loading chat…
          </div>
        ) : hidden ? (
          <div className="space-y-3 py-6 text-sm text-muted-foreground">
            <p>Messages are hidden while balance visibility is off.</p>
            {sending && <p role="status">Meri is working…</p>}
          </div>
        ) : messages.length === 0 ? (
          <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center py-5 text-center sm:py-7">
            <span className="flex size-11 items-center justify-center rounded-xl border border-primary/15 bg-primary/10 text-primary">
              <Sparkles aria-hidden="true" className="size-5" />
            </span>
            <h3 className="mt-3 text-lg font-semibold tracking-tight text-foreground">Ask about your actual financial plan</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              Explore your cash flow, budget, or retirement projections.
            </p>
            <div className={cn("mt-5 grid w-full max-w-xs gap-2", !popup && "lg:max-w-none lg:grid-cols-3")}>
              {SUGGESTIONS.map(({ label, prompt, icon: Icon }) => (
                <button
                  key={label}
                  type="button"
                  disabled={busy}
                  onClick={() => void sendMessage(prompt)}
                  className="group flex min-h-11 items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm font-medium text-foreground transition-colors hover:border-primary/35 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50"
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
                  <span className="flex-1">{label}</span>
                  <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-4">
            {messages.map((message) => {
              const assistant = message.role === "assistant";
              return (
                <div
                  key={message.id}
                  className={cn("flex gap-2.5", !assistant && "flex-row-reverse")}
                >
                  {assistant && (
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Sparkles aria-hidden="true" className="size-3.5" />
                    </span>
                  )}
                  <div
                    className={cn(
                      "min-w-0 rounded-xl px-3 py-2.5 text-sm leading-relaxed wrap-anywhere",
                      assistant
                        ? "max-w-full rounded-tl-sm border border-border bg-card text-foreground"
                        : "max-w-[88%] rounded-tr-sm bg-primary text-primary-foreground",
                    )}
                  >
                    {assistant ? (
                      <AssistantContent content={message.content} />
                    ) : (
                      <p className="whitespace-pre-wrap">{message.content}</p>
                    )}
                    {assistant && message.tools && message.tools.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-border pt-2">
                        {message.tools.map((tool, index) => (
                          <span
                            key={`${tool.tool}-${index}`}
                            className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                          >
                            <Wrench className="size-2.5" />
                            {tool.tool}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-primary">
                  <Sparkles aria-hidden="true" className="size-3.5" />
                </span>
                <div role="status" aria-live="polite" className="rounded-xl rounded-tl-sm border border-border bg-background px-3.5 py-2.5 text-[13px] text-muted-foreground">
                  <span>{progress}</span>
                  <span aria-hidden="true" className="ml-1 inline-flex gap-0.5">
                    <span className="animate-pulse [animation-delay:0ms]">.</span>
                    <span className="animate-pulse [animation-delay:200ms]">.</span>
                    <span className="animate-pulse [animation-delay:400ms]">.</span>
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="mx-4 mb-3 flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>{hidden ? "Meri encountered an error. Try again." : error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="shrink-0 border-t border-border bg-card p-3 sm:px-4">
        <div className="mx-auto flex max-w-2xl items-end gap-2 rounded-xl border border-input bg-background p-1.5 focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10">
          <textarea
            aria-label="Message Meri"
            value={hidden ? "" : input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask Meri about your finances…"
            rows={1}
            maxLength={4000}
            disabled={hidden || busy}
            className="field-sizing-content max-h-28 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm"
          />
          <Button
            type="submit"
            size="icon"
            className="size-10"
            disabled={hidden || busy || !input.trim()}
            aria-label="Send message"
          >
            <Send />
          </Button>
        </div>
        <p className="mx-auto mt-2 max-w-2xl px-1 text-xs leading-snug text-muted-foreground">
          Gemini receives your question and financial summaries. Keep bank credentials and account numbers out of chat.
        </p>
      </form>
    </section>
  );
}

export function GeminiAssistant({ popup = false, onMoveStart, onCyclePosition, onClose, position }: {
  popup?: boolean;
  onMoveStart?: (event: PointerEvent<HTMLDivElement>) => void;
  onCyclePosition?: () => void;
  onClose?: () => void;
  position?: PopupPosition;
}) {
  const { isDemo } = useAuth();
  return isDemo ? <div className="border-t border-border py-4 text-sm text-muted-foreground">Meri is disabled in demo mode.</div> : <LiveGeminiAssistant popup={popup} onMoveStart={onMoveStart} onCyclePosition={onCyclePosition} onClose={onClose} position={position} />;
}
