-- The "Fonds dédiés" analytic axis of an association (ANC 2018-06 art. 132-1):
-- its tags are the projects whose dedicated funds are followed. A fund is a
-- tag, there is no fund table. The axis is marked by a column rather than its
-- name, so a renamed axis keeps working. Additive: no data changes.

CREATE TYPE "AnalyticAxisPurpose" AS ENUM ('DEDICATED_FUNDS');

ALTER TABLE "analytic_axes" ADD COLUMN "purpose" "AnalyticAxisPurpose";

-- At most one funds axis per company, repeated by the service with a clear message
CREATE UNIQUE INDEX "analytic_axes_companyId_dedicated_funds_key" ON "analytic_axes"("companyId") WHERE "purpose" = 'DEDICATED_FUNDS';
