import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient } from '@prisma/client';
import { cajaAbrirTurno, cajaCerrarTurno, cajaHistorial, cajaRegistrarRetiro, cajaTurnoActual } from '../../../../shared/caja';

const g = global as unknown as { prisma?: PrismaClient };
const prisma = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== 'production') g.prisma = prisma;

// GET  /api/caja/turno      -> turno abierto con desglose en vivo (data: null si no hay)
// POST /api/caja/abrir      -> { usuario_id, fondo_inicial }
// POST /api/caja/retiro     -> { usuario_id, monto, concepto }
// POST /api/caja/cerrar     -> { usuario_id, efectivo_contado, notas }
// GET  /api/caja/historial  -> ?usuario_id=&start=&end=  (solo admin)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const accion = String(req.query.accion);
  try {
    let r;
    if (accion === 'turno' && req.method === 'GET') r = await cajaTurnoActual(prisma);
    else if (accion === 'abrir' && req.method === 'POST') r = await cajaAbrirTurno(prisma, req.body);
    else if (accion === 'retiro' && req.method === 'POST') r = await cajaRegistrarRetiro(prisma, req.body);
    else if (accion === 'cerrar' && req.method === 'POST') r = await cajaCerrarTurno(prisma, req.body);
    else if (accion === 'historial' && req.method === 'GET') {
      r = await cajaHistorial(prisma, { usuario_id: req.query.usuario_id, start: req.query.start, end: req.query.end });
    } else return res.status(404).json({ error: 'Ruta de caja no encontrada' });

    if (!r.ok) return res.status(400).json({ error: r.error });
    return res.status(200).json({ ok: true, data: r.data });
  } catch (e) {
    console.error('caja error:', e);
    return res.status(500).json({ error: 'Error en la caja' });
  }
}
