import { NextApiRequest, NextApiResponse } from "next";
import { PrismaClient } from "@prisma/client";
import { crearVenta } from "../../../../shared/ventas-crear";

const prisma = new PrismaClient();

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method === "POST") {
    return handleCreateSale(req, res);
  } else if (req.method === "GET") {
    return handleGetSales(req, res);
  } else {
    return res.status(405).json({ message: "Method not allowed" });
  }
}

async function handleCreateSale(req: NextApiRequest, res: NextApiResponse) {
  try {
    // La lógica vive en shared/ventas-crear.ts (la misma que usa el IPC de la app empaquetada)
    const r = await crearVenta(prisma, req.body);
    if (!r.ok) {
      return res.status(r.status || 400).json({ message: r.error, error: r.error, ...(r.details ? { details: r.details } : {}) });
    }
    return res.status(200).json(r.data);
  } catch (error) {
    console.error("Error creating sale:", error);
    return res.status(500).json({ message: "Error al crear la venta", error: error.message });
  }
}

async function handleGetSales(req: NextApiRequest, res: NextApiResponse) {
  try {
    const { limit, offset, fecha_inicio, fecha_fin } = req.query;

    const where: any = {};
    
    if (fecha_inicio || fecha_fin) {
      where.fecha = {};
      if (fecha_inicio) {
        where.fecha.gte = new Date(fecha_inicio as string);
      }
      if (fecha_fin) {
        where.fecha.lte = new Date(fecha_fin as string);
      }
    }

    const ventas = await prisma.ventas.findMany({
      where,
      include: {
        detalle: {
          include: {
            producto: true,
            presentacion: true,
          },
        },
        usuario: {
          select: {
            id: true,
            nombre: true,
            usuario: true,
          },
        },
      },
      orderBy: {
        fecha: "desc",
      },
      take: limit ? parseInt(limit as string) : undefined,
      skip: offset ? parseInt(offset as string) : undefined,
    });

    return res.status(200).json(ventas);
  } catch (error) {
    console.error("Error fetching sales:", error);
    return res.status(500).json({ message: "Error al obtener las ventas" });
  }
}
