// Cancelación total de una venta (la misma lógica existe en main/background.ts para el build empaquetado).
//
// - La venta NO se borra: queda con estado "cancelada", fecha, usuario y motivo.
// - Se repone el stock de cada producto y se registra un movimiento de entrada por cada línea.
// - Todo ocurre en una transacción: o se cancela completa o no cambia nada.
// - Permisos: admin cancela cualquiera; los demás solo sus propias ventas del mismo día.
//   (El usuario llega desde el cliente: la app no maneja sesiones de servidor.)

export type ResultadoCancelacion = { ok: boolean; error?: string; data?: any };

export async function cancelarVenta(prisma: any, input: any): Promise<ResultadoCancelacion> {
  const ventaId = Number(input?.venta_id);
  const motivo = String(input?.motivo ?? '').trim();
  const usuarioId = Number(input?.usuario_id);

  if (!ventaId) return { ok: false, error: 'Venta inválida' };
  if (motivo.length < 3) return { ok: false, error: 'Escribe el motivo de la cancelación' };
  if (!usuarioId) return { ok: false, error: 'Usuario no identificado' };

  const usuario = await prisma.usuarios.findUnique({ where: { id: usuarioId } });
  if (!usuario || !usuario.activo) return { ok: false, error: 'Usuario no autorizado' };

  const venta = await prisma.ventas.findUnique({
    where: { id: ventaId },
    include: { detalle: { include: { presentacion: true } } },
  });
  if (!venta) return { ok: false, error: 'Venta no encontrada' };
  if (venta.estado === 'cancelada') return { ok: false, error: 'La venta ya estaba cancelada' };

  if (usuario.rol !== 'admin') {
    const mismoDia = new Date(venta.fecha).toDateString() === new Date().toDateString();
    if (venta.usuario_id !== usuario.id || !mismoDia) {
      return { ok: false, error: 'Solo un administrador puede cancelar ventas de otros usuarios o de días anteriores' };
    }
  }

  try {
    await prisma.$transaction(async (tx: any) => {
      // updateMany con estado=completada evita cancelar dos veces si llegan dos peticiones a la vez
      const upd = await tx.ventas.updateMany({
        where: { id: ventaId, estado: 'completada' },
        data: { estado: 'cancelada', cancelada_en: new Date(), cancelada_por: usuario.id, motivo_cancelacion: motivo },
      });
      if (upd.count === 0) throw new Error('YA_CANCELADA');

      const porProducto: Record<number, number> = {};
      for (const d of venta.detalle) {
        const base = Number(d.cantidad_presentacion || 0) * Number(d.presentacion?.factor_a_base ?? 1);
        porProducto[d.producto_id] = (porProducto[d.producto_id] || 0) + base;
        await tx.inventario_movimientos.create({
          data: {
            producto_id: d.producto_id,
            presentacion_id: d.presentacion_id,
            tipo_movimiento: 'entrada',
            cantidad_base: base,
            fecha: new Date(),
            comentario: `Cancelación de venta #${ventaId}`,
          },
        });
      }
      for (const pid of Object.keys(porProducto).map(Number)) {
        await tx.productos.update({ where: { id: pid }, data: { stock_actual: { increment: porProducto[pid] } } });
      }
    });
  } catch (e: any) {
    if (e?.message === 'YA_CANCELADA') return { ok: false, error: 'La venta ya estaba cancelada' };
    throw e;
  }
  return { ok: true, data: { id: ventaId, total: Number(venta.total) } };
}
