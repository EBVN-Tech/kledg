-- A volunteer (Bénévole) of an association is a claimant credited on 4681
-- "Frais des bénévoles" (Règlement ANC 2018-06 art. 320-2). The account
-- check admits 4681 and its subaccounts next to 421, 425, 455 and 467 (all
-- lettrable third-party accounts, PCG art. 944-40). No data change.

-- AlterEnum
ALTER TYPE "ExpenseClaimantKind" ADD VALUE 'VOLUNTEER';

-- Replace the account check
ALTER TABLE "expense_claimants" DROP CONSTRAINT "expense_claimants_account_check";
ALTER TABLE "expense_claimants" ADD CONSTRAINT "expense_claimants_account_check"
  CHECK ("accountCode" IS NULL OR "accountCode" ~ '^(421|425|455|467|4681)[0-9A-Z]*$');
