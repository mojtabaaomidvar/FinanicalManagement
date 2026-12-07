"""Family savings: metadata only, shared ledger, mandatory actor/operation guards."""
from alembic import op

revision = "0045_family_savings"
down_revision = "0044_assistant_preferences"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(r"""
      ALTER TABLE accounts ADD COLUMN ownership_scope text NOT NULL DEFAULT 'member';
      ALTER TABLE accounts ADD COLUMN created_by_member_id uuid REFERENCES members(id) ON DELETE RESTRICT;
      ALTER TABLE accounts ADD COLUMN archived boolean NOT NULL DEFAULT false;
      ALTER TABLE accounts ALTER COLUMN member_id DROP NOT NULL;
      ALTER TABLE accounts ADD CONSTRAINT uq_accounts_id_family UNIQUE(id,family_id);
      ALTER TABLE accounts ADD CONSTRAINT account_ownership_shape CHECK (
        (ownership_scope='member' AND member_id IS NOT NULL AND created_by_member_id IS NULL)
        OR (ownership_scope='family' AND member_id IS NULL AND created_by_member_id IS NOT NULL
          AND kind='wallet' AND bank IS NULL AND card_number IS NULL AND sms_enabled=false AND initial_balance=0));

      CREATE TABLE family_savings_goals (
        id uuid PRIMARY KEY, family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        created_by_member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        funding_mode text NOT NULL CHECK(funding_mode IN ('family_wallet','personal_accounts')),
        encrypted_content bytea NOT NULL CHECK(octet_length(encrypted_content)>=35),
        target_amount numeric(15,2) NOT NULL CHECK(target_amount>0 AND target_amount<=999999999999),
        target_date date, wallet_account_id uuid UNIQUE REFERENCES accounts(id) ON DELETE RESTRICT,
        status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
        revision integer NOT NULL DEFAULT 1 CHECK(revision>=1), created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(id,family_id),
        FOREIGN KEY(created_by_member_id,family_id) REFERENCES members(id,family_id) ON DELETE RESTRICT,
        FOREIGN KEY(wallet_account_id,family_id) REFERENCES accounts(id,family_id) ON DELETE RESTRICT,
        CHECK((funding_mode='family_wallet')=(wallet_account_id IS NOT NULL)));
      CREATE TABLE family_savings_members (
        goal_id uuid NOT NULL, member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE, active boolean NOT NULL DEFAULT true,
        PRIMARY KEY(goal_id,member_id),
        FOREIGN KEY(goal_id,family_id) REFERENCES family_savings_goals(id,family_id) ON DELETE CASCADE,
        FOREIGN KEY(member_id,family_id) REFERENCES members(id,family_id) ON DELETE RESTRICT);
      CREATE TABLE family_savings_accounts (
        goal_id uuid NOT NULL, account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE, active boolean NOT NULL DEFAULT true,
        PRIMARY KEY(goal_id,account_id),
        FOREIGN KEY(goal_id,family_id) REFERENCES family_savings_goals(id,family_id) ON DELETE CASCADE,
        FOREIGN KEY(account_id,family_id) REFERENCES accounts(id,family_id) ON DELETE CASCADE,
        FOREIGN KEY(member_id,family_id) REFERENCES members(id,family_id) ON DELETE RESTRICT);
      CREATE TABLE family_savings_transfers (
        transaction_id uuid PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
        goal_id uuid NOT NULL, family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        created_by_member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        structure_hash text NOT NULL,
        UNIQUE(transaction_id,goal_id,family_id),
        FOREIGN KEY(transaction_id,family_id) REFERENCES transactions(id,family_id) ON DELETE CASCADE,
        FOREIGN KEY(goal_id,family_id) REFERENCES family_savings_goals(id,family_id) ON DELETE CASCADE,
        FOREIGN KEY(created_by_member_id,family_id) REFERENCES members(id,family_id) ON DELETE RESTRICT);
      CREATE TABLE family_savings_transfer_sides (
        transaction_id uuid NOT NULL, direction text NOT NULL CHECK(direction IN ('credit','debit')),
        goal_id uuid NOT NULL REFERENCES family_savings_goals(id) ON DELETE CASCADE,
        family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
        PRIMARY KEY(transaction_id,direction),
        FOREIGN KEY(transaction_id,goal_id,family_id)
          REFERENCES family_savings_transfers(transaction_id,goal_id,family_id) ON DELETE CASCADE,
        FOREIGN KEY(account_id,family_id) REFERENCES accounts(id,family_id) ON DELETE RESTRICT,
        FOREIGN KEY(member_id,family_id) REFERENCES members(id,family_id) ON DELETE RESTRICT);
      CREATE TABLE family_wallet_access (
        account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        member_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE, active boolean NOT NULL DEFAULT true,
        PRIMARY KEY(account_id,member_id),
        FOREIGN KEY(account_id,family_id) REFERENCES accounts(id,family_id) ON DELETE CASCADE,
        FOREIGN KEY(member_id,family_id) REFERENCES members(id,family_id) ON DELETE RESTRICT);
      CREATE TABLE family_savings_operations (
        family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE, operation_id uuid NOT NULL,
        actor_id uuid NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        kind text NOT NULL CHECK(kind IN ('create_goal','edit_goal','member','account','link','unlink',
          'archive','reopen','delete_goal','wallet_access','create_transaction','update_transaction','delete_transaction')),
        request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
        resource_id uuid NOT NULL, goal_id uuid,
        account_ids jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(account_ids)='array' AND jsonb_array_length(account_ids)<=4),
        state text NOT NULL DEFAULT 'prepared' CHECK(state IN ('prepared','saved')),
        result jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(result)='object' AND octet_length(result::text)<=4096),
        created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(family_id,operation_id),
        FOREIGN KEY(actor_id,family_id) REFERENCES members(id,family_id) ON DELETE RESTRICT);
      CREATE INDEX savings_goals_family ON family_savings_goals(family_id,created_at,id);
      CREATE INDEX savings_sides_goal_member ON family_savings_transfer_sides(goal_id,member_id);

      CREATE FUNCTION public.savings_viewer() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
        SELECT m.id FROM public.members m
        WHERE m.id=nullif(current_setting('app.document_member_id',true),'')::uuid
          AND m.family_id=nullif(current_setting('app.family_id',true),'')::uuid
          AND m.status='active' AND m.membership_state='active'
      $$;
      CREATE FUNCTION public.savings_goal_access(gid uuid, managing boolean DEFAULT false)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT EXISTS(SELECT 1 FROM public.family_savings_goals g JOIN public.members m
          ON m.id=public.savings_viewer() AND m.family_id=g.family_id WHERE g.id=gid
          AND (g.created_by_member_id=m.id OR m.role IN ('owner','admin') OR
            (NOT managing AND EXISTS(SELECT 1 FROM public.family_savings_members p
              WHERE p.goal_id=g.id AND p.member_id=m.id AND p.family_id=m.family_id AND p.active))))
      $$;
      CREATE FUNCTION public.savings_wallet_access(aid uuid, managing boolean DEFAULT false)
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT EXISTS(SELECT 1 FROM public.accounts a JOIN public.members m
          ON m.id=public.savings_viewer() AND m.family_id=a.family_id
          WHERE a.id=aid AND a.ownership_scope='family' AND
          (a.created_by_member_id=m.id OR m.role IN ('owner','admin') OR
           (NOT managing AND EXISTS(SELECT 1 FROM public.family_wallet_access p
             WHERE p.account_id=a.id AND p.member_id=m.id AND p.family_id=m.family_id AND p.active))))
      $$;
      CREATE FUNCTION public.savings_hidden_wallets() RETURNS SETOF uuid
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT a.id FROM public.accounts a JOIN public.members m ON m.id=public.savings_viewer()
          AND m.family_id=a.family_id WHERE a.ownership_scope='family' AND NOT public.savings_wallet_access(a.id)
      $$;
      CREATE FUNCTION public.savings_total(gid uuid, mine boolean DEFAULT false) RETURNS numeric
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT CASE WHEN g.funding_mode='family_wallet' THEN
          (SELECT coalesce(sum(CASE WHEN t.account_id=g.wallet_account_id THEN
              CASE WHEN t.type='income' THEN t.amount ELSE -t.amount END ELSE 0 END
            + CASE WHEN t.type='transfer' AND t.to_account_id=g.wallet_account_id THEN t.amount ELSE 0 END),0)
           FROM public.transactions t WHERE t.family_id=g.family_id AND (NOT mine OR t.member_id=public.savings_viewer()))
        ELSE (SELECT coalesce(sum(CASE WHEN s.direction='credit' THEN t.amount ELSE -t.amount END),0)
          FROM public.family_savings_transfer_sides s JOIN public.transactions t ON t.id=s.transaction_id
          WHERE s.goal_id=g.id AND s.family_id=g.family_id AND (NOT mine OR s.member_id=public.savings_viewer())) END
        FROM public.family_savings_goals g WHERE g.id=gid AND public.savings_goal_access(g.id)
      $$;
      CREATE FUNCTION public.savings_protected_member(mid uuid) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT EXISTS(SELECT 1 FROM public.members m JOIN public.members v ON v.id=public.savings_viewer()
          AND v.family_id=m.family_id AND v.role IN ('owner','admin') WHERE m.id=mid AND (
          EXISTS(SELECT 1 FROM public.family_savings_goals g WHERE g.created_by_member_id=mid) OR
          EXISTS(SELECT 1 FROM public.family_savings_members p WHERE p.member_id=mid) OR
          EXISTS(SELECT 1 FROM public.family_savings_accounts a WHERE a.member_id=mid) OR
          EXISTS(SELECT 1 FROM public.family_savings_transfer_sides s WHERE s.member_id=mid) OR
          EXISTS(SELECT 1 FROM public.family_wallet_access a WHERE a.member_id=mid) OR
          EXISTS(SELECT 1 FROM public.family_savings_operations r WHERE r.actor_id=mid) OR
          EXISTS(SELECT 1 FROM public.accounts a WHERE a.created_by_member_id=mid)))
      $$;
      CREATE FUNCTION public.savings_receipt_goal(gid uuid) RETURNS SETOF uuid
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT g.id FROM public.family_savings_goals g JOIN public.members m ON m.id=public.savings_viewer()
          AND m.family_id=g.family_id WHERE g.id=gid
      $$;
      CREATE FUNCTION public.savings_forget_private(mid uuid) RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
      DECLARE fid uuid := nullif(current_setting('app.family_id',true),'')::uuid;
      BEGIN
        IF NOT EXISTS(SELECT 1 FROM public.members v JOIN public.members m ON m.family_id=v.family_id
          WHERE v.id=public.savings_viewer() AND v.role IN ('owner','admin') AND m.id=mid AND m.role<>'owner') THEN
          RAISE EXCEPTION 'Member administration required' USING ERRCODE='23514'; END IF;
        DELETE FROM public.goals WHERE owner_id=mid AND family_id=fid;
        DELETE FROM public.documents WHERE owner_id=mid AND family_id=fid;
        DELETE FROM public.assistant_preferences WHERE member_id=mid AND family_id=fid;
      END $$;
      CREATE FUNCTION public.savings_touch_goal(gid uuid) RETURNS void
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
      BEGIN
        IF NOT public.savings_goal_access(gid) OR NOT EXISTS(SELECT 1 FROM public.family_savings_operations r
          WHERE r.operation_id=public.savings_operation() AND r.family_id=nullif(current_setting('app.family_id',true),'')::uuid
            AND r.actor_id=public.savings_viewer() AND r.goal_id=gid AND r.state='prepared') THEN
          RAISE EXCEPTION 'Savings operation required' USING ERRCODE='23514'; END IF;
        UPDATE public.family_savings_goals SET revision=revision WHERE id=gid;
      END $$;
      CREATE FUNCTION public.savings_can_link(gid uuid, tid uuid) RETURNS boolean
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT public.savings_goal_access(gid) AND EXISTS(SELECT 1 FROM public.transactions t
          JOIN public.members v ON v.id=public.savings_viewer() AND v.family_id=t.family_id
          JOIN public.family_savings_goals g ON g.id=gid AND g.family_id=t.family_id
          WHERE t.id=tid AND t.type='transfer' AND t.source_kind IS NULL AND t.repeat='none' AND g.status='active'
          AND g.funding_mode='personal_accounts' AND (v.role IN ('owner','admin') OR t.member_id=v.id)
          AND NOT EXISTS(SELECT 1 FROM public.family_savings_transfers l WHERE l.transaction_id=t.id)
          AND NOT EXISTS(SELECT 1 FROM public.family_savings_accounts f JOIN public.family_savings_accounts d
            ON d.goal_id=f.goal_id AND d.member_id=f.member_id AND d.account_id=t.to_account_id AND d.active
            WHERE f.goal_id=gid AND f.account_id=t.account_id AND f.active)
          AND EXISTS(SELECT 1 FROM public.family_savings_accounts p JOIN public.members m ON m.id=p.member_id
            WHERE p.goal_id=gid AND p.active AND p.account_id IN (t.account_id,t.to_account_id)
              AND m.status='active' AND m.membership_state='active'
              AND (m.id=g.created_by_member_id OR m.role IN ('owner','admin') OR EXISTS(
                SELECT 1 FROM public.family_savings_members gm WHERE gm.goal_id=gid AND gm.member_id=m.id AND gm.active))))
      $$;

      CREATE POLICY savings_account_read ON accounts AS RESTRICTIVE FOR ALL
        USING(ownership_scope='member' OR public.savings_wallet_access(id) OR
          (created_by_member_id=public.savings_viewer() AND family_id=nullif(current_setting('app.family_id',true),'')::uuid))
        WITH CHECK(ownership_scope='member' OR public.savings_wallet_access(id) OR
          (created_by_member_id=public.savings_viewer() AND member_id IS NULL));
      ALTER TABLE family_savings_goals ENABLE ROW LEVEL SECURITY;
      ALTER TABLE family_savings_goals FORCE ROW LEVEL SECURITY;
      CREATE POLICY savings_goal_read ON family_savings_goals FOR SELECT USING(public.savings_goal_access(id) OR
        (created_by_member_id=public.savings_viewer() AND family_id=nullif(current_setting('app.family_id',true),'')::uuid));
      CREATE POLICY savings_goal_insert ON family_savings_goals FOR INSERT WITH CHECK(
        family_id=nullif(current_setting('app.family_id',true),'')::uuid AND created_by_member_id=public.savings_viewer());
      CREATE POLICY savings_goal_update ON family_savings_goals FOR UPDATE USING(public.savings_goal_access(id,true))
        WITH CHECK(public.savings_goal_access(id,true));
      CREATE POLICY savings_goal_delete ON family_savings_goals FOR DELETE USING(public.savings_goal_access(id,true));

      ALTER TABLE family_savings_members ENABLE ROW LEVEL SECURITY;
      ALTER TABLE family_savings_members FORCE ROW LEVEL SECURITY;
      CREATE POLICY savings_members_read ON family_savings_members FOR SELECT USING(
        family_id=nullif(current_setting('app.family_id',true),'')::uuid AND
        (public.savings_goal_access(goal_id,true) OR (member_id=public.savings_viewer() AND public.savings_goal_access(goal_id))));
      CREATE POLICY savings_members_write ON family_savings_members FOR ALL USING(public.savings_goal_access(goal_id,true))
        WITH CHECK(public.savings_goal_access(goal_id,true));

      ALTER TABLE family_savings_accounts ENABLE ROW LEVEL SECURITY;
      ALTER TABLE family_savings_accounts FORCE ROW LEVEL SECURITY;
      CREATE POLICY savings_accounts_read ON family_savings_accounts FOR SELECT USING(
        public.savings_goal_access(goal_id) AND (member_id=public.savings_viewer() OR public.savings_goal_access(goal_id,true)));
      CREATE POLICY savings_accounts_write ON family_savings_accounts FOR ALL USING(
        member_id=public.savings_viewer() AND public.savings_goal_access(goal_id)) WITH CHECK(
        member_id=public.savings_viewer() AND public.savings_goal_access(goal_id) AND EXISTS(
          SELECT 1 FROM accounts a WHERE a.id=account_id AND a.family_id=family_savings_accounts.family_id
            AND a.member_id=public.savings_viewer() AND a.ownership_scope='member'));

      ALTER TABLE family_savings_transfers ENABLE ROW LEVEL SECURITY;
      ALTER TABLE family_savings_transfers FORCE ROW LEVEL SECURITY;
      CREATE POLICY savings_transfers_read ON family_savings_transfers FOR SELECT USING(
        public.savings_goal_access(goal_id,true) OR (created_by_member_id=public.savings_viewer() AND public.savings_goal_access(goal_id)));
      CREATE POLICY savings_transfers_write ON family_savings_transfers FOR ALL USING(
        public.savings_goal_access(goal_id) AND (created_by_member_id=public.savings_viewer() OR public.savings_goal_access(goal_id,true)))
        WITH CHECK(created_by_member_id=public.savings_viewer() AND public.savings_goal_access(goal_id));
      ALTER TABLE family_savings_transfer_sides ENABLE ROW LEVEL SECURITY;
      ALTER TABLE family_savings_transfer_sides FORCE ROW LEVEL SECURITY;
      CREATE POLICY savings_sides_read ON family_savings_transfer_sides FOR SELECT USING(
        public.savings_goal_access(goal_id) AND (member_id=public.savings_viewer() OR public.savings_goal_access(goal_id,true)));
      CREATE POLICY savings_sides_write ON family_savings_transfer_sides FOR ALL USING(false) WITH CHECK(false);

      ALTER TABLE family_wallet_access ENABLE ROW LEVEL SECURITY;
      ALTER TABLE family_wallet_access FORCE ROW LEVEL SECURITY;
      CREATE POLICY savings_wallet_members_read ON family_wallet_access FOR SELECT USING(
        public.savings_wallet_access(account_id,true) OR (member_id=public.savings_viewer() AND public.savings_wallet_access(account_id)));
      CREATE POLICY savings_wallet_members_write ON family_wallet_access FOR ALL USING(public.savings_wallet_access(account_id,true))
        WITH CHECK(public.savings_wallet_access(account_id,true));
      ALTER TABLE family_savings_operations ENABLE ROW LEVEL SECURITY;
      ALTER TABLE family_savings_operations FORCE ROW LEVEL SECURITY;
      CREATE POLICY savings_operations_read ON family_savings_operations FOR SELECT USING(
        actor_id=public.savings_viewer() AND family_id=nullif(current_setting('app.family_id',true),'')::uuid);
      CREATE POLICY savings_operations_insert ON family_savings_operations FOR INSERT WITH CHECK(
        actor_id=public.savings_viewer() AND family_id=nullif(current_setting('app.family_id',true),'')::uuid);
      CREATE POLICY savings_operations_update ON family_savings_operations FOR UPDATE USING(
        actor_id=public.savings_viewer() AND state='prepared') WITH CHECK(actor_id=public.savings_viewer());

      CREATE FUNCTION public.savings_operation() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('app.savings_operation_id',true),'')::uuid
      $$;
      CREATE FUNCTION savings_operation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='UPDATE' AND (OLD.state<>'prepared' OR NEW.state<>'saved' OR
          (to_jsonb(NEW)-'state'-'result') IS DISTINCT FROM (to_jsonb(OLD)-'state'-'result')) THEN
          RAISE EXCEPTION 'Savings receipt is immutable' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER savings_receipt_immutable BEFORE UPDATE ON family_savings_operations
        FOR EACH ROW EXECUTE FUNCTION savings_operation_guard();
      CREATE FUNCTION savings_operation_complete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
      BEGIN
        IF EXISTS(SELECT 1 FROM public.family_savings_operations r WHERE r.family_id=NEW.family_id
          AND r.operation_id=NEW.operation_id AND r.state<>'saved') THEN
          RAISE EXCEPTION 'Savings operation has no durable result' USING ERRCODE='23514'; END IF;
        RETURN NULL;
      END $$;
      CREATE CONSTRAINT TRIGGER savings_receipt_complete AFTER INSERT OR UPDATE ON family_savings_operations
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION savings_operation_complete();
      CREATE TRIGGER savings_ops_statement BEFORE INSERT OR UPDATE OR DELETE ON family_savings_operations
        FOR EACH STATEMENT EXECUTE FUNCTION wallet_financial_statement_lock();

      CREATE FUNCTION savings_account_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
      DECLARE r public.family_savings_operations;
      BEGIN
        IF TG_OP='UPDATE' AND (NEW.ownership_scope,NEW.member_id,NEW.created_by_member_id,NEW.family_id,NEW.kind)
          IS DISTINCT FROM (OLD.ownership_scope,OLD.member_id,OLD.created_by_member_id,OLD.family_id,OLD.kind) THEN
          RAISE EXCEPTION 'Account ownership is immutable' USING ERRCODE='23514'; END IF;
        IF NEW.ownership_scope='family' AND TG_OP='INSERT' THEN
          SELECT * INTO r FROM public.family_savings_operations WHERE operation_id=public.savings_operation()
            AND family_id=NEW.family_id AND actor_id=public.savings_viewer() AND kind='create_goal' AND state='prepared';
          IF NOT FOUND OR NOT (r.account_ids ? NEW.id::text) OR NEW.created_by_member_id<>r.actor_id THEN
            RAISE EXCEPTION 'Explicit savings operation required' USING ERRCODE='23514'; END IF;
        END IF;
        IF TG_OP='UPDATE' AND NEW.ownership_scope='family' AND
          (to_jsonb(NEW)-'balance_revision') IS DISTINCT FROM (to_jsonb(OLD)-'balance_revision')
          AND NOT public.savings_wallet_access(OLD.id,true) THEN
          RAISE EXCEPTION 'Wallet management permission required' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER savings_account_shape BEFORE INSERT OR UPDATE ON accounts
        FOR EACH ROW EXECUTE FUNCTION savings_account_guard();
      CREATE FUNCTION savings_goal_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
      BEGIN
        IF TG_OP='UPDATE' THEN
          IF (NEW.id,NEW.family_id,NEW.created_by_member_id,NEW.funding_mode,NEW.wallet_account_id)
            IS DISTINCT FROM (OLD.id,OLD.family_id,OLD.created_by_member_id,OLD.funding_mode,OLD.wallet_account_id) THEN
            RAISE EXCEPTION 'Savings source is immutable' USING ERRCODE='23514'; END IF;
          NEW.revision := OLD.revision+1;
        END IF;
        IF NEW.wallet_account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.accounts a
          WHERE a.id=NEW.wallet_account_id AND a.family_id=NEW.family_id AND a.ownership_scope='family') THEN
          RAISE EXCEPTION 'Family wallet required' USING ERRCODE='23514'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER savings_goal_shape BEFORE INSERT OR UPDATE ON family_savings_goals
        FOR EACH ROW EXECUTE FUNCTION savings_goal_guard();

      CREATE FUNCTION savings_financial_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
      DECLARE ids uuid[] := '{}'; aid uuid; r public.family_savings_operations; root_id uuid; fid uuid;
      BEGIN
        IF TG_OP<>'INSERT' THEN ids:=ids || ARRAY[OLD.account_id,OLD.to_account_id]; fid:=OLD.family_id; END IF;
        IF TG_OP<>'DELETE' THEN ids:=ids || ARRAY[NEW.account_id,NEW.to_account_id]; fid:=NEW.family_id; END IF;
        root_id:=CASE WHEN TG_OP='DELETE' THEN coalesce(OLD.transfer_fee_for_id,OLD.id) ELSE coalesce(NEW.transfer_fee_for_id,NEW.id) END;
        FOR aid IN SELECT DISTINCT a.id FROM public.accounts a WHERE a.id=ANY(ids) AND a.ownership_scope='family' LOOP
          SELECT * INTO r FROM public.family_savings_operations WHERE family_id=fid AND operation_id=public.savings_operation()
            AND actor_id=public.savings_viewer() AND state='prepared'
            AND kind IN ('create_transaction','update_transaction','delete_transaction') AND resource_id=root_id;
          IF NOT FOUND OR NOT (r.account_ids ? aid::text) OR NOT public.savings_wallet_access(aid) THEN
            RAISE EXCEPTION 'Authorized savings receipt required' USING ERRCODE='23514'; END IF;
          IF TG_OP<>'DELETE' AND NEW.member_id<>r.actor_id AND TG_OP='INSERT' THEN
            RAISE EXCEPTION 'Family wallet actor mismatch' USING ERRCODE='23514'; END IF;
        END LOOP;
        IF TG_OP='DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER savings_financial_before BEFORE INSERT OR UPDATE OR DELETE ON transactions
        FOR EACH ROW EXECUTE FUNCTION savings_financial_guard();
      CREATE FUNCTION savings_financial_complete() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
      DECLARE ids uuid[] := '{}'; aid uuid; root_id uuid; fid uuid; balance numeric;
      BEGIN
        IF TG_OP<>'INSERT' THEN ids:=ids || ARRAY[OLD.account_id,OLD.to_account_id]; fid:=OLD.family_id; END IF;
        IF TG_OP<>'DELETE' THEN ids:=ids || ARRAY[NEW.account_id,NEW.to_account_id]; fid:=NEW.family_id; END IF;
        root_id:=CASE WHEN TG_OP='DELETE' THEN coalesce(OLD.transfer_fee_for_id,OLD.id) ELSE coalesce(NEW.transfer_fee_for_id,NEW.id) END;
        FOR aid IN SELECT DISTINCT a.id FROM public.accounts a WHERE a.id=ANY(ids) AND a.ownership_scope='family' LOOP
          IF NOT EXISTS(SELECT 1 FROM public.family_savings_operations r WHERE r.family_id=fid
            AND r.operation_id=public.savings_operation() AND r.actor_id=public.savings_viewer()
            AND r.resource_id=root_id AND r.state='saved' AND r.account_ids ? aid::text) THEN
            RAISE EXCEPTION 'Savings effect has no matching receipt' USING ERRCODE='23514'; END IF;
          SELECT coalesce(sum(CASE WHEN t.account_id=aid THEN CASE WHEN t.type='income' THEN t.amount ELSE -t.amount END ELSE 0 END
            + CASE WHEN t.type='transfer' AND t.to_account_id=aid THEN t.amount ELSE 0 END),0) INTO balance
            FROM public.transactions t WHERE t.family_id=fid;
          IF balance<0 THEN RAISE EXCEPTION 'Family wallet cannot be overdrawn' USING ERRCODE='23514'; END IF;
        END LOOP;
        RETURN NULL;
      END $$;
      CREATE CONSTRAINT TRIGGER savings_financial_after AFTER INSERT OR UPDATE OR DELETE ON transactions
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION savings_financial_complete();

      CREATE FUNCTION savings_transfer_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
      DECLARE t public.transactions; r public.family_savings_operations;
      BEGIN
        SELECT * INTO t FROM public.transactions WHERE id=NEW.transaction_id AND family_id=NEW.family_id;
        SELECT * INTO r FROM public.family_savings_operations WHERE family_id=NEW.family_id
          AND operation_id=public.savings_operation() AND actor_id=public.savings_viewer()
          AND kind IN ('link','create_transaction') AND state='prepared' AND goal_id=NEW.goal_id;
        IF r.operation_id IS NULL OR t.id IS NULL OR t.type<>'transfer' OR t.source_kind IS NOT NULL OR t.repeat<>'none'
          OR NOT public.savings_goal_access(NEW.goal_id) OR NOT EXISTS(SELECT 1 FROM public.family_savings_goals g
          WHERE g.id=NEW.goal_id AND g.funding_mode='personal_accounts' AND g.status='active')
          OR NOT EXISTS(SELECT 1 FROM public.members m WHERE m.id=public.savings_viewer()
            AND (m.role IN ('owner','admin') OR t.member_id=m.id)) THEN
          RAISE EXCEPTION 'Invalid savings transfer link' USING ERRCODE='23514'; END IF;
        NEW.structure_hash:=md5(concat_ws(':',t.type,t.account_id,t.to_account_id,t.member_id));
        RETURN NEW;
      END $$;
      CREATE TRIGGER savings_transfer_valid BEFORE INSERT OR UPDATE ON family_savings_transfers
        FOR EACH ROW EXECUTE FUNCTION savings_transfer_guard();
      CREATE FUNCTION savings_make_sides() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
        DECLARE t public.transactions; own_from uuid; own_to uuid;
      BEGIN
        SELECT * INTO t FROM public.transactions WHERE id=NEW.transaction_id;
        SELECT p.member_id INTO own_from FROM public.family_savings_accounts p JOIN public.members m ON m.id=p.member_id
          WHERE p.goal_id=NEW.goal_id AND p.account_id=t.account_id AND p.active
            AND m.membership_state='active' AND m.status='active'
            AND EXISTS(SELECT 1 FROM public.family_savings_goals g WHERE g.id=NEW.goal_id
              AND (g.created_by_member_id=m.id OR m.role IN ('owner','admin') OR EXISTS(
                SELECT 1 FROM public.family_savings_members gm WHERE gm.goal_id=g.id AND gm.member_id=m.id AND gm.active)));
        SELECT p.member_id INTO own_to FROM public.family_savings_accounts p JOIN public.members m ON m.id=p.member_id
          WHERE p.goal_id=NEW.goal_id AND p.account_id=t.to_account_id AND p.active
            AND m.membership_state='active' AND m.status='active'
            AND EXISTS(SELECT 1 FROM public.family_savings_goals g WHERE g.id=NEW.goal_id
              AND (g.created_by_member_id=m.id OR m.role IN ('owner','admin') OR EXISTS(
                SELECT 1 FROM public.family_savings_members gm WHERE gm.goal_id=g.id AND gm.member_id=m.id AND gm.active)));
        IF (own_from IS NULL AND own_to IS NULL) OR own_from=own_to THEN
          RAISE EXCEPTION 'Select a contributing personal account first' USING ERRCODE='23514'; END IF;
        IF own_from IS NOT NULL THEN INSERT INTO public.family_savings_transfer_sides
          VALUES(NEW.transaction_id,'debit',NEW.goal_id,NEW.family_id,own_from,t.account_id); END IF;
        IF own_to IS NOT NULL THEN INSERT INTO public.family_savings_transfer_sides
          VALUES(NEW.transaction_id,'credit',NEW.goal_id,NEW.family_id,own_to,t.to_account_id); END IF;
        UPDATE public.family_savings_goals SET revision=revision WHERE id=NEW.goal_id;
        RETURN NULL;
      END $$;
      CREATE TRIGGER savings_transfer_sides AFTER INSERT ON family_savings_transfers FOR EACH ROW EXECUTE FUNCTION savings_make_sides();
      CREATE FUNCTION savings_transfer_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
      DECLARE gid uuid;
      BEGIN
        SELECT goal_id INTO gid FROM public.family_savings_transfers WHERE transaction_id=OLD.id;
        IF gid IS NOT NULL THEN
          IF TG_OP='UPDATE' AND (NEW.type,NEW.account_id,NEW.to_account_id,NEW.member_id)
            IS DISTINCT FROM (OLD.type,OLD.account_id,OLD.to_account_id,OLD.member_id) THEN
            DELETE FROM public.family_savings_transfers WHERE transaction_id=OLD.id;
          END IF;
          UPDATE public.family_savings_goals SET revision=revision WHERE id=gid;
        END IF;
        RETURN NULL;
      END $$;
      CREATE TRIGGER savings_transfer_money AFTER UPDATE OR DELETE ON transactions
        FOR EACH ROW EXECUTE FUNCTION savings_transfer_changed();
      CREATE FUNCTION savings_link_deleted() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
      SET search_path=pg_catalog SET row_security=off AS $$
      BEGIN UPDATE public.family_savings_goals SET revision=revision WHERE id=OLD.goal_id; RETURN NULL; END $$;
      CREATE TRIGGER savings_link_removed AFTER DELETE ON family_savings_transfers
        FOR EACH ROW EXECUTE FUNCTION savings_link_deleted();
      CREATE TRIGGER savings_selection_removed AFTER DELETE ON family_savings_accounts
        FOR EACH ROW EXECUTE FUNCTION savings_link_deleted();
      CREATE TRIGGER savings_member_statement BEFORE UPDATE OF role,membership_state OR DELETE ON members
        FOR EACH STATEMENT EXECUTE FUNCTION wallet_financial_statement_lock();

      CREATE OR REPLACE FUNCTION public.wallet_ledger_balance(aid uuid, excluded uuid DEFAULT NULL)
        RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT a.initial_balance + coalesce((SELECT sum(
          CASE WHEN t.account_id=a.id THEN CASE WHEN t.type='income' THEN t.amount ELSE -t.amount END ELSE 0 END
          + CASE WHEN t.type='transfer' AND t.to_account_id=a.id THEN t.amount ELSE 0 END)
          FROM public.transactions t WHERE t.family_id=a.family_id
          AND (excluded IS NULL OR (t.id<>excluded AND t.transfer_fee_for_id IS DISTINCT FROM excluded))),0)
        FROM public.accounts a JOIN public.members viewer ON viewer.id=public.savings_viewer() AND viewer.family_id=a.family_id
        WHERE a.id=aid AND ((a.ownership_scope='member' AND (a.member_id=viewer.id OR viewer.role IN ('owner','admin')))
          OR (a.ownership_scope='family' AND public.savings_wallet_access(a.id)))
        $$;
      CREATE OR REPLACE FUNCTION public.wallet_account_has_transactions(aid uuid) RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET row_security=off AS $$
        SELECT EXISTS(SELECT 1 FROM public.transactions t WHERE t.family_id=a.family_id AND (t.account_id=a.id OR t.to_account_id=a.id))
        FROM public.accounts a JOIN public.members viewer ON viewer.id=public.savings_viewer() AND viewer.family_id=a.family_id
        WHERE a.id=aid AND ((a.ownership_scope='member' AND (a.member_id=viewer.id OR viewer.role IN ('owner','admin')))
          OR (a.ownership_scope='family' AND public.savings_wallet_access(a.id)))
        $$;
      REVOKE ALL ON FUNCTION public.savings_viewer() FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_goal_access(uuid,boolean) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_wallet_access(uuid,boolean) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_hidden_wallets() FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_total(uuid,boolean) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_protected_member(uuid) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_receipt_goal(uuid) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_forget_private(uuid) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_touch_goal(uuid) FROM PUBLIC;
      REVOKE ALL ON FUNCTION public.savings_can_link(uuid,uuid) FROM PUBLIC;
    """)


