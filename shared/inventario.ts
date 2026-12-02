// Ajuste de inventario (entrada / salida / ajuste directo). Fuente ÚNICA: la usan main/background.ts y la Next API de desarrollo.
// Stock y movimiento en UNA transacción; entrada/salida con increment/decrement atómicos y la salida solo procede con stock suficiente.

export type ResultadoInventario = { ok: boolean; error?: string; status?: number; data?: any };

export async function ajustarStock(prisma: any, input: any): Promise<ResultadoInventario> {
  const { producto_id, presentacion_id, cantidad, tipo, razon } = input || {};
  if (!producto_id || !cantidad || !tipo) return { ok: false, status: 400, error: 'Faltan campos requeridos' };
  if (!['entrada', 'salida', 'ajuste'].includes(tipo)) return { ok: false, status: 400, error: 'Tipo de movimiento inválido' };
  const qty = Number(cantidad);
  if (!Number.isFinite(qty) || qty <= 0) return { ok: false, status: 400, error: 'Cantidad inválida' };

  const pid = Number(producto_id);
  try {
    const movimiento = await prisma.$transaction(async (tx: any) => {
      const producto = await tx.productos.findUnique({ where: { id: pid } });
      if (!producto) throw new Error('PRODUCTO_NO_ENCONTRADO');
      const anterior = Number(producto.stock_actual || 0);
      let comentario = razon || '';

      if (tipo === 'entrada') {
        await tx.productos.update({ where: { id: pid }, data: { stock_actual: { increment: qty } } });
      } else if (tipo === 'salida') {
        const upd = await tx.productos.updateMany({
          where: { id: pid, stock_actual: { gte: qty - 1e-6 } },
          data: { stock_actual: { decrement: qty } },
        });
        if (upd.count === 0) throw new Error('STOCK_NEGATIVO');
      } else {
        await tx.productos.update({ where: { id: pid }, data: { stock_actual: qty } });
        comentario = `${comentario ? comentario + ' — ' : ''}Stock anterior: ${anterior} → nuevo: ${qty}`;
      }

      return tx.inventario_movimientos.create({
        data: {
          producto_id: pid,
          presentacion_id: presentacion_id ? Number(presentacion_id) : null,
          tipo_movimiento: tipo,
          cantidad_base: qty,
          comentario,
          fecha: new Date(),
        },
      });
    });
    return { ok: true, data: { message: 'Stock actualizado', movimiento } };
  } catch (e: any) {
    if (e && e.message === 'PRODUCTO_NO_ENCONTRADO') return { ok: false, status: 404, error: 'Producto no encontrado' };
    if (e && e.message === 'STOCK_NEGATIVO') return { ok: false, status: 400, error: 'El stock no puede quedar negativo' };
    throw e;
  }
}
