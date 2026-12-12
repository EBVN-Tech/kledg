-- Donation source on assignment rules and on the entries they create
-- (association loi 1901): 'transfer' (bank transfer) or 'helloasso' (a
-- HelloAsso payout). A rule carries the source; applying it copies the source
-- on the entry, with the issuer of a transfer (the bank counterparty).
--
-- Only adds nullable columns: no default, no backfill, existing rules and
-- entries are unchanged. A donation is a credit to 75411 "Dons manuels"
-- (ANC 2018-06, art. 320-2). The content hash does not cover these columns.

ALTER TABLE "transaction_rules" ADD COLUMN "donationSource" TEXT;
ALTER TABLE "accounting_entries" ADD COLUMN "donationSource" TEXT;
ALTER TABLE "accounting_entries" ADD COLUMN "donationIssuer" VARCHAR(255);

ALTER TABLE "transaction_rules"
  ADD CONSTRAINT "transaction_rules_donationSource_check" CHECK ("donationSource" IN ('transfer', 'helloasso'));
ALTER TABLE "accounting_entries"
  ADD CONSTRAINT "accounting_entries_donationSource_check" CHECK ("donationSource" IN ('transfer', 'helloasso'));
