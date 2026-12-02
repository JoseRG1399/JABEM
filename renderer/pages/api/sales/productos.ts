import { NextApiRequest, NextApiResponse } from "next";
import { PrismaClient } from "@prisma/client";
import { listarProductosVenta } from "../../../../shared/ventas-productos";

const prisma = new PrismaClient();

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "GET") {
    return res.status(405).json({ message: "Method not allowed" });
  }

  try {
    return res.status(200).json(await listarProductosVenta(prisma));
  } catch (error) {
    console.error("Error fetching products:", error);
    return res.status(500).json({ message: "Error al obtener productos" });
  }
}
