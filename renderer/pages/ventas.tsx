import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import Ventas from "./ventas/Ventas";
import apiFetch from "../lib/api";
import { textoPrueba, useLicencia } from "../components/LicenciaPanel";

export default function VentasPage() {
  const router = useRouter();
  const [licencia] = useLicencia();
  // Turno de caja (opcional): solo un indicador, vender no lo requiere
  const [turno, setTurno] = useState<any>(null);
  useEffect(() => {
    apiFetch("/api/caja/turno").then((r) => { if (r.ok) setTurno(r.data || null); }).catch(() => {});
  }, []);

  useEffect(() => {
    const stored = window.localStorage.getItem("jabemUser");
    if (!stored) {
      router.push("/login");
      return;
    }

    const user = JSON.parse(stored);
    if (!["admin", "vendedor"].includes(user.rol)) {
      router.push("/menuPrincipal");
    }
  }, [router]);

  return (
    <div className="flex min-h-screen flex-col gap-3 bg-app p-3 md:h-screen">
      <header className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold text-ink">Punto de Venta</h1>
          <a href="/caja" className={`rounded-full border px-3 py-1 text-xs font-semibold ${turno ? "border-green-200 bg-green-50 text-green-800" : "border-line bg-surface text-muted hover:bg-surface2"}`}>
            {turno ? `Turno #${turno.id} abierto` : "Sin turno de caja"}
          </a>
          {licencia && licencia.tipo !== "activada" && (
            <span className={`rounded-full px-3 py-1 text-xs font-semibold ${licencia.tipo === "vencida" ? "bg-red-50 text-red-700" : "bg-yellow-50 text-yellow-700"}`}>
              {textoPrueba(licencia)}
            </span>
          )}
        </div>
        <button
          onClick={() => (window.location.href = "/menuPrincipal")}
          className="rounded-xl border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink hover:bg-surface2"
        >
          Volver al menú principal
        </button>
      </header>
      <Ventas />
    </div>
  );
}
