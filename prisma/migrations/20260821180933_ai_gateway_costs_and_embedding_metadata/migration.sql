-- AlterTable
ALTER TABLE "brain_source_chunks" ADD COLUMN     "embedded_at" TIMESTAMP(3),
ADD COLUMN     "embedding_model" TEXT;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "cost_usd" DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "messages_organization_id_role_created_at_idx" ON "messages"("organization_id", "role", "created_at");
