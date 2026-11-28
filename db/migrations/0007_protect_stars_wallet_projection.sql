CREATE OR REPLACE FUNCTION protect_stars_wallet_projection()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.available_stars <> 0 OR NEW.reserved_stars <> 0 THEN
      RAISE EXCEPTION 'Stars wallet projections must start at zero' USING ERRCODE = '55000';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Stars wallet projections can only change through ledger postings' USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS stars_wallets_projection_guard ON stars_wallets;
CREATE TRIGGER stars_wallets_projection_guard
  BEFORE INSERT OR UPDATE OR DELETE ON stars_wallets
  FOR EACH ROW EXECUTE FUNCTION protect_stars_wallet_projection();
