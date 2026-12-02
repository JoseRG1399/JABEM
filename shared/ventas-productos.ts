// Productos disponibles en la pantalla de ventas. La usan el IPC de main/background.ts (app empaquetada)
// y la Next API de desarrollo. No debe importar nada externo: recibe Prisma por parámetro.
// `vendidos` = en cuántas líneas de venta completada aparece el producto (sirve para ordenar los botones).
export async function listarProductosVenta(prisma: any): Promise<any[]> {
  const productos = await prisma.productos.findMany({
    where: { stock_actual: { gt: 0 } },
    include: {
      categoria: true,
      presentaciones: { where: { activo: true }, orderBy: { es_default: "desc" } },
    },
    orderBy: { nombre: "asc" },
  });

  const conteo: Record<number, number> = {};
  try {
    const grupos = await prisma.detalle_venta.groupBy({
      by: ["producto_id"],
      where: { venta: { estado: "completada" } },
      _count: { _all: true },
    });
    grupos.forEach((g: any) => (conteo[g.producto_id] = g._count._all));
  } catch (error) {
    // El orden es secundario: si falla, se puede vender igual (quedan por nombre)
    console.error("No se pudo contar los más vendidos:", error);
  }

  return productos.map((p: any) => ({ ...p, vendidos: conteo[p.id] || 0 }));
}
