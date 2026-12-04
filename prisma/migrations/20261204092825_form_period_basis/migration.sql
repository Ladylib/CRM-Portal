-- CreateEnum
CREATE TYPE "PeriodBasis" AS ENUM ('TAX_YEAR', 'ACCOUNTING_PERIOD');

-- AlterTable
ALTER TABLE "TaxFormType" ADD COLUMN     "periodBasis" "PeriodBasis" NOT NULL DEFAULT 'TAX_YEAR';
