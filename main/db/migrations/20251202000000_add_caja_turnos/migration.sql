-- CreateTable
CREATE TABLE "Turnos" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "abierto_en" DATETIME NOT NULL,
    "abierto_por" INTEGER NOT NULL,
    "fondo_inicial" DECIMAL NOT NULL DEFAULT 0,
    "estado" TEXT NOT NULL DEFAULT 'abierto',
    "cerrado_en" DATETIME,
    "cerrado_por" INTEGER,
    "efectivo_esperado" DECIMAL,
    "efectivo_contado" DECIMAL,
    "diferencia" DECIMAL,
    "notas" TEXT,
    "resumen_cierre" TEXT
);

-- CreateTable
CREATE TABLE "Retiros_caja" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "turno_id" INTEGER NOT NULL,
    "fecha" DATETIME NOT NULL,
    "monto" DECIMAL NOT NULL,
    "concepto" TEXT NOT NULL,
    "usuario_id" INTEGER NOT NULL,
    CONSTRAINT "Retiros_caja_turno_id_fkey" FOREIGN KEY ("turno_id") REFERENCES "Turnos" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "Turnos_estado_idx" ON "Turnos"("estado");

-- CreateIndex
CREATE INDEX "Turnos_abierto_en_idx" ON "Turnos"("abierto_en");

-- CreateIndex
CREATE INDEX "Retiros_caja_turno_id_idx" ON "Retiros_caja"("turno_id");
