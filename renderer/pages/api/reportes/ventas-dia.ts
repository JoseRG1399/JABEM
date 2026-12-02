import { PrismaClient } from '@prisma/client';
import { agruparVentas } from '../../../lib/reportes';

const prisma = new PrismaClient();

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });

  try {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const ventas = await prisma.ventas.findMany({
      where: { fecha: { gte: todayStart, lte: todayEnd } },
      include: { detalle: { include: { producto: true, presentacion: true } } },
    });

    const { byProduct, resumenDescuentos } = agruparVentas(ventas);
    return res.status(200).json({ fecha: new Date(), filas: byProduct, resumenDescuentos });
  } catch (error) {
    console.error('Error ventas-dia:', error);
    return res.status(500).json({ error: 'Error al obtener reporte de ventas del día' });
  }
}
