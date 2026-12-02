import { PrismaClient } from '@prisma/client';
import { agruparVentas } from '../../../../shared/reportes';

const prisma = new PrismaClient();

function parseLocalDate(dStr: string) {
  // "2025-10-05" -> Date en local 00:00:00
  const [y, m, d] = dStr.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const { start, end } = req.query;
    if (!start || !end) return res.status(400).json({ error: 'start y end son requeridos (YYYY-MM-DD)' });

    const startDate = parseLocalDate(String(start));
    const endDate = parseLocalDate(String(end));
    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      return res.status(400).json({ error: 'Fechas inválidas (YYYY-MM-DD)' });
    }
    if (endDate < startDate) return res.status(400).json({ error: 'La fecha fin no puede ser anterior a la de inicio' });

    // Intervalo semiabierto [start, día siguiente a end)
    const endExclusive = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() + 1, 0, 0, 0, 0);

    const ventas = await prisma.ventas.findMany({
      where: { fecha: { gte: startDate, lt: endExclusive }, estado: 'completada' },
      include: { detalle: { include: { producto: true, presentacion: true } } },
    });

    const { byDay, byProduct, resumenDescuentos, numVentas, porMetodoPago } = agruparVentas(ventas);
    byProduct.sort((a, b) => b.precioFinal * b.cantidad - a.precioFinal * a.cantidad);
    const canc = await prisma.ventas.aggregate({
      where: { fecha: { gte: startDate, lt: endExclusive }, estado: 'cancelada' },
      _count: true,
      _sum: { total: true },
    });
    const cancelaciones = { n: canc._count, total: Number(canc._sum.total || 0) };

    return res.status(200).json({
      start: startDate.toISOString(),
      end: new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 23, 59, 59, 999).toISOString(),
      byDay,
      byProduct,
      resumenDescuentos,
      numVentas,
      porMetodoPago,
      cancelaciones,
    });
  } catch (error) {
    console.error('Error ventas-historico:', error);
    return res.status(500).json({ error: 'Error al obtener reporte histórico' });
  }
}
