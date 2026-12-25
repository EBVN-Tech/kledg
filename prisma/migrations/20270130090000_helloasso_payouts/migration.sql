-- Payouts of HelloAsso and the rows of their export, to letter each payout with
-- the payments it contains. No personal data. Additive: a new table.

-- CreateTable
CREATE TABLE "helloasso_payouts" (
    "id" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "paidOn" DATE NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "lines" JSONB NOT NULL,
    "bankTransactionId" TEXT,
    "letteredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "helloasso_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "helloasso_payouts_bankTransactionId_key" ON "helloasso_payouts"("bankTransactionId");

-- CreateIndex
CREATE INDEX "helloasso_payouts_bankAccountId_idx" ON "helloasso_payouts"("bankAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "helloasso_payouts_bankAccountId_externalId_key" ON "helloasso_payouts"("bankAccountId", "externalId");

-- AddForeignKey
ALTER TABLE "helloasso_payouts" ADD CONSTRAINT "helloasso_payouts_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "helloasso_payouts" ADD CONSTRAINT "helloasso_payouts_bankTransactionId_fkey" FOREIGN KEY ("bankTransactionId") REFERENCES "bank_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Row level security (docs/rls.md), through the bank account like bank_transaction_matches
ALTER TABLE "helloasso_payouts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "kledg_rls_select" ON "helloasso_payouts" FOR SELECT USING (((SELECT kledg_rls_unrestricted()) OR EXISTS (SELECT 1 FROM "bank_accounts" p WHERE p."id" = "helloasso_payouts"."bankAccountId")));
CREATE POLICY "kledg_rls_insert" ON "helloasso_payouts" FOR INSERT WITH CHECK (((SELECT kledg_rls_unrestricted()) OR EXISTS (SELECT 1 FROM "bank_accounts" p WHERE p."id" = "helloasso_payouts"."bankAccountId")));
CREATE POLICY "kledg_rls_update" ON "helloasso_payouts" FOR UPDATE USING (((SELECT kledg_rls_unrestricted()) OR EXISTS (SELECT 1 FROM "bank_accounts" p WHERE p."id" = "helloasso_payouts"."bankAccountId"))) WITH CHECK (((SELECT kledg_rls_unrestricted()) OR EXISTS (SELECT 1 FROM "bank_accounts" p WHERE p."id" = "helloasso_payouts"."bankAccountId")));
CREATE POLICY "kledg_rls_delete" ON "helloasso_payouts" FOR DELETE USING (((SELECT kledg_rls_unrestricted()) OR EXISTS (SELECT 1 FROM "bank_accounts" p WHERE p."id" = "helloasso_payouts"."bankAccountId")));
