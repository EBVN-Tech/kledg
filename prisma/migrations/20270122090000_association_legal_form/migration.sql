-- Association loi 1901 as a legal form, with its optional RNA number
-- (Répertoire national des associations: "W" + 9 digits, checked by the
-- application, lib/companies/rna.ts).
--
-- Only adds the enum value and a nullable column: no default, no backfill,
-- existing companies are unchanged.

ALTER TYPE "CompanyLegalType" ADD VALUE 'ASSOCIATION';

ALTER TABLE "companies" ADD COLUMN "rna" TEXT;
