import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/router";
import Swal from "sweetalert2";
import { ArrowDownCircle, ChevronDown, ChevronRight, Lock, Printer, Unlock, Wallet } from "lucide-react";
import apiFetch from "../lib/api";

const hoyStr = (offsetDias = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const escapeHtml = (v: any) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");

export default function CajaPage() {
  const router = useRouter();
  const [user, setUser] = useState<any>(null);
  const [empresa, setEmpresa] = useState<any>(null);
  const [turno, setTurno] = useState<any>(null);
  const [cargando, setCargando] = useState(true);
  const [fondo, setFondo] = useState("");
  const [guardando, setGuardando] = useState(false);

  // cierre
  const [cerrando, setCerrando] = useState(false);
  const [contado, setContado] = useState("");
  const [notas, setNotas] = useState("");
  const [corteHecho, setCorteHecho] = useState<any>(null);

  // historial (admin)
  const [hStart, setHStart] = useState(hoyStr(-30));
  const [hEnd, setHEnd] = useState(hoyStr());
  const [historial, setHistorial] = useState<any[]>([]);
  const [abiertos, setAbiertos] = useState<Record<number, boolean>>({});

  useEffect(() => {
    const stored = window.localStorage.getItem("jabemUser");
    if (!stored) { router.push("/login"); return; }
    setUser(JSON.parse(stored));
    apiFetch("/api/config/configuracion").then((r) => { if (r.ok) setEmpresa(r.data); }).catch(() => {});
  }, [router]);

  const money = useCallback((n: number) => {
    try {
      return new Intl.NumberFormat("es-MX", { style: "currency", currency: empresa?.moneda || "MXN" }).format(n || 0);
    } catch {
      return `$${Number(n || 0).toFixed(2)}`;
    }
  }, [empresa]);

  const fmtFecha = (d: any) => (d ? new Date(d).toLocaleString("es-MX", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

  const cargarTurno = useCallback(async () => {
    const r = await apiFetch("/api/caja/turno");
    if (r.ok) setTurno(r.data || null);
    setCargando(false);
  }, []);

  const cargarHistorial = useCallback(async () => {
    if (!user || user.rol !== "admin") return;
    const r = await apiFetch(`/api/caja/historial?usuario_id=${user.id}&start=${hStart}&end=${hEnd}`);
    if (r.ok) setHistorial(Array.isArray(r.data) ? r.data : []);
    else Swal.fire("Error", r.error || "No se pudo cargar el historial", "error");
  }, [user, hStart, hEnd]);

  useEffect(() => { if (user) cargarTurno(); }, [user, cargarTurno]);
  useEffect(() => { cargarHistorial(); }, [cargarHistorial]);

  // Mantener el desglose al día mientras el turno está abierto
  useEffect(() => {
    if (!turno) return;
    const t = setInterval(cargarTurno, 30000);
    return () => clearInterval(t);
  }, [turno, cargarTurno]);

  async function abrirTurno(e: React.FormEvent) {
    e.preventDefault();
    setGuardando(true);
    const r = await apiFetch("/api/caja/abrir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario_id: user.id, fondo_inicial: fondo === "" ? 0 : Number(fondo) }),
    });
    setGuardando(false);
    if (!r.ok) { Swal.fire("No se pudo abrir", r.error || "Inténtalo de nuevo", "error"); return; }
    setFondo("");
    setCorteHecho(null);
    await cargarTurno();
  }

  async function registrarRetiro() {
    const { value } = await Swal.fire({
      title: "Registrar retiro de efectivo",
      html: `
        <p style="text-align:left;font-size:14px;margin-bottom:8px">Dinero que sacas de la caja (pago a proveedor, gastos, etc.). Hay <strong>${money(turno?.resumen?.efectivo_esperado || 0)}</strong> en caja.</p>
        <input id="ret-monto" type="number" min="0" step="0.01" class="swal2-input" placeholder="Monto" />
        <input id="ret-concepto" class="swal2-input" maxlength="120" placeholder="Concepto (ej. Pago a proveedor)" />`,
      focusConfirm: false,
      showCancelButton: true,
      confirmButtonText: "Registrar retiro",
      cancelButtonText: "Cancelar",
      preConfirm: () => {
        const monto = Number((document.getElementById("ret-monto") as HTMLInputElement)?.value);
        const concepto = (document.getElementById("ret-concepto") as HTMLInputElement)?.value.trim();
        if (!(monto > 0)) { Swal.showValidationMessage("Escribe un monto mayor que 0"); return false; }
        if (!concepto || concepto.length < 3) { Swal.showValidationMessage("Escribe el concepto del retiro"); return false; }
        return { monto, concepto };
      },
    });
    if (!value) return;
    const r = await apiFetch("/api/caja/retiro", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario_id: user.id, ...value }),
    });
    if (!r.ok) { Swal.fire("No se pudo registrar", r.error || "Inténtalo de nuevo", "error"); return; }
    await cargarTurno();
  }

  async function cerrarTurno(e: React.FormEvent) {
    e.preventDefault();
    if (contado === "") { Swal.fire("Falta el conteo", "Cuenta el efectivo de la caja y escríbelo.", "warning"); return; }
    const esperado = turno?.resumen?.efectivo_esperado || 0;
    const dif = Math.round((Number(contado) - esperado) * 100) / 100;
    const conf = await Swal.fire({
      title: "¿Cerrar el turno?",
      html: `Esperado: <strong>${money(esperado)}</strong><br/>Contado: <strong>${money(Number(contado))}</strong><br/>${
        dif === 0 ? "La caja <strong>cuadra</strong>." : dif > 0 ? `Sobrante: <strong>${money(dif)}</strong>` : `Faltante: <strong style="color:#dc2626">${money(-dif)}</strong>`
      }<br/><small>Después del cierre ya no se puede modificar.</small>`,
      icon: "question",
      showCancelButton: true,
      confirmButtonText: "Sí, cerrar turno",
      cancelButtonText: "Volver",
    });
    if (!conf.isConfirmed) return;
    setGuardando(true);
    const r = await apiFetch("/api/caja/cerrar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario_id: user.id, efectivo_contado: Number(contado), notas }),
    });
    setGuardando(false);
    if (!r.ok) { Swal.fire("No se pudo cerrar", r.error || "Inténtalo de nuevo", "error"); return; }
    setCorteHecho(r.data);
    setCerrando(false);
    setContado("");
    setNotas("");
    setTurno(null);
    cargarHistorial();
  }

  // Ticket de corte (80 mm)
  function imprimirCorte(t: any) {
    const r = t.resumen;
    if (!r) return;
    const fila = (a: string, b: string, fuerte = false) =>
      `<div style="display:flex;justify-content:space-between;padding:2px 0;${fuerte ? "font-weight:700;" : ""}"><div>${escapeHtml(a)}</div><div>${escapeHtml(b)}</div></div>`;
    const dif = Number(t.diferencia ?? 0);
    const retiros = (r.retiros || []).map((x: any) => fila(`${x.concepto}`, `-${money(x.monto)}`)).join("");
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Corte #${t.id}</title>
<style>@page{size:80mm auto;margin:5mm}body{font-family:monospace;font-size:12px;width:80mm;padding:6mm;margin:0}.c{text-align:center}.d{border-top:1px dashed #000;margin:6px 0}</style></head><body>
<div class="c" style="font-weight:700;font-size:14px">${escapeHtml(empresa?.nombre_empresa || "JABEM")}</div>
<div class="c" style="font-weight:700;margin-top:4px">CORTE DE CAJA #${t.id}</div>
<div class="d"></div>
${fila("Abrió", `${t.abierto_por_nombre || ""}`)}${fila("Apertura", fmtFecha(t.abierto_en))}
${fila("Cerró", `${t.cerrado_por_nombre || ""}`)}${fila("Cierre", fmtFecha(t.cerrado_en))}
<div class="d"></div>
${fila("Fondo inicial", money(r.fondo_inicial))}
${fila(`Ventas en efectivo (${r.por_metodo.efectivo.ventas})`, money(r.por_metodo.efectivo.total))}
${r.reembolsos_efectivo > 0 ? fila("Reembolsos efectivo", `-${money(r.reembolsos_efectivo)}`) : ""}
${retiros ? `<div style="margin-top:4px">Retiros:</div>${retiros}` : ""}
${fila("Efectivo esperado", money(r.efectivo_esperado), true)}
${fila("Efectivo contado", money(Number(t.efectivo_contado ?? 0)), true)}
${fila(dif === 0 ? "Caja cuadrada" : dif > 0 ? "Sobrante" : "Faltante", money(Math.abs(dif)), true)}
<div class="d"></div>
${fila(`Tarjeta (${r.por_metodo.tarjeta.ventas})`, money(r.por_metodo.tarjeta.total))}
${fila(`Transferencia (${r.por_metodo.transferencia.ventas})`, money(r.por_metodo.transferencia.total))}
${fila(`Ventas totales (${r.ventas.n})`, money(r.ventas.total), true)}
${r.ventas.descuentos > 0 ? fila("Descuentos dados", money(r.ventas.descuentos)) : ""}
${r.canceladas_en_turno.n > 0 ? fila(`Canceladas (${r.canceladas_en_turno.n})`, money(r.canceladas_en_turno.total)) : ""}
${t.notas ? `<div class="d"></div><div>Notas: ${escapeHtml(t.notas)}</div>` : ""}
<div class="d"></div><div class="c" style="margin-top:18px">______________________<br/>Firma</div>
</body></html>`;
    const w = window.open("", "_blank", "toolbar=0,location=0,menubar=0");
    if (!w) { Swal.fire("Error", "No se pudo abrir la ventana de impresión. Revisa los bloqueadores de ventanas emergentes.", "error"); return; }
    w.document.open(); w.document.write(html); w.document.close(); w.focus();
    setTimeout(() => { try { w.print(); } catch (e) { console.error(e); } }, 500);
  }

  if (!user) return null;

  const r = turno?.resumen;
  const difPrev = turno && contado !== "" ? Math.round((Number(contado) - (r?.efectivo_esperado || 0)) * 100) / 100 : null;
  const Dif = ({ v }: { v: number }) =>
    v === 0 ? <span className="font-semibold text-green-600">Cuadra</span>
      : v > 0 ? <span className="font-semibold text-blue-600">Sobrante {money(v)}</span>
      : <span className="font-semibold text-red-600">Faltante {money(-v)}</span>;

  const nv = (n: number) => `${n} ${n === 1 ? "venta" : "ventas"}`;
  const menos = (n: number) => (n > 0 ? `-${money(n)}` : money(0));

  const kpi = (label: string, value: string, tone = "text-ink") => (
    <div className="rounded-xl bg-surface2 p-4">
      <div className="text-sm text-muted">{label}</div>
      <div className={`text-xl font-semibold ${tone}`}>{value}</div>
    </div>
  );

  return (
    <div className="min-h-screen bg-app p-6">
      <button onClick={() => (window.location.href = "/menuPrincipal")} className="mb-4 rounded-xl bg-brand px-4 py-2 font-semibold text-white shadow hover:bg-brand-hover">
        ← Volver al menú principal
      </button>

      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-brand-text"><Wallet className="h-6 w-6" /> Caja y corte</h1>
          <p className="text-sm text-muted">
            Una sola caja compartida. Los turnos son <strong>opcionales</strong>: puedes vender sin abrir uno; sirven para controlar cuánto efectivo debe haber.
          </p>
        </div>

        {cargando ? (
          <p className="text-muted">Cargando…</p>
        ) : !turno ? (
          <div className="step-enter rounded-xl border border-line bg-surface p-6 shadow-soft">
            {corteHecho && (
              <div className="mb-5 rounded-xl border border-green-200 bg-green-50 p-4">
                <div className="mb-1 font-semibold text-ink">Turno #{corteHecho.id} cerrado</div>
                <div className="text-sm text-ink">Esperado {money(corteHecho.efectivo_esperado)} · Contado {money(corteHecho.efectivo_contado)} · <Dif v={corteHecho.diferencia} /></div>
                <button onClick={() => imprimirCorte(corteHecho)} className="mt-3 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover"><Printer className="h-4 w-4" /> Imprimir corte</button>
              </div>
            )}
            <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold text-ink"><Unlock className="h-5 w-5 text-brand-text" /> No hay un turno abierto</h2>
            <p className="mb-4 text-sm text-muted">Abre un turno indicando con cuánto efectivo empieza la caja (el fondo para dar cambio).</p>
            <form onSubmit={abrirTurno} className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="fondo" className="mb-1 block text-sm font-semibold text-ink">Fondo inicial</label>
                <div className="relative">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted">$</span>
                  <input id="fondo" type="number" min="0" step="0.01" value={fondo} onChange={(e) => setFondo(e.target.value)} placeholder="0.00" className="w-44 rounded-xl border border-line py-2 pl-7 pr-3" />
                </div>
              </div>
              <button type="submit" disabled={guardando} className="rounded-xl bg-brand px-5 py-2 font-semibold text-white shadow hover:bg-brand-hover disabled:opacity-60">{guardando ? "Abriendo…" : "Abrir turno"}</button>
            </form>
          </div>
        ) : (
          <div className="step-enter space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-4 shadow-soft">
              <span className="relative flex h-3 w-3"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-500 opacity-60" /><span className="relative inline-flex h-3 w-3 rounded-full bg-green-500" /></span>
              <div className="text-ink"><strong>Turno #{turno.id} abierto</strong> <span className="text-muted">por {turno.abierto_por_nombre} desde {fmtFecha(turno.abierto_en)}</span></div>
              <div className="ml-auto flex gap-2">
                <button onClick={registrarRetiro} className="inline-flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm font-semibold text-ink hover:bg-surface2"><ArrowDownCircle className="h-4 w-4" /> Registrar retiro</button>
                <button onClick={() => setCerrando((c) => !c)} className="inline-flex items-center gap-2 rounded-lg bg-brand px-3 py-2 text-sm font-semibold text-white hover:bg-brand-hover"><Lock className="h-4 w-4" /> Cerrar turno</button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {kpi("Fondo inicial", money(r.fondo_inicial))}
              {kpi(`Efectivo · ${nv(r.por_metodo.efectivo.ventas)}`, money(r.por_metodo.efectivo.total))}
              {kpi(`Tarjeta · ${nv(r.por_metodo.tarjeta.ventas)}`, money(r.por_metodo.tarjeta.total))}
              {kpi(`Transferencia · ${nv(r.por_metodo.transferencia.ventas)}`, money(r.por_metodo.transferencia.total))}
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {kpi("Retiros", menos(r.total_retiros), r.total_retiros > 0 ? "text-red-600" : "text-ink")}
              {kpi("Reembolsos en efectivo", menos(r.reembolsos_efectivo), r.reembolsos_efectivo > 0 ? "text-red-600" : "text-ink")}
              <div className="rounded-xl border-2 border-brand bg-brand/10 p-4">
                <div className="text-sm font-semibold text-brand-text">Efectivo que debe haber en caja</div>
                <div className="text-2xl font-bold text-ink">{money(r.efectivo_esperado)}</div>
              </div>
            </div>
            <p className="text-xs text-muted">
              Esperado = fondo + ventas en efectivo − retiros − reembolsos (ventas en efectivo de antes del turno que se cancelaron durante él).
              {r.canceladas_en_turno.n > 0 && ` Ventas canceladas durante el turno: ${r.canceladas_en_turno.n} por ${money(r.canceladas_en_turno.total)} (no cuentan).`}
            </p>

            {r.retiros.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-line bg-surface">
                <div className="bg-surface2 px-4 py-2 text-sm font-semibold text-brand-text">Retiros del turno</div>
                <table className="w-full text-sm">
                  <tbody>
                    {r.retiros.map((x: any) => (
                      <tr key={x.id} className="border-t border-line">
                        <td className="px-4 py-2 text-muted">{fmtFecha(x.fecha)}</td>
                        <td className="px-4 py-2 text-ink">{x.concepto}</td>
                        <td className="px-4 py-2 text-muted">{x.usuario}</td>
                        <td className="px-4 py-2 text-right font-semibold text-red-600">-{money(x.monto)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {cerrando && (
              <form onSubmit={cerrarTurno} className="step-enter rounded-xl border-2 border-brand bg-surface p-5 shadow-soft">
                <h3 className="mb-1 text-lg font-semibold text-ink">Cerrar turno y hacer el corte</h3>
                <p className="mb-4 text-sm text-muted">Cuenta el efectivo que hay físicamente en la caja y escríbelo. El sistema lo compara con lo esperado.</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="contado" className="mb-1 block text-sm font-semibold text-ink">Efectivo contado</label>
                    <div className="relative">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted">$</span>
                      <input id="contado" autoFocus type="number" min="0" step="0.01" value={contado} onChange={(e) => setContado(e.target.value)} className="w-full rounded-xl border border-line py-2 pl-7 pr-3" />
                    </div>
                    {difPrev !== null && <p className="mt-2 text-sm"><Dif v={difPrev} /></p>}
                  </div>
                  <div>
                    <label htmlFor="notas" className="mb-1 block text-sm font-semibold text-ink">Notas (opcional)</label>
                    <input id="notas" value={notas} maxLength={200} onChange={(e) => setNotas(e.target.value)} placeholder="Ej. Faltaron $3 de cambio" className="w-full rounded-xl border border-line px-3 py-2" />
                  </div>
                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button type="button" onClick={() => setCerrando(false)} className="rounded-xl border border-line px-4 py-2 font-medium text-ink hover:bg-surface2">Cancelar</button>
                  <button type="submit" disabled={guardando} className="rounded-xl bg-brand px-5 py-2 font-semibold text-white hover:bg-brand-hover disabled:opacity-60">{guardando ? "Cerrando…" : "Cerrar turno"}</button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* Historial de cortes (solo admin) */}
        {user.rol === "admin" && (
          <div>
            <h2 className="mb-3 text-lg font-semibold text-ink">Historial de cortes</h2>
            <div className="mb-3 flex flex-wrap items-end gap-3">
              <div><label className="mb-1 block text-xs font-semibold text-muted">Desde</label><input type="date" value={hStart} max={hEnd} onChange={(e) => setHStart(e.target.value)} className="rounded-lg border border-line px-3 py-2" /></div>
              <div><label className="mb-1 block text-xs font-semibold text-muted">Hasta</label><input type="date" value={hEnd} min={hStart} onChange={(e) => setHEnd(e.target.value)} className="rounded-lg border border-line px-3 py-2" /></div>
            </div>
            <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-soft">
              <table className="w-full text-sm">
                <thead className="bg-surface2 text-left text-brand-text">
                  <tr>
                    <th className="w-8 px-2 py-3" />
                    <th className="px-3 py-3">Turno</th>
                    <th className="px-3 py-3">Apertura → cierre</th>
                    <th className="hidden px-3 py-3 md:table-cell">Responsable</th>
                    <th className="px-3 py-3 text-right">Esperado</th>
                    <th className="px-3 py-3 text-right">Contado</th>
                    <th className="px-3 py-3 text-right">Resultado</th>
                    <th className="px-3 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {historial.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-muted">No hay cortes en este periodo</td></tr>}
                  {historial.map((t) => {
                    const abierto = !!abiertos[t.id];
                    const rr = t.resumen;
                    return (
                      <React.Fragment key={t.id}>
                        <tr className="border-t border-line">
                          <td className="px-2 py-3"><button onClick={() => setAbiertos((a) => ({ ...a, [t.id]: !a[t.id] }))} className="rounded p-1 text-muted hover:bg-surface2" aria-label="Ver detalle">{abierto ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button></td>
                          <td className="px-3 py-3 font-semibold text-ink">#{t.id}</td>
                          <td className="px-3 py-3 text-muted">{fmtFecha(t.abierto_en)} → {fmtFecha(t.cerrado_en)}</td>
                          <td className="hidden px-3 py-3 text-ink md:table-cell">{t.abierto_por_nombre}{t.cerrado_por_nombre && t.cerrado_por_nombre !== t.abierto_por_nombre ? ` / ${t.cerrado_por_nombre}` : ""}</td>
                          <td className="px-3 py-3 text-right text-ink">{money(t.efectivo_esperado ?? 0)}</td>
                          <td className="px-3 py-3 text-right text-ink">{money(t.efectivo_contado ?? 0)}</td>
                          <td className="px-3 py-3 text-right"><Dif v={t.diferencia ?? 0} /></td>
                          <td className="px-3 py-3 text-right"><button onClick={() => imprimirCorte(t)} title="Imprimir corte" className="rounded-lg border border-line p-2 text-ink hover:bg-surface2"><Printer className="h-4 w-4" /></button></td>
                        </tr>
                        {abierto && rr && (
                          <tr className="bg-surface2/60">
                            <td />
                            <td colSpan={7} className="step-enter px-3 py-3 text-ink">
                              <div className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
                                <div>Fondo: <strong>{money(rr.fondo_inicial)}</strong></div>
                                <div>Efectivo: <strong>{money(rr.por_metodo.efectivo.total)}</strong> ({rr.por_metodo.efectivo.ventas})</div>
                                <div>Tarjeta: <strong>{money(rr.por_metodo.tarjeta.total)}</strong> ({rr.por_metodo.tarjeta.ventas})</div>
                                <div>Transferencia: <strong>{money(rr.por_metodo.transferencia.total)}</strong> ({rr.por_metodo.transferencia.ventas})</div>
                                <div>Retiros: <strong>-{money(rr.total_retiros)}</strong></div>
                                <div>Reembolsos: <strong>-{money(rr.reembolsos_efectivo)}</strong></div>
                                <div>Ventas: <strong>{rr.ventas.n}</strong> · {money(rr.ventas.total)}</div>
                                <div>Descuentos: <strong>{money(rr.ventas.descuentos)}</strong></div>
                                <div>Canceladas: <strong>{rr.canceladas_en_turno.n}</strong></div>
                              </div>
                              {rr.retiros.length > 0 && <ul className="mt-2 list-inside list-disc text-muted">{rr.retiros.map((x: any) => <li key={x.id}>{x.concepto} — {money(x.monto)} ({x.usuario})</li>)}</ul>}
                              {t.notas && <p className="mt-2 text-muted">Notas: {t.notas}</p>}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
