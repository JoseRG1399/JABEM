import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Chart as ChartJS } from "chart.js";

export type ThemeMode = "light" | "dark" | "system";
export type Accent = "green" | "blue" | "violet" | "amber";
export type TextSize = "sm" | "md" | "lg";

export type Prefs = {
  theme: ThemeMode;
  accent: Accent;
  textSize: TextSize;
  reduceMotion: boolean;
};

export const DEFAULT_PREFS: Prefs = { theme: "system", accent: "green", textSize: "md", reduceMotion: false };
export const STORAGE_KEY = "jabem-prefs";
const FONT_SIZE: Record<TextSize, string> = { sm: "14px", md: "16px", lg: "18px" };

function readPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch (e) { /* almacenamiento no disponible */ }
  return DEFAULT_PREFS;
}

function systemPrefersDark() {
  return typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveTheme(mode: ThemeMode): "light" | "dark" {
  return mode === "system" ? (systemPrefersDark() ? "dark" : "light") : mode;
}

function applyChartDefaults(dark: boolean) {
  ChartJS.defaults.color = dark ? "#CBD5D1" : "#334155";
  ChartJS.defaults.borderColor = dark ? "rgba(148,170,164,.18)" : "rgba(0,0,0,.08)";
}

// El script de _document.tsx ya fijó data-theme antes de que cargue este módulo:
// así las gráficas creadas en el primer render ya usan el color correcto.
if (typeof document !== "undefined") applyChartDefaults(document.documentElement.dataset.theme === "dark");

// Aplica las preferencias al <html>. El mismo código (en versión ES5) corre antes del
// primer render desde pages/_document.tsx para evitar el parpadeo.
export function applyPrefs(p: Prefs) {
  const root = document.documentElement;
  const resolved = resolveTheme(p.theme);
  root.dataset.theme = resolved;
  root.dataset.accent = p.accent;
  root.dataset.motion = p.reduceMotion ? "reduced" : "full";
  root.style.fontSize = FONT_SIZE[p.textSize] || FONT_SIZE.md;
  applyChartDefaults(resolved === "dark");
  return resolved;
}

type Ctx = {
  prefs: Prefs;
  resolved: "light" | "dark";
  setPrefs: (patch: Partial<Prefs>) => void;
  resetPrefs: () => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<Ctx>({
  prefs: DEFAULT_PREFS,
  resolved: "light",
  setPrefs: () => {},
  resetPrefs: () => {},
  toggleTheme: () => {},
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefsState] = useState<Prefs>(DEFAULT_PREFS);
  const [resolved, setResolved] = useState<"light" | "dark">("light");

  // Carga inicial (en el cliente)
  useEffect(() => {
    const p = readPrefs();
    setPrefsState(p);
    setResolved(applyPrefs(p));
  }, []);

  // Si el tema es "system", seguir los cambios del sistema operativo
  useEffect(() => {
    if (prefs.theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setResolved(applyPrefs(prefs));
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [prefs]);

  // Sincronizar entre ventanas
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY) return;
      const p = readPrefs();
      setPrefsState(p);
      setResolved(applyPrefs(p));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const persist = useCallback((p: Prefs) => {
    setPrefsState(p);
    setResolved(applyPrefs(p));
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(p)); } catch (e) { /* ignorar */ }
  }, []);

  const setPrefs = useCallback((patch: Partial<Prefs>) => persist({ ...prefs, ...patch }), [prefs, persist]);
  const resetPrefs = useCallback(() => persist(DEFAULT_PREFS), [persist]);
  const toggleTheme = useCallback(
    () => persist({ ...prefs, theme: resolved === "dark" ? "light" : "dark" }),
    [prefs, resolved, persist]
  );

  const value = useMemo(
    () => ({ prefs, resolved, setPrefs, resetPrefs, toggleTheme }),
    [prefs, resolved, setPrefs, resetPrefs, toggleTheme]
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
