-- Resources received from abroad by an association that exercises a worship:
-- the mentions of the décret n° 2021-1812 du 24 décembre 2021 art. 4, for the
-- statement of the annexe (règlement ANC 2018-06 art. 434-1 to 434-3). A table
-- of its own: the mentions can be completed after validation, one entry can
-- hold several resources and an advantage in kind may have none. No data
-- change.

-- CreateTable
CREATE TABLE "foreign_resources" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "fiscalYearId" TEXT NOT NULL,
    "entryId" TEXT,
    "country" TEXT NOT NULL,
    "contributorKind" TEXT NOT NULL,
    "nature" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "paymentMethod" TEXT,
    "date" DATE NOT NULL,
    "periodEnd" DATE,
    "amount" DECIMAL(15,2) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "foreign_resources_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "foreign_resources_companyId_idx" ON "foreign_resources"("companyId");

-- CreateIndex
CREATE INDEX "foreign_resources_fiscalYearId_idx" ON "foreign_resources"("fiscalYearId");

-- CreateIndex
CREATE INDEX "foreign_resources_entryId_idx" ON "foreign_resources"("entryId");

-- AddForeignKey
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_fiscalYearId_companyId_fkey" FOREIGN KEY ("fiscalYearId", "companyId") REFERENCES "fiscal_years"("id", "companyId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "accounting_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The closed lists of lib/foreign-resources/kinds.ts, a two letter country code
-- and an amount above 0
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_contributor_kind_check" CHECK ("contributorKind" IN ('public_body', 'legal_person', 'natural_person'));
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_nature_check" CHECK ("nature" IN ('cash_contribution', 'cash_loan', 'cash_gift', 'cash_liberality', 'cash_membership', 'cash_sale', 'cash_sponsorship', 'cash_other', 'kind_staff', 'kind_real_estate', 'kind_goods', 'kind_services', 'kind_other', 'equity'));
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_channel_check" CHECK ("channel" IN ('direct', 'indirect'));
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_payment_method_check" CHECK ("paymentMethod" IN ('cash', 'transfer', 'cheque', 'card', 'other'));
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_country_check" CHECK ("country" ~ '^[A-Z]{2}$');
ALTER TABLE "foreign_resources" ADD CONSTRAINT "foreign_resources_amount_check" CHECK ("amount" > 0);

-- Row level security (docs/rls.md), like expense_claimants
ALTER TABLE "foreign_resources" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "kledg_rls_select" ON "foreign_resources" FOR SELECT USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_insert" ON "foreign_resources" FOR INSERT WITH CHECK (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_update" ON "foreign_resources" FOR UPDATE USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[]))) WITH CHECK (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_delete" ON "foreign_resources" FOR DELETE USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
