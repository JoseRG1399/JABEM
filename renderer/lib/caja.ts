// Caja compartida con turnos OPCIONALES: se puede vender sin turno abierto.
// Las ventas de un turno se determinan por fecha (entre apertura y cierre), no por una columna en Ventas.
//
//   efectivo esperado = fondo inicial + ventas en efectivo (total cobrado, sin cancelar)
//                       - reembolsos en efectivo (ventas ANTERIORES al turno canceladas durante él)
//                       - retiros
//
// IMPORTANTE: este archivo no debe tener imports ni tipos externos: su contenido se copia tal cual
// a main/background.ts para el build empaquetado. Si cambias uno, actualiza el otro.

export type ResultadoCaja = { ok: boolean; error?: string; data?: any };

const cajaNum = (v: any) => Number(v || 0);
const cajaR2 = (n: number) => Math.round(n * 100) / 100;

async function cajaUsuarioActivo(prisma: any, id: any) {
  const uid = Number(id);
  if (!uid) return null;
  const u = await prisma.usuarios.findUnique({ where: { id: uid } });
  return u && u.activo ? u : null;
}

async function cajaNombres(prisma: any, ids: any[]) {
  const unicos = Array.from(new Set(ids.filter((x) => !!x).map(Number)));
  const mapa: Record<number, string> = {};
  if (unicos.length) {
    const us = await prisma.usuarios.findMany({ where: { id: { in: unicos } }, select: { id: true, nombre: true } });
    us.forEach((u: any) => (mapa[u.id] = u.nombre));
  }
  return mapa;
}

// Desglose del turno hasta la fecha `hasta` (ahora, si sigue abierto)
export async function cajaCalcularResumen(prisma: any, turno: any, hasta: Date) {
  const desde = new Date(turno.abierto_en);
  const ventas = await prisma.ventas.findMany({
    where: { fecha: { gte: desde, lte: hasta } },
    select: { total: true, subtotal: true, descuento_monto: true, metodo_pago: true, estado: true },
  });

  const porMetodo: Record<string, { ventas: number; total: number }> = {
    efectivo: { ventas: 0, total: 0 },
    tarjeta: { ventas: 0, total: 0 },
    transferencia: { ventas: 0, total: 0 },
  };
  let nVentas = 0;
  let totalVentas = 0;
  let descuentos = 0;
  const canceladas = { n: 0, total: 0 };
  for (const v of ventas) {
    if (v.estado === 'cancelada') {
      canceladas.n += 1;
      canceladas.total += cajaNum(v.total);
      continue;
    }
    nVentas += 1;
    totalVentas += cajaNum(v.total);
    descuentos += cajaNum(v.descuento_monto);
    const m = String(v.metodo_pago);
    if (!porMetodo[m]) porMetodo[m] = { ventas: 0, total: 0 };
    porMetodo[m].ventas += 1;
    porMetodo[m].total += cajaNum(v.total);
  }

  // Ventas en efectivo de ANTES del turno que se cancelaron durante él: el dinero salió de la caja
  const reemb = await prisma.ventas.aggregate({
    where: { metodo_pago: 'efectivo', estado: 'cancelada', fecha: { lt: desde }, cancelada_en: { gte: desde, lte: hasta } },
    _sum: { total: true },
  });
  const reembolsos = cajaNum(reemb._sum.total);

  const retirosDb = await prisma.retiros_caja.findMany({ where: { turno_id: turno.id }, orderBy: { fecha: 'asc' } });
  const nombres = await cajaNombres(prisma, retirosDb.map((r: any) => r.usuario_id));
  const retiros = retirosDb.map((r: any) => ({
    id: r.id,
    fecha: r.fecha,
    monto: cajaNum(r.monto),
    concepto: r.concepto,
    usuario_id: r.usuario_id,
    usuario: nombres[r.usuario_id] || null,
  }));
  const totalRetiros = retiros.reduce((s: number, r: any) => s + r.monto, 0);

  const fondo = cajaNum(turno.fondo_inicial);
  return {
    desde,
    hasta,
    fondo_inicial: cajaR2(fondo),
    ventas: { n: nVentas, total: cajaR2(totalVentas), descuentos: cajaR2(descuentos) },
    por_metodo: porMetodo,
    canceladas_en_turno: { n: canceladas.n, total: cajaR2(canceladas.total) },
    reembolsos_efectivo: cajaR2(reembolsos),
    retiros,
    total_retiros: cajaR2(totalRetiros),
    efectivo_esperado: cajaR2(fondo + porMetodo.efectivo.total - reembolsos - totalRetiros),
  };
}

