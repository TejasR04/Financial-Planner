"use client";

import { MessageCircle } from "lucide-react";
import { useOptionalMeriChat } from "@/components/meri-chat-context";
import { Button } from "@/components/ui/button";
import { useAmountsHidden } from "@/lib/visibility";

export function AskMeriButton({ question, className, disabled, beforeOpen }: {
  question: string;
  className?: string;
  disabled?: boolean;
  beforeOpen?: (openDraft: () => void) => void;
}) {
  const chat = useOptionalMeriChat();
  const hidden = useAmountsHidden();
  if (!chat || chat.isDemo || hidden) return null;

  return (
    <Button type="button" variant="outline" size="sm" className={className}
      disabled={disabled || chat.sending || chat.loadingConversation}
      onClick={() => {
        const openDraft = () => chat.openDraft(question);
        if (beforeOpen) beforeOpen(openDraft);
        else openDraft();
      }}>
      <MessageCircle aria-hidden="true" />
      Ask Meri
    </Button>
  );
}
