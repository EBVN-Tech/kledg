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

-- The records of an entry stay true when the entry changes, whatever writes it
-- (a draft edited by a route, an assistant or a rule): their amounts never
-- exceed its total debit and they are of its fiscal year. Checked at commit,
-- since an edit deletes the lines of a draft before writing the new ones; only
-- deleting or lowering a line, or moving the entry, can break it. The entry row
-- is locked first, like the service that records a resource, so neither misses
-- what the other is writing.
CREATE FUNCTION kledg_check_foreign_resources() RETURNS trigger
SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  entry_id text;
  entry_year text;
  total_debit numeric;
  recorded numeric;
BEGIN
  IF TG_TABLE_NAME = 'entry_lines' THEN
    entry_id := OLD."accountingEntryId";
  ELSE
    entry_id := NEW."id";
  END IF;

  SELECT "fiscalYearId" INTO entry_year FROM "accounting_entries" WHERE "id" = entry_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN NULL; -- deleted with its records
  END IF;

  IF EXISTS (SELECT 1 FROM "foreign_resources" WHERE "entryId" = entry_id AND "fiscalYearId" <> entry_year) THEN
    RAISE EXCEPTION 'KLEDG_INVALID_ENTRY: des ressources de l''étranger d''un autre exercice sont enregistrées sur cette écriture : supprimez-les avant de changer d''exercice'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(SUM("amount"), 0) INTO recorded FROM "foreign_resources" WHERE "entryId" = entry_id;
  SELECT COALESCE(SUM("debit"), 0) INTO total_debit FROM "entry_lines" WHERE "accountingEntryId" = entry_id;
  IF recorded > total_debit THEN
    RAISE EXCEPTION 'KLEDG_INVALID_ENTRY: des ressources de l''étranger sont enregistrées sur cette écriture pour % €, plus que son total au débit (% €) : modifiez-les ou supprimez-les d''abord',
      replace(to_char(recorded, 'FM9999999999990.00'), '.', ','), replace(to_char(total_debit, 'FM9999999999990.00'), '.', ',')
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "entry_lines_foreign_resources_check"
  AFTER DELETE OR UPDATE OF "debit", "accountingEntryId" ON "entry_lines"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION kledg_check_foreign_resources();

CREATE CONSTRAINT TRIGGER "accounting_entries_foreign_resources_check"
  AFTER UPDATE OF "fiscalYearId" ON "accounting_entries"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION kledg_check_foreign_resources();
