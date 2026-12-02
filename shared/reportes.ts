// Agrupación de ventas para los reportes. Fuente ÚNICA: la usan main/background.ts y la Next API de desarrollo.
// Cada venta debe incluir: detalle { producto, presentacion }.
//
// Las cantidades se expresan en la UNIDAD BASE del producto (kg, pieza o bulto): una venta de
// "2.5 kg suelto + 1 costal de 20 kg" suma 22.5 kg, no "3.5". Los precios son por unidad base.

export type FilaProducto = {
  productoId: number;
  nombre: string;
  unidad: string; // unidad base del producto
  cantidad: number; // en unidad base
  precioVenta: number; // por unidad base, antes de descuento
  descuentoPorcentaje: number;
  precioFinal: number; // por unidad base, después de descuento
  costo: number;
  ganancia: number;
  margenPorcentaje: number;
};

export type DiaAgrupado = {
  fecha: string;
  ventas: number;
  totalSinDescuento: number;
  totalConDescuento: number;
};

export type PorMetodoPago = Record<string, { ventas: number; total: number }>;

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// Importe final (con descuento) de cada línea de una venta, a centavos, de forma que las líneas
// sumen EXACTAMENTE el total cobrado (venta.total). El residuo de redondeo va a la última línea.
// Así los reportes cuadran al centavo con lo cobrado y con el corte de caja.
function finalesPorLinea(venta: any): number[] {
  const lineas: any[] = venta.detalle || [];
  const descPct = Number(venta.descuento_porcentaje || 0);
  const finales = lineas.map((d) => r2(Number(d.subtotal || 0) * (1 - descPct / 100)));
  if (finales.length > 0) {
    const resto = r2(Number(venta.total || 0) - finales.reduce((a, b) => a + b, 0));
    finales[finales.length - 1] = r2(finales[finales.length - 1] + resto);
  }
  return finales;
}

export function agruparVentas(ventas: any[]) {
  const byProduct: Record<string, FilaProducto> = {};
  const byDay: Record<string, DiaAgrupado> = {};
  const porMetodoPago: PorMetodoPago = { efectivo: { ventas: 0, total: 0 }, tarjeta: { ventas: 0, total: 0 }, transferencia: { ventas: 0, total: 0 } };
  let totalSinDescuento = 0;
  let totalConDescuento = 0;

  for (const venta of ventas) {
    const ventaTotal = Number(venta.total || 0);
    totalSinDescuento += Number(venta.subtotal || 0);
    totalConDescuento += ventaTotal;

    const metodo = String(venta.metodo_pago || 'efectivo');
    if (!porMetodoPago[metodo]) porMetodoPago[metodo] = { ventas: 0, total: 0 };
    porMetodoPago[metodo].ventas += 1;
    porMetodoPago[metodo].total += ventaTotal;

    const dk = dayKey(new Date(venta.fecha));
    if (!byDay[dk]) byDay[dk] = { fecha: dk, ventas: 0, totalSinDescuento: 0, totalConDescuento: 0 };
    byDay[dk].ventas += 1;
    byDay[dk].totalConDescuento += ventaTotal; // lo cobrado, sin deriva de redondeo

    const finales = finalesPorLinea(venta);
    let idx = -1;
    for (const d of venta.detalle || []) {
      idx += 1;
      const cantPres = Number(d.cantidad_presentacion || 0);
      const subtotal = Number(d.subtotal || 0);
      const subtotalFinal = finales[idx];
      const factor = Number(d.presentacion?.factor_a_base ?? 1);
      const cantBase = cantPres * factor; // cantidad en unidad base

      byDay[dk].totalSinDescuento += subtotal;

      const key = String(d.producto_id);
      if (!byProduct[key]) {
        byProduct[key] = {
          productoId: d.producto_id,
          nombre: d.producto?.nombre || 'Producto',
          unidad: d.producto?.unidad_base || '',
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
      const precioCompra = Number(d.precio_compra ?? d.producto?.precio_compra ?? 0);
      item.costo += cantBase * precioCompra;

      // Promedios ponderados por cantidad base (precio por unidad base)
      const nuevaCantidad = item.cantidad + cantBase;
      if (nuevaCantidad > 0) {
        const pv = cantBase > 0 ? subtotal / cantBase : 0;
        const pf = cantBase > 0 ? subtotalFinal / cantBase : 0;
        item.precioVenta = (item.precioVenta * item.cantidad + pv * cantBase) / nuevaCantidad;
        item.precioFinal = (item.precioFinal * item.cantidad + pf * cantBase) / nuevaCantidad;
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
    numVentas: ventas.length,
    porMetodoPago,
    resumenDescuentos: {
      totalSinDescuento,
      totalConDescuento,
      diferenciaDinero,
      perdidaMargenPorcentaje: totalSinDescuento > 0 ? (diferenciaDinero / totalSinDescuento) * 100 : 0,
    },
  };
}
