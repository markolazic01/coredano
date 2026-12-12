// The colour theme: light for everyone by default (the OS setting is ignored, the owner's
// decision of 13 Dec); dark only when chosen with the header toggle. The choice lives in
// localStorage, and index.html applies it before first paint so there is no flash.
import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
export const THEME_KEY = "yl-theme";

/** The saved choice; anything else (nothing saved, storage blocked) is light. */
export function savedTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

/** Puts the theme on <html>: tokens.css switches on data-theme, the browser on color-scheme. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

const listeners = new Set<() => void>();

/** Applies and saves the choice, and tells every toggle on the page. */
export function setTheme(theme: Theme): void {
  applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // storage blocked (private mode): the choice lasts for this page only
  }
  listeners.forEach((l) => {
    l();
  });
}

const current = (): Theme =>
  document.documentElement.dataset.theme === "dark" ? "dark" : "light";

/** The theme in force, and a function to flip it. */
export function useTheme(): [Theme, () => void] {
  const theme = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    current,
    () => "light" as const,
  );
  return [
    theme,
    () => {
      setTheme(theme === "dark" ? "light" : "dark");
    },
  ];
}
