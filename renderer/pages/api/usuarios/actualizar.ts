import { PrismaClient } from '@prisma/client';
import { actualizarUsuario } from '../../../../shared/usuarios';

const prisma = new PrismaClient();

export default async function handler(req, res) {
  if (req.method !== 'PUT') {
    return res.status(405).json({ error: 'Método no permitido' });
  }
  try {
    const r = await actualizarUsuario(prisma, req.body);
    if (!r.ok) return res.status(r.status || 400).json({ error: r.error });
    return res.status(200).json({ ok: true });
  } catch (error) {
    return res.status(500).json({ error: 'Error interno' });
  }
}
