-- AlterTable: cancelación total de ventas (estado + auditoría)
ALTER TABLE "Ventas" ADD COLUMN "estado" TEXT NOT NULL DEFAULT 'completada';
ALTER TABLE "Ventas" ADD COLUMN "cancelada_en" DATETIME;
ALTER TABLE "Ventas" ADD COLUMN "cancelada_por" INTEGER;
ALTER TABLE "Ventas" ADD COLUMN "motivo_cancelacion" TEXT;
