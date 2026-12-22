import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MeriChatDock } from "./meri-chat-dock";
import { useMeriChat, MeriChatProvider } from "./meri-chat-context";
import { AskMeriButton } from "./ask-meri-button";
import { setAmountsHidden } from "@/lib/visibility";

const { chatStream, auth } = vi.hoisted(() => ({ chatStream: vi.fn(), auth: { isDemo: false } }));
vi.mock("@/lib/api-client", () => ({ api: { agent: { conversations: async () => [], chatStream } } }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => auth }));

function EmbeddedChat() {
  const { input, setInput, popupOpen } = useMeriChat();
  return popupOpen ? null : <input aria-label="Embedded draft" value={input} onChange={(event) => setInput(event.target.value)} />;
}

afterEach(() => {
  cleanup();
  auth.isDemo = false;
  chatStream.mockClear();
  setAmountsHidden(false);
});

it("preserves the same draft while switching between embedded and docked chat", async () => {
  render(<MeriChatProvider><EmbeddedChat /><MeriChatDock /></MeriChatProvider>);
  fireEvent.change(screen.getByRole("textbox", { name: "Embedded draft" }), { target: { value: "Review my plan" } });
  fireEvent.click(screen.getByRole("button", { name: "Open Meri chat" }));

  const composer = screen.getByRole("textbox", { name: "Message Meri" });
  expect(composer).toHaveValue("Review my plan");
  fireEvent.click(screen.getByRole("button", { name: /Move Meri from right/ }));
  expect(screen.getByRole("dialog", { name: "Meri chat" })).toHaveAttribute("data-position", "center");
  fireEvent.keyDown(composer, { key: "Escape" });
  expect(screen.getByRole("textbox", { name: "Embedded draft" })).toHaveValue("Review my plan");
  expect(await screen.findByRole("button", { name: "Open Meri chat" })).toBeInTheDocument();
});

it("opens an editable contextual draft after the originating dialog dismisses", async () => {
  const question = "How does this transaction affect my budget?";
  let openDraft: (() => void) | undefined;
  render(
    <MeriChatProvider>
      <EmbeddedChat />
      <AskMeriButton question={question} beforeOpen={(open) => { openDraft = open; }} />
      <MeriChatDock />
    </MeriChatProvider>,
  );
  fireEvent.change(screen.getByRole("textbox", { name: "Embedded draft" }), { target: { value: "Review my plan" } });
  fireEvent.click(screen.getByRole("button", { name: "Ask Meri" }));
  expect(screen.queryByRole("dialog", { name: "Meri chat" })).toBeNull();
  expect(openDraft).toBeDefined();
  await act(async () => { openDraft?.(); });

  const composer = screen.getByRole("textbox", { name: "Message Meri" });
  expect(composer).toHaveValue(`Review my plan\n\n${question}`);
  expect(chatStream).not.toHaveBeenCalled();
});

it.each(["demo", "hidden amounts", "no chat provider"])("hides contextual drafts with %s", async (mode) => {
  auth.isDemo = mode === "demo";
  setAmountsHidden(mode === "hidden amounts");
  const action = <AskMeriButton question="Review my projections." />;
  await act(async () => {
    render(mode === "no chat provider" ? action : <MeriChatProvider>{action}</MeriChatProvider>);
  });
  expect(screen.queryByRole("button", { name: "Ask Meri" })).toBeNull();
});
