import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient } from '@prisma/client';
import { cancelarVenta } from '../../../../shared/ventas-cancelar';

const g = global as unknown as { prisma?: PrismaClient };
const prisma = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== 'production') g.prisma = prisma;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método no permitido' });
  try {
    const r = await cancelarVenta(prisma, req.body);
    if (!r.ok) return res.status(400).json({ error: r.error });
    return res.status(200).json({ ok: true, data: r.data });
  } catch (e) {
    console.error('cancelar venta:', e);
    return res.status(500).json({ error: 'No se pudo cancelar la venta' });
  }
}
