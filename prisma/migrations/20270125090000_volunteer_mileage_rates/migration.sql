-- Volunteer mileage rates: the rate per km an association reimburses its
-- volunteers for a year and a class of personal vehicle, in thousandths of a
-- euro, with its source. Set by the association: no official volunteer scale
-- is published since loi 2022-1157 du 16 août 2022, art. 21 (CGI art. 200
-- refers to the salaried scale). No data change.

-- CreateTable
CREATE TABLE "volunteer_mileage_rates" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "vehicleClass" TEXT NOT NULL,
    "rateMilli" INTEGER NOT NULL,
    "source" VARCHAR(255) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "volunteer_mileage_rates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "volunteer_mileage_rates_companyId_year_vehicleClass_key" ON "volunteer_mileage_rates"("companyId", "year", "vehicleClass");

-- AddForeignKey
ALTER TABLE "volunteer_mileage_rates" ADD CONSTRAINT "volunteer_mileage_rates_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The class is one of the two the association sets, the rate is above 0
ALTER TABLE "volunteer_mileage_rates" ADD CONSTRAINT "volunteer_mileage_rates_class_check" CHECK ("vehicleClass" IN ('CAR', 'TWO_WHEELER'));
ALTER TABLE "volunteer_mileage_rates" ADD CONSTRAINT "volunteer_mileage_rates_rate_check" CHECK ("rateMilli" > 0);

-- Row level security (docs/rls.md), like expense_claimants
ALTER TABLE "volunteer_mileage_rates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "kledg_rls_select" ON "volunteer_mileage_rates" FOR SELECT USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_insert" ON "volunteer_mileage_rates" FOR INSERT WITH CHECK (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_update" ON "volunteer_mileage_rates" FOR UPDATE USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[]))) WITH CHECK (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_delete" ON "volunteer_mileage_rates" FOR DELETE USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