function cajaFormatTurno(t: any, nombres: Record<number, string>) {
  let resumen: any = null;
  if (t.resumen_cierre) {
    try { resumen = JSON.parse(t.resumen_cierre); } catch (e) { resumen = null; }
  }
  return {
    id: t.id,
    estado: t.estado,
    abierto_en: t.abierto_en,
    abierto_por: t.abierto_por,
    abierto_por_nombre: nombres[t.abierto_por] || null,
    fondo_inicial: cajaNum(t.fondo_inicial),
    cerrado_en: t.cerrado_en,
    cerrado_por: t.cerrado_por,
    cerrado_por_nombre: t.cerrado_por ? nombres[t.cerrado_por] || null : null,
    efectivo_esperado: t.efectivo_esperado == null ? null : cajaNum(t.efectivo_esperado),
    efectivo_contado: t.efectivo_contado == null ? null : cajaNum(t.efectivo_contado),
    diferencia: t.diferencia == null ? null : cajaNum(t.diferencia),
    notas: t.notas,
    resumen,
  };
}

// Turno abierto (si lo hay) con su desglose en vivo. data: null si no hay turno abierto.
export async function cajaTurnoActual(prisma: any): Promise<ResultadoCaja> {
  const t = await prisma.turnos.findFirst({ where: { estado: 'abierto' }, orderBy: { abierto_en: 'desc' } });
  if (!t) return { ok: true, data: null };
  const nombres = await cajaNombres(prisma, [t.abierto_por]);
  const resumen = await cajaCalcularResumen(prisma, t, new Date());
  return { ok: true, data: { ...cajaFormatTurno(t, nombres), resumen } };
}

export async function cajaAbrirTurno(prisma: any, input: any): Promise<ResultadoCaja> {
  const usuario = await cajaUsuarioActivo(prisma, input?.usuario_id);
  if (!usuario) return { ok: false, error: 'Usuario no autorizado' };
  const fondo = input?.fondo_inicial === '' || input?.fondo_inicial == null ? 0 : Number(input.fondo_inicial);
  if (!Number.isFinite(fondo) || fondo < 0) return { ok: false, error: 'El fondo inicial debe ser 0 o más' };

  const abierto = await prisma.turnos.findFirst({ where: { estado: 'abierto' } });
  if (abierto) {
    const n = await cajaNombres(prisma, [abierto.abierto_por]);
    return { ok: false, error: `Ya hay un turno abierto${n[abierto.abierto_por] ? ' por ' + n[abierto.abierto_por] : ''}. Ciérralo antes de abrir otro.` };
  }
  const t = await prisma.turnos.create({
    data: { abierto_en: new Date(), abierto_por: usuario.id, fondo_inicial: cajaR2(fondo), estado: 'abierto' },
  });
  return { ok: true, data: { id: t.id } };
}