def downgrade():
    # Never discard new money/metadata to make a downgrade succeed.
    op.execute("""DO $$ BEGIN IF EXISTS(SELECT 1 FROM accounts WHERE ownership_scope='family')
      OR EXISTS(SELECT 1 FROM family_savings_goals) OR EXISTS(SELECT 1 FROM family_savings_operations) THEN
      RAISE EXCEPTION 'Family savings data requires a compatible backend; downgrade refused'; END IF; END $$""")
    op.execute("""
      DROP TRIGGER savings_financial_before ON transactions;
      DROP TRIGGER savings_financial_after ON transactions;
      DROP TRIGGER savings_transfer_money ON transactions;
      DROP TRIGGER savings_account_shape ON accounts;
      DROP TRIGGER savings_member_statement ON members;
      DROP POLICY savings_account_read ON accounts;
      DROP TABLE family_savings_transfer_sides, family_savings_transfers, family_savings_accounts,
        family_savings_members, family_wallet_access, family_savings_operations, family_savings_goals CASCADE;
      DROP FUNCTION savings_account_guard(), savings_financial_guard(), savings_financial_complete(),
        savings_goal_guard(), savings_operation_guard(), savings_operation_complete(), savings_transfer_guard(),
        savings_make_sides(), savings_transfer_changed(), savings_link_deleted() CASCADE;
      DROP FUNCTION public.savings_hidden_wallets(), public.savings_total(uuid,boolean), public.savings_protected_member(uuid),
        public.savings_receipt_goal(uuid), public.savings_forget_private(uuid), public.savings_touch_goal(uuid), public.savings_can_link(uuid,uuid);
      DROP FUNCTION public.savings_goal_access(uuid,boolean), public.savings_wallet_access(uuid,boolean),
        public.savings_operation(), public.savings_viewer() CASCADE;
      ALTER TABLE accounts DROP CONSTRAINT account_ownership_shape;
      ALTER TABLE accounts DROP CONSTRAINT uq_accounts_id_family;
      ALTER TABLE accounts DROP COLUMN ownership_scope, DROP COLUMN created_by_member_id, DROP COLUMN archived;
      ALTER TABLE accounts ALTER COLUMN member_id SET NOT NULL;
    """)
    # Restore the preceding functions exactly from its original migration body.
    from pathlib import Path
    original = Path(__file__).with_name("0037_wallet_corrections.py").read_text(encoding="utf-8")
    start = original.index("CREATE FUNCTION public.wallet_ledger_balance")
    end = original.index("-- Statement-level acquisition", start)
    op.execute(original[start:end].replace("CREATE FUNCTION public.", "CREATE OR REPLACE FUNCTION public."))
