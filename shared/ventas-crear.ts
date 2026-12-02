// Creación de una venta. Fuente ÚNICA de la lógica: la usan el IPC de main/background.ts (app empaquetada)
// y la Next API de desarrollo (renderer/pages/api/sales). Solo importa de shared/: recibe Prisma por parámetro.
//
// - Solo la venta suelta (kg, metro o litro con equivalencia 1, p. ej. "Kg suelto") admite fracciones
//   (hasta 3 decimales); las demás presentaciones se venden por unidades completas.
// - Totales a centavos (línea, subtotal, descuento y total) para que lo cobrado coincida con lo mostrado.
// - El descuento de stock es condicional dentro de la transacción: dos ventas simultáneas no pueden
//   dejar el stock en negativo.

import { abreviaturaUnidad, esVentaSuelta } from './unidades';

export type ResultadoVenta = { ok: boolean; error?: string; status?: number; details?: any; data?: any };

// Redondeo a centavos (mitad hacia arriba) sin el error de coma flotante: 29.995 -> 30.00
export function redondearCentavos(n: number): number {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Number(Math.round(Number(x.toFixed(8) + 'e2')) + 'e-2');
}

const fallo = (error: string, status = 400, details?: any): ResultadoVenta => ({ ok: false, error, status, ...(details ? { details } : {}) });

