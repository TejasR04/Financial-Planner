import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MeriChatDock } from "./meri-chat-dock";
import { useMeriChat, MeriChatProvider } from "./meri-chat-context";

vi.mock("@/lib/api-client", () => ({ api: { agent: { conversations: async () => [] } } }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ isDemo: false }) }));

function EmbeddedChat() {
  const { input, setInput, popupOpen } = useMeriChat();
  return popupOpen ? null : <input aria-label="Embedded draft" value={input} onChange={(event) => setInput(event.target.value)} />;
}

afterEach(cleanup);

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
