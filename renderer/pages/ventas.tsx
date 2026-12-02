import { useEffect, useState } from "react";
import { useRouter } from "next/router";
import Ventas from "./ventas/Ventas";
import apiFetch from "../lib/api";

export default function VentasPage() {
  const router = useRouter();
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
    <div className="min-h-screen bg-app">
      <div className="container mx-auto px-4 py-8">
        <div className="flex justify-between items-center mb-6">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-ink">Punto de Venta</h1>
            <a href="/caja" className={`rounded-full border px-3 py-1 text-xs font-semibold ${turno ? "border-green-200 bg-green-50 text-green-800" : "border-line bg-surface text-muted hover:bg-surface2"}`}>
              {turno ? `Turno #${turno.id} abierto` : "Sin turno de caja"}
            </a>
          </div>
          <button
        onClick={() => (window.location.href = "/menuPrincipal")}
        className="mb-4 px-4 py-2 rounded-xl bg-brand text-white font-semibold shadow hover:bg-brand-hover"
      >
        ← Volver al menú principal
      </button>
        </div>
        <Ventas />
      </div>
    </div>
  );
}
