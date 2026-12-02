// Agrupación de ventas para los reportes (espejo de la lógica del IPC en main/background.ts).
// Cada venta debe incluir: detalle { producto, presentacion }.

export type FilaProducto = {
  productoId: number;
  nombre: string;
  cantidad: number;
  precioVenta: number;
  descuentoPorcentaje: number;
  precioFinal: number;
  costo: number;
  ganancia: number;
  margenPorcentaje: number;
};

export type DiaAgrupado = {
  fecha: string;
  cantidad: number;
  totalSinDescuento: number;
  totalConDescuento: number;
};

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function agruparVentas(ventas: any[]) {
  const byProduct: Record<string, FilaProducto> = {};
  const byDay: Record<string, DiaAgrupado> = {};
  let totalSinDescuento = 0;
  let totalConDescuento = 0;

  for (const venta of ventas) {
    const descPct = Number(venta.descuento_porcentaje || 0);
    totalSinDescuento += Number(venta.subtotal || 0);
    totalConDescuento += Number(venta.total || 0);

    const dk = dayKey(new Date(venta.fecha));
    if (!byDay[dk]) byDay[dk] = { fecha: dk, cantidad: 0, totalSinDescuento: 0, totalConDescuento: 0 };

    for (const d of venta.detalle || []) {
      const cant = Number(d.cantidad_presentacion || 0);
      const subtotal = Number(d.subtotal || 0);
      const subtotalFinal = subtotal * (1 - descPct / 100);

      byDay[dk].cantidad += cant;
      byDay[dk].totalSinDescuento += subtotal;
      byDay[dk].totalConDescuento += subtotalFinal;

      const key = String(d.producto_id);
      if (!byProduct[key]) {
        byProduct[key] = {
          productoId: d.producto_id,
          nombre: d.producto?.nombre || 'Producto',
          cantidad: 0,
          precioVenta: 0,
          descuentoPorcentaje: 0,
          precioFinal: 0,
          costo: 0,
          ganancia: 0,
          margenPorcentaje: 0,
        };
      }
      const item = byProduct[key];

      // Costo guardado en la venta (histórico); si no existe, el costo actual del producto
      const factor = Number(d.presentacion?.factor_a_base ?? 1);
      const precioCompra = Number(d.precio_compra ?? d.producto?.precio_compra ?? 0);
      item.costo += factor * cant * precioCompra;

      // Promedios ponderados por cantidad
      const nuevaCantidad = item.cantidad + cant;
      if (nuevaCantidad > 0) {
        const pv = cant > 0 ? subtotal / cant : 0;
        const pf = cant > 0 ? subtotalFinal / cant : 0;
        item.precioVenta = (item.precioVenta * item.cantidad + pv * cant) / nuevaCantidad;
        item.precioFinal = (item.precioFinal * item.cantidad + pf * cant) / nuevaCantidad;
      }
      item.cantidad = nuevaCantidad;
      if (item.precioVenta > 0) {
        item.descuentoPorcentaje = ((item.precioVenta - item.precioFinal) / item.precioVenta) * 100;
      }
      const ingreso = item.precioFinal * item.cantidad;
      item.ganancia = ingreso - item.costo;
      item.margenPorcentaje = ingreso > 0 ? (item.ganancia / ingreso) * 100 : 0;
    }
  }

  const diferenciaDinero = totalSinDescuento - totalConDescuento;
  return {
    byProduct: Object.values(byProduct),
    byDay: Object.values(byDay).sort((a, b) => a.fecha.localeCompare(b.fecha)),
    resumenDescuentos: {
      totalSinDescuento,
      totalConDescuento,
      diferenciaDinero,
      perdidaMargenPorcentaje: totalSinDescuento > 0 ? (diferenciaDinero / totalSinDescuento) * 100 : 0,
    },
  };
}
