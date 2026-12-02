import React from "react";
import { Check, Monitor, Moon, Sun, RotateCcw } from "lucide-react";
import { Accent, TextSize, ThemeMode, useTheme } from "../lib/theme";

// Mini vistas previas con colores fijos (no dependen del tema activo)
const PREVIEW = {
  light: { app: "#F4F6F5", surface: "#FFFFFF", line: "#D8E0DD", ink: "#0F1F1A", brand: "#038C65" },
  dark: { app: "#0B1A22", surface: "#12262F", line: "#25424E", ink: "#E8F0EE", brand: "#04966C" },
};

function MiniPreview({ mode }: { mode: "light" | "dark" }) {
  const c = PREVIEW[mode];
  return (
    <div className="h-20 w-full overflow-hidden rounded-lg border" style={{ background: c.app, borderColor: c.line }}>
      <div className="m-2 h-3 w-1/3 rounded" style={{ background: c.brand }} />
      <div className="mx-2 flex gap-2">
        <div className="h-10 flex-1 rounded border" style={{ background: c.surface, borderColor: c.line }}>
          <div className="m-1.5 h-1.5 w-2/3 rounded" style={{ background: c.ink, opacity: 0.7 }} />
          <div className="m-1.5 h-1.5 w-1/2 rounded" style={{ background: c.ink, opacity: 0.35 }} />
        </div>
        <div className="h-10 flex-1 rounded border" style={{ background: c.surface, borderColor: c.line }} />
      </div>
    </div>
  );
}

const THEMES: { key: ThemeMode; label: string; hint: string; icon: any }[] = [
  { key: "light", label: "Claro", hint: "Ideal con mucha luz en el local", icon: Sun },
  { key: "dark", label: "Oscuro", hint: "Descansa la vista en ambientes tenues", icon: Moon },
  { key: "system", label: "Automático", hint: "Sigue el modo de Windows", icon: Monitor },
];

const ACCENTS: { key: Accent; label: string; color: string }[] = [
  { key: "green", label: "Verde JABEM", color: "#038C65" },
  { key: "blue", label: "Azul", color: "#2563EB" },
  { key: "violet", label: "Violeta", color: "#7C3AED" },
  { key: "amber", label: "Ámbar", color: "#B45309" },
];

const SIZES: { key: TextSize; label: string; px: string }[] = [
  { key: "sm", label: "Compacto", px: "14 px" },
  { key: "md", label: "Normal", px: "16 px" },
  { key: "lg", label: "Grande", px: "18 px" },
];

export default function AppearancePanel() {
  const { prefs, setPrefs, resetPrefs, resolved } = useTheme();

  return (
    <div className="space-y-8">
      {/* Tema */}
      <section>
        <h2 className="text-lg font-semibold text-ink">Tema</h2>
        <p className="mb-3 text-sm text-muted">
          El cambio se aplica al instante y se recuerda en este equipo. Ahora se ve en modo{" "}
          <strong>{resolved === "dark" ? "oscuro" : "claro"}</strong>.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {THEMES.map((t) => {
            const active = prefs.theme === t.key;
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setPrefs({ theme: t.key })}
                aria-pressed={active}
                className={`relative rounded-xl border-2 p-3 text-left lift ${active ? "border-brand bg-brand/5" : "border-line bg-surface"}`}
              >
                {t.key === "system" ? (
                  <div className="grid h-20 grid-cols-2 overflow-hidden rounded-lg border border-line">
                    <div className="origin-left scale-x-100"><MiniPreview mode="light" /></div>
                    <div className="-ml-[100%] w-[200%] overflow-hidden" style={{ clipPath: "inset(0 0 0 50%)" }}><MiniPreview mode="dark" /></div>
                  </div>
                ) : (
                  <MiniPreview mode={t.key} />
                )}
                <div className="mt-2 flex items-center gap-2 font-semibold text-ink">
                  <Icon className="h-4 w-4" /> {t.label}
                  {active && <Check className="ml-auto h-4 w-4 text-brand-text" />}
                </div>
                <p className="text-xs text-muted">{t.hint}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Color de marca */}
      <section>
        <h2 className="text-lg font-semibold text-ink">Color de marca</h2>
        <p className="mb-3 text-sm text-muted">Se usa en botones, enlaces y elementos destacados.</p>
        <div className="flex flex-wrap gap-3">
          {ACCENTS.map((a) => {
            const active = prefs.accent === a.key;
            return (
              <button
                key={a.key}
                type="button"
                onClick={() => setPrefs({ accent: a.key })}
                aria-pressed={active}
                className={`flex items-center gap-2 rounded-full border-2 py-1.5 pl-1.5 pr-4 text-sm font-medium text-ink ${active ? "border-brand" : "border-line"} bg-surface`}
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full text-white" style={{ background: a.color }}>
                  {active && <Check className="h-4 w-4" />}
                </span>
                {a.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Tamaño del texto */}
      <section>
        <h2 className="text-lg font-semibold text-ink">Tamaño del texto</h2>
        <p className="mb-3 text-sm text-muted">Agranda o reduce toda la interfaz.</p>
        <div className="inline-flex overflow-hidden rounded-xl border border-line">
          {SIZES.map((s) => {
            const active = prefs.textSize === s.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setPrefs({ textSize: s.key })}
                aria-pressed={active}
                className={`px-4 py-2 text-sm font-medium ${active ? "bg-brand text-white" : "bg-surface text-ink hover:bg-surface2"}`}
              >
                {s.label} <span className="opacity-70">· {s.px}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Animaciones */}
      <section>
        <h2 className="text-lg font-semibold text-ink">Animaciones</h2>
        <label className="mt-2 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3">
          <input
            type="checkbox"
            checked={prefs.reduceMotion}
            onChange={(e) => setPrefs({ reduceMotion: e.target.checked })}
            className="mt-1 h-4 w-4 accent-[rgb(var(--brand))]"
          />
          <span>
            <span className="block font-medium text-ink">Reducir animaciones</span>
            <span className="block text-sm text-muted">
              Desactiva transiciones y efectos de movimiento. Recomendado en equipos lentos.
            </span>
          </span>
        </label>
      </section>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={resetPrefs}
          className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-2 text-sm font-medium text-ink hover:bg-surface2"
        >
          <RotateCcw className="h-4 w-4" /> Restablecer apariencia
        </button>
      </div>
    </div>
  );
}
