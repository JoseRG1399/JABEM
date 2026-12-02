import { PrismaClient } from '@prisma/client';
import { ajustarStock } from '../../../../shared/inventario';

const prisma = new PrismaClient();

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }
  try {
    // La lógica vive en shared/inventario.ts (la misma que usa el IPC de la app empaquetada)
    const r = await ajustarStock(prisma, req.body);
    if (!r.ok) return res.status(r.status || 400).json({ error: r.error });
    return res.status(200).json(r.data);
  } catch (error) {
    console.error('Error ajustar stock:', error);
    return res.status(500).json({ error: 'Error al ajustar stock' });
  }
}
