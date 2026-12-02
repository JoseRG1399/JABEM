import { PrismaClient } from '@prisma/client';
import { agruparVentas } from '../../../../shared/reportes';

const prisma = new PrismaClient();

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });

  try {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const ventas = await prisma.ventas.findMany({
      where: { fecha: { gte: todayStart, lte: todayEnd }, estado: 'completada' },
      include: { detalle: { include: { producto: true, presentacion: true } } },
    });

    const { byProduct, resumenDescuentos, numVentas, porMetodoPago } = agruparVentas(ventas);
    const canc = await prisma.ventas.aggregate({
      where: { fecha: { gte: todayStart, lte: todayEnd }, estado: 'cancelada' },
      _count: true,
      _sum: { total: true },
    });
    const cancelaciones = { n: canc._count, total: Number(canc._sum.total || 0) };
    return res.status(200).json({ fecha: new Date(), filas: byProduct, resumenDescuentos, numVentas, porMetodoPago, cancelaciones });
  } catch (error) {
    console.error('Error ventas-dia:', error);
    return res.status(500).json({ error: 'Error al obtener reporte de ventas del día' });
  }
}
