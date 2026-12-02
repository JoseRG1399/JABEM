import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/router";
import Swal from "sweetalert2";
import { Ban, ChevronDown, ChevronRight, Printer, Receipt } from "lucide-react";
import apiFetch from "../lib/api";
import Ticket from "../components/Ticket";

type Estado = "todas" | "completada" | "cancelada";

const hoyStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const METODO: Record<string, string> = { efectivo: "Efectivo", tarjeta: "Tarjeta", transferencia: "Transferencia" };

export default function HistorialVentasPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [empresa, setEmpresa] = useState<any>(null);
  const [start, setStart] = useState(hoyStr());
  const [end, setEnd] = useState(hoyStr());
  const [estado, setEstado] = useState<Estado>("todas");
  const [folio, setFolio] = useState("");
  const [ventas, setVentas] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [abiertas, setAbiertas] = useState<Record<number, boolean>>({});
  const [ticketVenta, setTicketVenta] = useState<any>(null);

  useEffect(() => {
    const stored = window.localStorage.getItem("jabemUser");
    if (!stored) { router.push("/login"); return; }
    setUser(JSON.parse(stored));
    apiFetch("/api/config/configuracion").then((r) => { if (r.ok) setEmpresa(r.data); }).catch(() => {});
  }, [router]);

  const formatCurrency = useCallback((n: number) => {
    try {
      return new Intl.NumberFormat("es-MX", { style: "currency", currency: empresa?.moneda || "MXN" }).format(n || 0);
    } catch {
      return `$${Number(n || 0).toFixed(2)}`;
    }
  }, [empresa]);

  const cargar = useCallback(async () => {
    if (end < start) { Swal.fire("Fechas", "La fecha fin no puede ser anterior a la de inicio", "warning"); return; }
    setLoading(true);
    const r = await apiFetch(`/api/sales/historial?start=${start}&end=${end}&estado=${estado}`);
    setLoading(false);
    if (!r.ok) { Swal.fire("Error", r.error || "No se pudo cargar el historial", "error"); return; }
    setVentas(Array.isArray(r.data) ? r.data : []);
  }, [start, end, estado]);

  useEffect(() => { if (user) cargar(); }, [user, cargar]);

  const visibles = useMemo(() => {
    const q = folio.trim().replace("#", "");
    return q ? ventas.filter((v) => String(v.id).includes(q)) : ventas;
  }, [ventas, folio]);

  const resumen = useMemo(() => {
    const ok = visibles.filter((v) => v.estado !== "cancelada");
    const no = visibles.filter((v) => v.estado === "cancelada");
    const suma = (a: any[]) => a.reduce((s, v) => s + Number(v.total || 0), 0);
    return { nOk: ok.length, totalOk: suma(ok), nNo: no.length, totalNo: suma(no) };
  }, [visibles]);

  const puedeCancelar = (v: any) => {
    if (!user || v.estado === "cancelada") return false;
    if (user.rol === "admin") return true;
    return v.usuario_id === user.id && new Date(v.fecha).toDateString() === new Date().toDateString();
  };

  async function cancelar(v: any) {
    const r = await Swal.fire({
      title: `Cancelar venta #${v.id}`,
      html: `
        <div style="text-align:left;font-size:14px">
          <p style="margin-bottom:8px">Total: <strong>${formatCurrency(Number(v.total))}</strong></p>
          <ul style="margin:0 0 12px 18px;list-style:disc">
            <li>Se <strong>repondrá el inventario</strong> de los productos vendidos.</li>
            <li>La venta dejará de contar en los reportes.</li>
            <li>Queda registrada como cancelada (no se borra). <strong>No se puede deshacer.</strong></li>
          </ul>
          <label for="motivo-cancel" style="font-weight:600">Motivo de la cancelación *</label>
        </div>`,
      input: "text",
      inputAttributes: { id: "motivo-cancel", maxlength: "200", placeholder: "Ej. Producto equivocado, cliente devolvió…" },
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Sí, cancelar venta",
      cancelButtonText: "Volver",
      confirmButtonColor: "#dc2626",
      preConfirm: (val: string) => {
        if (!val || val.trim().length < 3) { Swal.showValidationMessage("Escribe el motivo (mínimo 3 letras)"); return false; }
        return val.trim();
      },
    });
    if (!r.isConfirmed) return;

    const resp = await apiFetch("/api/sales/cancelar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ venta_id: v.id, motivo: r.value, usuario_id: user.id }),
    });
    if (!resp.ok) { Swal.fire("No se pudo cancelar", resp.error || "Inténtalo de nuevo", "error"); return; }
    await Swal.fire({ icon: "success", title: "Venta cancelada", text: `El inventario de la venta #${v.id} fue repuesto.`, timer: 1800, showConfirmButton: false });
    cargar();
  }

  const fmtFecha = (d: string) => new Date(d).toLocaleString("es-MX", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));

  if (!user) return null;

  return (
    <div className="min-h-screen bg-app p-6">
      <button onClick={() => (window.location.href = "/menuPrincipal")} className="mb-4 rounded-xl bg-brand px-4 py-2 font-semibold text-white shadow hover:bg-brand-hover">
        ← Volver al menú principal
      </button>

      <div className="mx-auto max-w-6xl">
        <h1 className="mb-1 flex items-center gap-2 text-2xl font-bold text-brand-text"><Receipt className="h-6 w-6" /> Historial de ventas</h1>
        <p className="mb-4 text-sm text-muted">
          Consulta las ventas, reimprime tickets y cancela una venta si hubo un error o el cliente la devolvió completa.
          {user.rol !== "admin" && " Solo puedes cancelar tus ventas del día; un administrador puede cancelar cualquiera."}
        </p>

        {/* Filtros */}
        <div className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface p-4 shadow-soft">
          <div>
            <label className="mb-1 block text-xs font-semibold text-muted">Desde</label>
            <input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-line px-3 py-2" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-muted">Hasta</label>
            <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-line px-3 py-2" />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-muted">Estado</label>
            <select value={estado} onChange={(e) => setEstado(e.target.value as Estado)} className="rounded-lg border border-line px-3 py-2">
              <option value="todas">Todas</option>
              <option value="completada">Completadas</option>
              <option value="cancelada">Canceladas</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-muted">Folio</label>
            <input value={folio} onChange={(e) => setFolio(e.target.value)} placeholder="Ej. 15" className="w-28 rounded-lg border border-line px-3 py-2" />
          </div>
          <button onClick={() => { const h = hoyStr(); setStart(h); setEnd(h); setEstado("todas"); setFolio(""); }} className="rounded-lg border border-line px-3 py-2 text-sm text-ink hover:bg-surface2">Hoy</button>
          <button onClick={cargar} disabled={loading} className="rounded-lg bg-brand px-4 py-2 font-semibold text-white hover:bg-brand-hover disabled:opacity-60">{loading ? "Cargando…" : "Actualizar"}</button>
        </div>

        {/* Resumen */}
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-xl bg-surface2 p-4">
            <div className="text-sm text-muted">Ventas completadas</div>
            <div className="text-xl font-semibold text-ink">{resumen.nOk} · {formatCurrency(resumen.totalOk)}</div>
          </div>
          <div className="rounded-xl bg-surface2 p-4">
            <div className="text-sm text-muted">Ventas canceladas</div>
            <div className="text-xl font-semibold text-red-600">{resumen.nNo} · {formatCurrency(resumen.totalNo)}</div>
          </div>
        </div>

        {/* Lista */}
        <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-soft">
          <table className="w-full text-sm">
            <thead className="bg-surface2 text-left text-brand-text">
              <tr>
                <th className="w-8 px-2 py-3" />
                <th className="px-3 py-3">Folio</th>
                <th className="px-3 py-3">Fecha</th>
                <th className="hidden px-3 py-3 sm:table-cell">Vendedor</th>
                <th className="hidden px-3 py-3 md:table-cell">Pago</th>
                <th className="px-3 py-3 text-right">Total</th>
                <th className="px-3 py-3">Estado</th>
                <th className="px-3 py-3 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {visibles.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-muted">{loading ? "Cargando…" : "No hay ventas en este periodo"}</td></tr>
              )}
              {visibles.map((v) => {
                const cancelada = v.estado === "cancelada";
                const abierta = !!abiertas[v.id];
                return (
                  <React.Fragment key={v.id}>
                    <tr className={`border-t border-line ${cancelada ? "opacity-80" : ""}`}>
                      <td className="px-2 py-3">
                        <button onClick={() => setAbiertas((a) => ({ ...a, [v.id]: !a[v.id] }))} className="rounded p-1 text-muted hover:bg-surface2" aria-label="Ver detalle">
                          {abierta ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>
                      <td className="px-3 py-3 font-semibold text-ink">#{v.id}</td>
                      <td className="px-3 py-3 text-muted">{fmtFecha(v.fecha)}</td>
                      <td className="hidden px-3 py-3 text-ink sm:table-cell">{v.usuario?.nombre}</td>
                      <td className="hidden px-3 py-3 text-ink md:table-cell">{METODO[v.metodo_pago] || v.metodo_pago}</td>
                      <td className={`px-3 py-3 text-right font-semibold ${cancelada ? "text-muted line-through" : "text-ink"}`}>{formatCurrency(Number(v.total))}</td>
                      <td className="px-3 py-3">
                        {cancelada
                          ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Cancelada</span>
                          : <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">Completada</span>}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex justify-end gap-2">
                          <button onClick={() => setTicketVenta(v)} title="Ver / reimprimir ticket" className="rounded-lg border border-line p-2 text-ink hover:bg-surface2"><Printer className="h-4 w-4" /></button>
                          {puedeCancelar(v) && (
                            <button onClick={() => cancelar(v)} title="Cancelar venta" className="rounded-lg border border-red-200 p-2 text-red-600 hover:bg-red-50"><Ban className="h-4 w-4" /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {abierta && (
                      <tr className="bg-surface2/60">
                        <td />
                        <td colSpan={7} className="step-enter px-3 py-3">
                          <ul className="space-y-1 text-ink">
                            {(v.detalle || []).map((d: any) => (
                              <li key={d.id} className="flex justify-between gap-3">
                                <span>{qty(Number(d.cantidad_presentacion))} × {d.presentacion?.nombre} — {d.producto?.nombre}</span>
                                <span className="font-medium">{formatCurrency(Number(d.subtotal))}</span>
                              </li>
                            ))}
                          </ul>
                          {Number(v.descuento_porcentaje) > 0 && (
                            <p className="mt-2 text-muted">Descuento {Number(v.descuento_porcentaje)}%: −{formatCurrency(Number(v.descuento_monto))}</p>
                          )}
                          {cancelada && (
                            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
                              <strong>Cancelada</strong>{v.cancelada_en ? ` el ${fmtFecha(v.cancelada_en)}` : ""}{v.cancelada_por_nombre ? ` por ${v.cancelada_por_nombre}` : ""}.
                              {v.motivo_cancelacion && <> Motivo: {v.motivo_cancelacion}</>}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {ventas.length >= 500 && <p className="mt-2 text-xs text-muted">Se muestran las 500 ventas más recientes del periodo; acota las fechas para ver el resto.</p>}
      </div>

      {ticketVenta && <Ticket sale={ticketVenta} empresa={empresa} autoPrint={false} onClose={() => setTicketVenta(null)} />}
    </div>
  );
}
