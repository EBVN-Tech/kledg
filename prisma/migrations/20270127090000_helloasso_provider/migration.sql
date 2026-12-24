-- HelloAsso connection (#8): the payments of an association as a bank
-- account, read with its API client id and secret. New enum values only, no
-- data change.
ALTER TYPE "BankingProvider" ADD VALUE 'HELLOASSO';
ALTER TYPE "IntegrationProvider" ADD VALUE 'HELLOASSO';
