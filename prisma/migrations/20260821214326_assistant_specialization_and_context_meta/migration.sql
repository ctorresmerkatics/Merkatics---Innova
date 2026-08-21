-- AlterTable
ALTER TABLE "assistant_profiles" ADD COLUMN     "diagnostic_questions" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "escalates_to" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "example_deliverables" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "mission" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "objectives" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "output_formats" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "professional_profile" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "quality_criteria" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recommended_model" TEXT NOT NULL DEFAULT 'economy',
ADD COLUMN     "required_info" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "responsibilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "task_types" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "context_meta" JSONB;
