-- Double-entry guarantee for the wallet ledger (architecture row 16, DEC-053).
-- Every ledger transaction must have at least two entries and sum to zero.
-- The check is DEFERRED to commit time so a service can insert entries one by one
-- inside a single DB transaction.
CREATE OR REPLACE FUNCTION ledger_assert_balanced() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  tx uuid := COALESCE(NEW.transaction_id, OLD.transaction_id);
  total numeric;
  cnt int;
BEGIN
  SELECT COALESCE(SUM(amount_rial), 0), COUNT(*) INTO total, cnt
  FROM ledger_entries WHERE transaction_id = tx;
  IF cnt < 2 OR total <> 0 THEN
    RAISE EXCEPTION 'ledger transaction % is not balanced (entries=%, sum=%)', tx, cnt, total
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_entries_balanced
AFTER INSERT OR UPDATE OR DELETE ON ledger_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION ledger_assert_balanced();
--> statement-breakpoint
-- The ledger is append-only: corrections are reversing transactions.
CREATE OR REPLACE FUNCTION ledger_forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only' USING ERRCODE = 'insufficient_privilege';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER ledger_entries_append_only
BEFORE UPDATE OR DELETE ON ledger_entries
FOR EACH ROW EXECUTE FUNCTION ledger_forbid_mutation();
