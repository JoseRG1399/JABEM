import React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "../lib/theme";

// Botón rápido claro/oscuro. El panel completo está en Configuración → Apariencia.
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const { resolved, toggleTheme } = useTheme();
  const toDark = resolved === "light";
  return (
    <button
      type="button"
      onClick={toggleTheme}
      title={toDark ? "Cambiar a tema oscuro" : "Cambiar a tema claro"}
      aria-label={toDark ? "Cambiar a tema oscuro" : "Cambiar a tema claro"}
      className={`inline-flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface text-ink shadow-soft hover:bg-surface2 ${className}`}
    >
      {toDark ? <Moon className="h-5 w-5" /> : <Sun className="h-5 w-5" />}
    </button>
  );
}
