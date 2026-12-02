import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { autenticar } from '../../../../shared/auth';

const prisma = new PrismaClient();

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido' });
  }
  try {
    const r = await autenticar(prisma, (pw, h) => bcrypt.compare(pw, h), req.body || {});
    if (!r.ok) return res.status(r.status || 401).json({ error: r.error });
    // Devolver solo los datos necesarios
    return res.status(200).json(r.data);
  } catch (error) {
    return res.status(500).json({ error: 'Error interno' });
  }
}
