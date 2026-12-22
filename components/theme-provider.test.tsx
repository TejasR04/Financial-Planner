import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeProvider, useTheme } from "./theme-provider";

function Toggle() {
  const { theme, toggle } = useTheme();
  return <button onClick={toggle}>{theme}</button>;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.classList.remove("dark");
});

it("renders and toggles themes when browser storage is denied", () => {
  const denied = () => { throw new DOMException("Storage blocked", "SecurityError"); };
  vi.stubGlobal("localStorage", { getItem: denied, setItem: denied });
  render(<ThemeProvider><Toggle /></ThemeProvider>);
  fireEvent.click(screen.getByRole("button", { name: "light" }));
  expect(document.documentElement).toHaveClass("dark");
  fireEvent.click(screen.getByRole("button", { name: "dark" }));
  expect(document.documentElement).not.toHaveClass("dark");
});
