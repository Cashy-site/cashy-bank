import { useEffect, useState } from "react";

/**
 * Day/night theme. Follows the system setting until the user picks one with the ☀/☾ toggle;
 * the choice is saved in localStorage (wrapped in try/catch: storage can be blocked or full).
 * public/theme-boot.js applies a saved choice before first paint, so there's no flash.
 */
export type Theme = "day" | "night";

const KEY = "based-bank:theme";

function saved(): Theme | null {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === "day" || v === "night" ? v : null;
  } catch {
    return null;
  }
}

function save(t: Theme) {
  try {
    window.localStorage.setItem(KEY, t);
  } catch {
    // Storage unavailable: the choice lasts for this visit only.
  }
}

const systemQuery = () => window.matchMedia?.("(prefers-color-scheme: dark)");
const system = (): Theme => (systemQuery()?.matches ? "night" : "day");

function apply(t: Theme) {
  document.documentElement.dataset.theme = t;
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((m) => m.setAttribute("content", t === "night" ? "#0A0B0D" : "#FFFFFF"));
}

export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => saved() ?? system());

  useEffect(() => apply(theme), [theme]);

  // Without a saved choice, keep following the system setting live.
  useEffect(() => {
    const q = systemQuery();
    if (!q) return;
    const onChange = () => {
      if (!saved()) setTheme(system());
    };
    q.addEventListener("change", onChange);
    return () => q.removeEventListener("change", onChange);
  }, []);

  const toggle = () =>
    setTheme((t) => {
      const next: Theme = t === "night" ? "day" : "night";
      save(next);
      return next;
    });

  return [theme, toggle];
}
