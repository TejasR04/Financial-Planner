"use client";

import { useSyncExternalStore } from "react";
import { formatCurrency } from "@/lib/data";

const preference = "meridian-hide-amounts";
const changeEvent = "meridian-visibility-change";
let inMemory: boolean | undefined;
export const HIDDEN_AMOUNT = "••••";

function getHidden() {
  if (typeof window === "undefined") return false;
  try {
    return inMemory ?? window.sessionStorage.getItem(preference) === "1";
  } catch {
    return inMemory ?? false;
  }
}

function subscribe(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}

export function useAmountsHidden() {
  return useSyncExternalStore(subscribe, getHidden, () => false);
}

export function setAmountsHidden(hidden: boolean) {
  try {
    window.sessionStorage.setItem(preference, hidden ? "1" : "0");
    inMemory = undefined;
  } catch {
    // Private storage may be disabled. Still honor the toggle for this tab.
    inMemory = hidden;
  }
  window.dispatchEvent(new Event(changeEvent));
}

const maskCurrency = () => HIDDEN_AMOUNT;

export function useCurrencyFormatter(): typeof formatCurrency {
  return useAmountsHidden() ? maskCurrency : formatCurrency;
}

export function confirmVisibleExport() {
  return !getHidden() || window.confirm("Amounts are hidden on screen. Export a file containing the actual amounts?");
}
