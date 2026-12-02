import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient } from '@prisma/client';

const g = global as unknown as { prisma?: PrismaClient };
const prisma = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== 'production') g.prisma = prisma;

const hoyStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const parseLocal = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
};

// GET /api/sales/historial?start=YYYY-MM-DD&end=YYYY-MM-DD&estado=todas|completada|cancelada
// Por omisión: ventas de hoy.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const start = String(req.query.start || hoyStr());
    const end = String(req.query.end || start);
    const s = parseLocal(start);
    const e = parseLocal(end);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return res.status(400).json({ error: 'Fechas inválidas (YYYY-MM-DD)' });
    if (e < s) return res.status(400).json({ error: 'La fecha fin no puede ser anterior a la de inicio' });
    const endExclusive = new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1, 0, 0, 0, 0);

    const where: any = { fecha: { gte: s, lt: endExclusive } };
    const estado = String(req.query.estado || 'todas');
    if (estado === 'completada' || estado === 'cancelada') where.estado = estado;

    const ventas = await prisma.ventas.findMany({
      where,
      orderBy: { fecha: 'desc' },
      take: 500,
      include: {
        usuario: { select: { id: true, nombre: true, usuario: true } },
        detalle: { include: { producto: true, presentacion: true } },
      },
    });

    const ids = Array.from(new Set(ventas.map((v) => v.cancelada_por).filter((x): x is number => !!x)));
    const us = ids.length ? await prisma.usuarios.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true } }) : [];
    const nombres: Record<number, string> = {};
    us.forEach((u) => (nombres[u.id] = u.nombre));

    return res.status(200).json({
      ok: true,
      data: ventas.map((v) => ({ ...v, cancelada_por_nombre: v.cancelada_por ? nombres[v.cancelada_por] || null : null })),
    });
  } catch (error) {
    console.error('historial ventas:', error);
    return res.status(500).json({ error: 'Error al obtener el historial de ventas' });
  }
}
