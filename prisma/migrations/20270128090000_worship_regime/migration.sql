-- Law under which an association exercises a worship (loi du 9 décembre 1905,
-- or loi du 2 janvier 1907 for a loi 1901 association). Null, the default:
-- none. No data change.
ALTER TABLE "companies" ADD COLUMN "worshipRegime" TEXT;
ALTER TABLE "companies" ADD CONSTRAINT "companies_worship_regime_check" CHECK ("worshipRegime" IN ('law-1905', 'law-1907'));