export async function crearVenta(prisma: any, input: any): Promise<ResultadoVenta> {
  const { usuario_id, metodo_pago, items, descuento_porcentaje } = input || {};
  if (!usuario_id || !metodo_pago || !Array.isArray(items) || items.length === 0) return fallo('Datos incompletos');

  for (const it of items) {
    const c = Number(it && it.cantidad);
    if (!it || !Number.isFinite(c) || c <= 0 || !Number(it.presentacion_id)) return fallo('Cantidad o presentación inválida en el carrito');
  }
  const descPct = Number(descuento_porcentaje || 0);
  if (!Number.isFinite(descPct) || descPct < 0 || descPct > 100) return fallo('El descuento debe estar entre 0 y 100');
  if (!['efectivo', 'tarjeta', 'transferencia'].includes(metodo_pago)) return fallo('Método de pago inválido');

  // 1) Presentaciones involucradas en una sola consulta
  const presentacionIds: number[] = Array.from(new Set(items.map((it: any) => Number(it.presentacion_id))));
  const presentaciones = await prisma.presentaciones_producto.findMany({ where: { id: { in: presentacionIds } }, include: { producto: true } });
  const presMap: Record<number, any> = {};
  presentaciones.forEach((p: any) => (presMap[p.id] = p));

  for (const pid of presentacionIds) {
    if (!presMap[pid]) return fallo(`Presentación ${pid} no encontrada`, 404);
    if (presMap[pid].activo === false) return fallo(`La presentación "${presMap[pid].nombre}" está desactivada`);
  }

  // 2) Cantidades válidas según el tipo de presentación
  for (const it of items) {
    const pr = presMap[Number(it.presentacion_id)];
    const c = Number(it.cantidad);
    if (esVentaSuelta(pr, pr.producto?.unidad_base)) {
      if (c < 0.001) return fallo(`"${pr.nombre}": la cantidad mínima es 0.001 ${abreviaturaUnidad(pr.unidad)}`);
      if (Math.abs(c * 1000 - Math.round(c * 1000)) > 1e-6) return fallo(`"${pr.nombre}": la cantidad admite hasta 3 decimales`);
    } else if (!Number.isInteger(c)) {
      return fallo(`"${pr.nombre}" se vende por unidades completas: la cantidad debe ser un número entero`);
    }
  }

  // 3) Demanda agregada por producto (unidad base), subtotal y detalle
  const demandaPorProducto: Record<number, number> = {};
  let subtotal = 0;
  const detalleData: any[] = [];
  for (const item of items) {
    const pid = Number(item.presentacion_id);
    const pres = presMap[pid];
    const cantidadPresentacion = Number(item.cantidad) || 0;
    const factorBase = Number(pres.factor_a_base) || 1;
    demandaPorProducto[pres.producto_id] = (demandaPorProducto[pres.producto_id] || 0) + factorBase * cantidadPresentacion;

    const itemSubtotal = redondearCentavos(Number(pres.precio_unitario) * cantidadPresentacion);
    subtotal += itemSubtotal;
    detalleData.push({
      producto_id: pres.producto_id,
      presentacion_id: pid,
      cantidad_presentacion: cantidadPresentacion,
      precio_unitario: Number(pres.precio_unitario),
      // costo al momento de la venta: los reportes históricos no cambian si luego cambia el costo
      precio_compra: Number((pres.producto && pres.producto.precio_compra) || 0),
      subtotal: itemSubtotal,
    });
  }

  // 4) Verificación previa de stock (mensaje claro); la garantía real está en la transacción
  const productIds = Object.keys(demandaPorProducto).map(Number);
  const productos = await prisma.productos.findMany({ where: { id: { in: productIds } } });
  const prodMap: Record<number, any> = {};
  productos.forEach((p: any) => (prodMap[p.id] = p));
  const insuficientes: any[] = [];
  for (const prodId of productIds) {
    const disponible = Number(prodMap[prodId]?.stock_actual || 0);
    const requerido = Number(demandaPorProducto[prodId] || 0);
    if (requerido > disponible) insuficientes.push({ producto_id: prodId, nombre: prodMap[prodId]?.nombre || 'Producto', disponible, requerido });
  }
  if (insuficientes.length > 0) return fallo('Stock insuficiente', 409, insuficientes);

  // 5) Totales y cambio
  subtotal = redondearCentavos(subtotal);
  const descuentoMonto = redondearCentavos((subtotal * descPct) / 100);
  const total = redondearCentavos(subtotal - descuentoMonto);
  let pagoRecibido: number | null = null;
  let cambio = 0;
  const pr = input.pago_recibido;
  if (metodo_pago === 'efectivo' && pr !== undefined && pr !== null && pr !== '') {
    pagoRecibido = Number(pr);
    if (!Number.isFinite(pagoRecibido) || pagoRecibido + 0.005 < total) return fallo('El pago recibido es menor al total de la venta');
    cambio = Math.round((pagoRecibido - total) * 100) / 100;
  }

  // 6) Venta, detalle, stock y movimientos en una sola transacción
  try {
    const venta = await prisma.$transaction(async (tx: any) => {
      const creada = await tx.ventas.create({
        data: {
          usuario_id: Number(usuario_id),
          fecha: new Date(),
          subtotal,
          descuento_porcentaje: descPct,
          descuento_monto: descuentoMonto,
          total,
          metodo_pago,
          detalle: { create: detalleData },
        },
        include: {
          detalle: { include: { producto: true, presentacion: true } },
          usuario: { select: { id: true, nombre: true, usuario: true } },
        },
      });

      // Decremento condicional: solo descuenta si todavía hay stock suficiente al escribir
      for (const prodId of productIds) {
        const requerido = Number(demandaPorProducto[prodId] || 0);
        if (requerido === 0) continue;
        const upd = await tx.productos.updateMany({
          where: { id: prodId, stock_actual: { gte: requerido - 1e-6 } },
          data: { stock_actual: { decrement: requerido } },
        });
        if (upd.count === 0) {
          const fresco = await tx.productos.findUnique({ where: { id: prodId } });
          const e: any = new Error('STOCK_INSUFICIENTE');
          e.detalle = [{ producto_id: prodId, nombre: fresco?.nombre || 'Producto', disponible: Number(fresco?.stock_actual || 0), requerido }];
          throw e;
        }
      }

      for (const d of detalleData) {
        const pres = presMap[d.presentacion_id];
        await tx.inventario_movimientos.create({
          data: {
            producto_id: d.producto_id,
            presentacion_id: d.presentacion_id,
            tipo_movimiento: 'salida',
            cantidad_base: (Number(pres.factor_a_base) || 1) * Number(d.cantidad_presentacion || 0),
            fecha: new Date(),
            comentario: `Venta #${creada.id}`,
          },
        });
      }
      return creada;
    });
    return { ok: true, data: { ...venta, subtotal, descuento_porcentaje: descPct, descuento_monto: descuentoMonto, pago_recibido: pagoRecibido, cambio } };
  } catch (e: any) {
    if (e && e.message === 'STOCK_INSUFICIENTE') return fallo('Stock insuficiente', 409, e.detalle);
    throw e;
  }
}