export async function cajaRegistrarRetiro(prisma: any, input: any): Promise<ResultadoCaja> {
  const usuario = await cajaUsuarioActivo(prisma, input?.usuario_id);
  if (!usuario) return { ok: false, error: 'Usuario no autorizado' };
  const monto = Number(input?.monto);
  const concepto = String(input?.concepto ?? '').trim();
  if (!Number.isFinite(monto) || monto <= 0) return { ok: false, error: 'El monto del retiro debe ser mayor que 0' };
  if (concepto.length < 3) return { ok: false, error: 'Escribe el concepto del retiro (por ejemplo "Pago a proveedor")' };

  const t = await prisma.turnos.findFirst({ where: { estado: 'abierto' } });
  if (!t) return { ok: false, error: 'No hay un turno abierto. Abre un turno para registrar retiros.' };

  const resumen = await cajaCalcularResumen(prisma, t, new Date());
  if (cajaR2(monto) > resumen.efectivo_esperado + 0.004) {
    return { ok: false, error: `No puedes retirar más de lo que hay en caja (${resumen.efectivo_esperado.toFixed(2)}).` };
  }
  const r = await prisma.retiros_caja.create({
    data: { turno_id: t.id, fecha: new Date(), monto: cajaR2(monto), concepto, usuario_id: usuario.id },
  });
  return { ok: true, data: { id: r.id } };
}

export async function cajaCerrarTurno(prisma: any, input: any): Promise<ResultadoCaja> {
  const usuario = await cajaUsuarioActivo(prisma, input?.usuario_id);
  if (!usuario) return { ok: false, error: 'Usuario no autorizado' };
  const contado = Number(input?.efectivo_contado);
  if (input?.efectivo_contado === '' || input?.efectivo_contado == null || !Number.isFinite(contado) || contado < 0) {
    return { ok: false, error: 'Escribe el efectivo que contaste en caja (0 o más)' };
  }
  const notas = String(input?.notas ?? '').trim() || null;

  const t = await prisma.turnos.findFirst({ where: { estado: 'abierto' } });
  if (!t) return { ok: false, error: 'No hay un turno abierto' };

  const ahora = new Date();
  const resumen = await cajaCalcularResumen(prisma, t, ahora);
  const diferencia = cajaR2(contado - resumen.efectivo_esperado);

  // updateMany con estado=abierto evita cerrar dos veces si llegan dos peticiones a la vez
  const upd = await prisma.turnos.updateMany({
    where: { id: t.id, estado: 'abierto' },
    data: {
      estado: 'cerrado',
      cerrado_en: ahora,
      cerrado_por: usuario.id,
      efectivo_esperado: resumen.efectivo_esperado,
      efectivo_contado: cajaR2(contado),
      diferencia,
      notas,
      resumen_cierre: JSON.stringify(resumen),
    },
  });
  if (upd.count === 0) return { ok: false, error: 'El turno ya estaba cerrado' };

  const nombres = await cajaNombres(prisma, [t.abierto_por, usuario.id]);
  const cerrado = await prisma.turnos.findUnique({ where: { id: t.id } });
  return { ok: true, data: cajaFormatTurno(cerrado, nombres) };
}

// Historial de cortes: solo administradores
export async function cajaHistorial(prisma: any, input: any): Promise<ResultadoCaja> {
  const usuario = await cajaUsuarioActivo(prisma, input?.usuario_id);
  if (!usuario) return { ok: false, error: 'Usuario no autorizado' };
  if (usuario.rol !== 'admin') return { ok: false, error: 'Solo un administrador puede ver el historial de cortes' };

  const parse = (s: string) => {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  };
  const hoy = new Date();
  const fin = input?.end ? parse(input.end) : new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate(), 0, 0, 0, 0);
  const ini = input?.start ? parse(input.start) : new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() - 30, 0, 0, 0, 0);
  if (isNaN(ini.getTime()) || isNaN(fin.getTime())) return { ok: false, error: 'Fechas inválidas (YYYY-MM-DD)' };
  if (fin < ini) return { ok: false, error: 'La fecha fin no puede ser anterior a la de inicio' };
  const finExcl = new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() + 1, 0, 0, 0, 0);

  const turnos = await prisma.turnos.findMany({
    where: { estado: 'cerrado', abierto_en: { gte: ini, lt: finExcl } },
    orderBy: { abierto_en: 'desc' },
    take: 200,
  });
  const nombres = await cajaNombres(prisma, turnos.flatMap((t: any) => [t.abierto_por, t.cerrado_por]));
  return { ok: true, data: turnos.map((t: any) => cajaFormatTurno(t, nombres)) };
}
