-- NOTA (Fase 1): esta instalacion local de PostgreSQL 16 (via winget, sin
-- Stack Builder) no trae la extension pgvector instalada a nivel de sistema
-- operativo, y no hay una forma segura de instalarla automaticamente sin
-- descargar un binario de terceros sin verificar. Como esta fase todavia NO
-- agrega una columna `embedding` (su dimension depende del proveedor de
-- embeddings que se apruebe mas adelante, ver src/lib/ai/embedding-provider.ts),
-- `CREATE EXTENSION vector` se difiere a la fase en la que eso sea necesario.
-- Documentado en docs/IMPLEMENTATION_PLAN.md como decision/pendiente de Fase 1.

-- CreateEnum
CREATE TYPE "BrainVersionStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED');

-- CreateEnum
CREATE TYPE "BrainSourceType" AS ENUM ('MANUAL', 'FILE');

-- CreateEnum
CREATE TYPE "BrainSourceStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'ERROR');

-- CreateTable
CREATE TABLE "project_brains" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "draft_version_id" TEXT,
    "approved_version_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_brains_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brain_versions" (
    "id" TEXT NOT NULL,
    "brain_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "BrainVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "content" JSONB NOT NULL,
    "restored_from_id" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMP(3),
    "approved_by" TEXT,
    "approved_at" TIMESTAMP(3),

    CONSTRAINT "brain_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brain_sources" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "source_type" "BrainSourceType" NOT NULL,
    "status" "BrainSourceStatus" NOT NULL DEFAULT 'PENDING',
    "storage_path" TEXT,
    "mime_type" TEXT,
    "file_size_bytes" INTEGER,
    "extracted_text" TEXT,
    "error_message" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "brain_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brain_source_chunks" (
    "id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "token_count" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "brain_source_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_brains_project_id_key" ON "project_brains"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_brains_draft_version_id_key" ON "project_brains"("draft_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "project_brains_approved_version_id_key" ON "project_brains"("approved_version_id");

-- CreateIndex
CREATE INDEX "project_brains_organization_id_idx" ON "project_brains"("organization_id");

-- CreateIndex
CREATE INDEX "brain_versions_organization_id_idx" ON "brain_versions"("organization_id");

-- CreateIndex
CREATE INDEX "brain_versions_brain_id_idx" ON "brain_versions"("brain_id");

-- CreateIndex
CREATE UNIQUE INDEX "brain_versions_brain_id_version_number_key" ON "brain_versions"("brain_id", "version_number");

-- CreateIndex
CREATE INDEX "brain_sources_project_id_idx" ON "brain_sources"("project_id");

-- CreateIndex
CREATE INDEX "brain_sources_organization_id_idx" ON "brain_sources"("organization_id");

-- CreateIndex
CREATE INDEX "brain_source_chunks_source_id_idx" ON "brain_source_chunks"("source_id");

-- CreateIndex
CREATE INDEX "brain_source_chunks_project_id_idx" ON "brain_source_chunks"("project_id");

-- CreateIndex
CREATE INDEX "brain_source_chunks_organization_id_idx" ON "brain_source_chunks"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "brain_source_chunks_source_id_chunk_index_key" ON "brain_source_chunks"("source_id", "chunk_index");

-- AddForeignKey
ALTER TABLE "project_brains" ADD CONSTRAINT "project_brains_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_brains" ADD CONSTRAINT "project_brains_draft_version_id_fkey" FOREIGN KEY ("draft_version_id") REFERENCES "brain_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_brains" ADD CONSTRAINT "project_brains_approved_version_id_fkey" FOREIGN KEY ("approved_version_id") REFERENCES "brain_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brain_versions" ADD CONSTRAINT "brain_versions_brain_id_fkey" FOREIGN KEY ("brain_id") REFERENCES "project_brains"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brain_versions" ADD CONSTRAINT "brain_versions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brain_versions" ADD CONSTRAINT "brain_versions_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brain_sources" ADD CONSTRAINT "brain_sources_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brain_sources" ADD CONSTRAINT "brain_sources_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brain_source_chunks" ADD CONSTRAINT "brain_source_chunks_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "brain_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
