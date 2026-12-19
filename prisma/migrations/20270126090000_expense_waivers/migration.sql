-- Expense waivers (association loi 1901): a volunteer waives part or all of
-- an expense report. The waiver keeps its amount, its date, the validated
-- entry it posted (4681 debit, 75412 credit, Règlement ANC 2018-06 art. 141-4
-- and 320-2) and the signed declaration (BOI-IR-RICI-250-20 §170 to 240) as a
-- receipt file. No data change.

-- CreateTable
CREATE TABLE "expense_waivers" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "date" DATE NOT NULL,
    "entryId" TEXT NOT NULL,
    "declarationFileId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_waivers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "expense_waivers_entryId_key" ON "expense_waivers"("entryId");
CREATE INDEX "expense_waivers_reportId_idx" ON "expense_waivers"("reportId");
CREATE INDEX "expense_waivers_companyId_idx" ON "expense_waivers"("companyId");
CREATE INDEX "expense_waivers_declarationFileId_idx" ON "expense_waivers"("declarationFileId");

-- AddForeignKey (NO ACTION: checked at the end of the statement, so deleting a company removes everything at once)
ALTER TABLE "expense_waivers" ADD CONSTRAINT "expense_waivers_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "expense_waivers" ADD CONSTRAINT "expense_waivers_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "expense_reports"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "expense_waivers" ADD CONSTRAINT "expense_waivers_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "accounting_entries"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "expense_waivers" ADD CONSTRAINT "expense_waivers_declarationFileId_fkey" FOREIGN KEY ("declarationFileId") REFERENCES "receipt_files"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- A waiver is above 0
ALTER TABLE "expense_waivers" ADD CONSTRAINT "expense_waivers_amount_check" CHECK ("amount" > 0);

-- A waiver is never updated nor deleted: it is a gift. Only the deletion of
-- its company (cascade, trigger depth above 1) removes it.
CREATE FUNCTION kledg_guard_expense_waiver() RETURNS trigger
SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF pg_trigger_depth() = 1 THEN
    RAISE EXCEPTION 'KLEDG_IMMUTABLE_WAIVER: un abandon de frais ne peut être ni modifié ni supprimé'
      USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "expense_waivers_guard"
  BEFORE UPDATE OR DELETE ON "expense_waivers"
  FOR EACH ROW EXECUTE FUNCTION kledg_guard_expense_waiver();

-- The donation source of an entry also accepts 'expense_waiver' (the rules
-- keep the two sources of a bank donation: a waiver is not a bank flow).
ALTER TABLE "accounting_entries" DROP CONSTRAINT "accounting_entries_donationSource_check";
ALTER TABLE "accounting_entries"
  ADD CONSTRAINT "accounting_entries_donationSource_check" CHECK ("donationSource" IN ('transfer', 'helloasso', 'expense_waiver'));

-- Row level security (docs/rls.md), like expense_claimants
ALTER TABLE "expense_waivers" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "kledg_rls_select" ON "expense_waivers" FOR SELECT USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_insert" ON "expense_waivers" FOR INSERT WITH CHECK (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_update" ON "expense_waivers" FOR UPDATE USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[]))) WITH CHECK (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
CREATE POLICY "kledg_rls_delete" ON "expense_waivers" FOR DELETE USING (((SELECT kledg_rls_unrestricted()) OR "companyId" = ANY ((SELECT kledg_rls_company_ids())::text[])));
