\restrict dbmate

-- Dumped from database version 18.7
-- Dumped by pg_dump version 18.7

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pgboss; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA pgboss;


--
-- Name: job_state; Type: TYPE; Schema: pgboss; Owner: -
--

CREATE TYPE pgboss.job_state AS ENUM (
    'created',
    'retry',
    'active',
    'completed',
    'cancelled',
    'failed'
);


--
-- Name: create_queue(text, jsonb); Type: FUNCTION; Schema: pgboss; Owner: -
--

CREATE FUNCTION pgboss.create_queue(queue_name text, options jsonb) RETURNS void
    LANGUAGE plpgsql
    AS $_$
    DECLARE
      tablename varchar := CASE WHEN options->>'partition' = 'true'
                            THEN 'j' || encode(sha224(queue_name::bytea), 'hex')
                            ELSE 'job_common'
                            END;
      queue_created_on timestamptz;
    BEGIN

      WITH q as (
        INSERT INTO pgboss.queue (
          name,
          policy,
          retry_limit,
          retry_delay,
          retry_backoff,
          retry_delay_max,
          expire_seconds,
          retention_seconds,
          deletion_seconds,
          warning_queued,
          dead_letter,
          partition,
          table_name,
          heartbeat_seconds,
          notify,
          created_on,
          updated_on
        )
        VALUES (
          queue_name,
          options->>'policy',
          COALESCE((options->>'retryLimit')::int, 2),
          COALESCE((options->>'retryDelay')::int, 0),
          COALESCE((options->>'retryBackoff')::bool, false),
          (options->>'retryDelayMax')::int,
          COALESCE((options->>'expireInSeconds')::int, 900),
          COALESCE((options->>'retentionSeconds')::int, 1209600),
          COALESCE((options->>'deleteAfterSeconds')::int, 604800),
          COALESCE((options->>'warningQueueSize')::int, 0),
          options->>'deadLetter',
          COALESCE((options->>'partition')::bool, false),
          tablename,
          (options->>'heartbeatSeconds')::int,
          COALESCE((options->>'notify')::bool, false),
          pgboss.job_now(),
          pgboss.job_now()
        )
        ON CONFLICT DO NOTHING
        RETURNING created_on
      )
      SELECT created_on into queue_created_on from q;

      IF queue_created_on IS NULL OR options->>'partition' IS DISTINCT FROM 'true' THEN
        RETURN;
      END IF;

      EXECUTE format('CREATE TABLE pgboss.%I (LIKE pgboss.job INCLUDING DEFAULTS)', tablename);

      EXECUTE pgboss.job_table_format($cmd$ALTER TABLE pgboss.job ADD PRIMARY KEY (name, id)$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT q_fkey FOREIGN KEY (name) REFERENCES pgboss.queue (name) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT dlq_fkey FOREIGN KEY (dead_letter) REFERENCES pgboss.queue (name) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED$cmd$, tablename);

      EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i11 ON pgboss.job (name, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i4 ON pgboss.job (name, singleton_on, COALESCE(singleton_key, '')) WHERE state <> 'cancelled' AND singleton_on IS NOT NULL$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i7 ON pgboss.job (name, group_id) WHERE state = 'active' AND group_id IS NOT NULL$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i9 ON pgboss.job (name, id) WHERE blocking AND state = 'completed'$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i12 ON pgboss.job (source_root_id) WHERE source_root_id IS NOT NULL$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i13 ON pgboss.job (name, singleton_key) WHERE state = 'created' AND upsert_by_key$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i14 ON pgboss.job (name, state, blocked, start_after) WHERE state IN ('created', 'retry', 'active', 'failed')$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i15 ON pgboss.job (name, created_on)$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i16 ON pgboss.job (name, completed_on) WHERE completed_on IS NOT NULL$cmd$, tablename);
      EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i17 ON pgboss.job (name, singleton_key, created_on) WHERE state < 'active' AND singleton_key IS NOT NULL$cmd$, tablename);

      IF options->>'policy' = 'short' THEN
        EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i1 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state = 'created' AND policy = 'short'$cmd$, tablename);
      ELSIF options->>'policy' = 'singleton' THEN
        EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i2 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state = 'active' AND policy = 'singleton'$cmd$, tablename);
      ELSIF options->>'policy' = 'stately' THEN
        EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i3 ON pgboss.job (name, state, COALESCE(singleton_key, '')) WHERE state <= 'active' AND policy = 'stately'$cmd$, tablename);
      ELSIF options->>'policy' = 'exclusive' THEN
        EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i6 ON pgboss.job (name, COALESCE(singleton_key, '')) WHERE state <= 'active' AND policy = 'exclusive'$cmd$, tablename);
      ELSIF options->>'policy' = 'key_strict_fifo' THEN
        EXECUTE pgboss.job_table_format($cmd$CREATE UNIQUE INDEX job_i8 ON pgboss.job (name, singleton_key) WHERE state IN ('active', 'retry', 'failed') AND policy = 'key_strict_fifo'$cmd$, tablename);
        EXECUTE pgboss.job_table_format($cmd$CREATE INDEX job_i10 ON pgboss.job (name, singleton_key, state DESC, created_on, id) INCLUDE (start_after) WHERE state < 'active' AND NOT blocked AND policy = 'key_strict_fifo'$cmd$, tablename);
        EXECUTE pgboss.job_table_format($cmd$ALTER TABLE pgboss.job ADD CONSTRAINT job_key_strict_fifo_singleton_key_check CHECK (NOT (policy = 'key_strict_fifo' AND singleton_key IS NULL))$cmd$, tablename);
      END IF;

      EXECUTE format('ALTER TABLE pgboss.%I ADD CONSTRAINT cjc CHECK (name=%L)', tablename, queue_name);
      EXECUTE format('ALTER TABLE pgboss.job ATTACH PARTITION pgboss.%I FOR VALUES IN (%L)', tablename, queue_name);
    END;
    $_$;


--
-- Name: delete_queue(text); Type: FUNCTION; Schema: pgboss; Owner: -
--

CREATE FUNCTION pgboss.delete_queue(queue_name text) RETURNS void
    LANGUAGE plpgsql
    AS $$
    DECLARE
      v_table varchar;
      v_partition bool;
    BEGIN

      SELECT table_name, partition
      FROM pgboss.queue
      WHERE name = queue_name
      INTO v_table, v_partition;

      IF v_partition THEN
        EXECUTE format('DROP TABLE IF EXISTS pgboss.%I', v_table);
      ELSE
        EXECUTE format('DELETE FROM pgboss.%I WHERE name = %L', v_table, queue_name);
      END IF;

      DELETE FROM pgboss.queue WHERE name = queue_name;
    END;
    $$;


--
-- Name: job_now(); Type: FUNCTION; Schema: pgboss; Owner: -
--

CREATE FUNCTION pgboss.job_now() RETURNS timestamp with time zone
    LANGUAGE sql STABLE
    AS $$
      SELECT pg_catalog.now();
    $$;


--
-- Name: job_table_format(text, text); Type: FUNCTION; Schema: pgboss; Owner: -
--

CREATE FUNCTION pgboss.job_table_format(command text, table_name text) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $_$
      SELECT format(
        regexp_replace(
          regexp_replace(command, '\.job\y', '.%1$I', 'g'),
          '\yjob_i(\d+)', '%1$s_i\1', 'g'
        ),
        table_name
      );
    $_$;


--
-- Name: job_table_run(text, text, text); Type: FUNCTION; Schema: pgboss; Owner: -
--

CREATE FUNCTION pgboss.job_table_run(command text, tbl_name text DEFAULT NULL::text, queue_name text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql
    AS $$
    DECLARE
      tbl RECORD;
    BEGIN
      IF queue_name IS NOT NULL THEN
        SELECT table_name INTO tbl_name FROM pgboss.queue WHERE name = queue_name;
      END IF;

      IF tbl_name IS NOT NULL THEN
        EXECUTE pgboss.job_table_format(command, tbl_name);
        RETURN;
      END IF;

      EXECUTE pgboss.job_table_format(command, 'job_common');

      FOR tbl IN SELECT table_name FROM pgboss.queue WHERE partition = true
      LOOP
        EXECUTE pgboss.job_table_format(command, tbl.table_name);
      END LOOP;
    END;
    $$;


--
-- Name: job_table_run_async(text, integer, text, text, text); Type: FUNCTION; Schema: pgboss; Owner: -
--

CREATE FUNCTION pgboss.job_table_run_async(command_name text, version integer, command text, tbl_name text DEFAULT NULL::text, queue_name text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql
    AS $$
    BEGIN
      IF queue_name IS NOT NULL THEN
        SELECT table_name INTO tbl_name FROM pgboss.queue WHERE name = queue_name;
      END IF;

      IF tbl_name IS NOT NULL THEN
        INSERT INTO pgboss.bam (name, version, status, queue, table_name, command)
        VALUES (
          command_name,
          version,
          'pending',
          queue_name,
          tbl_name,
          pgboss.job_table_format(command, tbl_name)
        );
        RETURN;
      END IF;

      INSERT INTO pgboss.bam (name, version, status, queue, table_name, command)
      SELECT
        command_name,
        version,
        'pending',
        NULL,
        'job_common',
        pgboss.job_table_format(command, 'job_common')
      UNION ALL
      SELECT
        command_name,
        version,
        'pending',
        queue.name,
        queue.table_name,
        pgboss.job_table_format(command, queue.table_name)
      FROM pgboss.queue
      WHERE partition = true;
    END;
    $$;


--
-- Name: apply_tenant_policy(regclass); Type: PROCEDURE; Schema: public; Owner: -
--

CREATE PROCEDURE public.apply_tenant_policy(IN tbl regclass)
    LANGUAGE plpgsql
    AS $$
begin
  execute format('alter table %s enable row level security', tbl);
  execute format('alter table %s force row level security', tbl);
  execute format(
    'create policy tenant_isolation on %s to praxis_app '
    'using (tenant_id = current_tenant_id()) with check (tenant_id = current_tenant_id())', tbl);
end $$;


--
-- Name: audit_log_chain(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.audit_log_chain() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  last record;
begin
  -- One writer per college at a time, so the chain never forks. Each statement below takes a
  -- new snapshot under READ COMMITTED, so it sees the row the previous writer committed.
  perform pg_advisory_xact_lock(hashtextextended('audit_log:' || new.tenant_id::text, 0));
  select seq, hash into last from audit_log
    where tenant_id = new.tenant_id order by seq desc limit 1;
  new.seq := coalesce(last.seq, 0) + 1;
  new.at := now();
  new.prev_hash := last.hash;
  new.hash := sha256(coalesce(last.hash, ''::bytea) || convert_to(audit_row_text(new), 'UTF8'));
  return new;
end $$;


--
-- Name: current_tenant_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_tenant_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_log (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    seq bigint DEFAULT 0 NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid,
    before jsonb,
    after jsonb,
    request_id text,
    prev_hash bytea,
    hash bytea DEFAULT '\x'::bytea NOT NULL,
    actor_kind text DEFAULT 'user'::text NOT NULL,
    CONSTRAINT audit_log_action_check CHECK ((action ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$'::text)),
    CONSTRAINT audit_log_actor CHECK (((actor_kind = 'user'::text) = (actor_id IS NOT NULL))),
    CONSTRAINT audit_log_actor_kind_check CHECK ((actor_kind = ANY (ARRAY['user'::text, 'platform'::text, 'system'::text])))
);

ALTER TABLE ONLY public.audit_log FORCE ROW LEVEL SECURITY;


--
-- Name: audit_row_text(public.audit_log); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.audit_row_text(r public.audit_log) RETURNS text
    LANGUAGE sql IMMUTABLE
    AS $$
    select jsonb_build_array(r.tenant_id, r.seq, (extract(epoch from r.at) * 1000000)::bigint,
      r.actor_kind, r.actor_id, r.action, r.entity_type, r.entity_id, r.before, r.after,
      r.request_id)::text
  $$;


--
-- Name: clear_demo_functions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_demo_functions() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  removed integer;
begin
  if not exists (select 1 from tenants where id = current_tenant_id() and slug like '%demo') then
    raise exception 'clear_demo_functions: only a demo college';
  end if;
  delete from functions where tenant_id = current_tenant_id();
  get diagnostics removed = row_count;
  return removed;
end $$;


--
-- Name: clear_demo_stock(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.clear_demo_stock() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  removed integer;
begin
  if not exists (select 1 from tenants where id = current_tenant_id() and slug like '%demo') then
    raise exception 'clear_demo_stock: only a demo college';
  end if;
  delete from stock_entries where tenant_id = current_tenant_id();
  get diagnostics removed = row_count;
  delete from stock_bills where tenant_id = current_tenant_id();
  return removed;
end $$;


--
-- Name: college_ids(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.college_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    select id from tenants where kind = 'college'
  $$;


--
-- Name: erase_consent_entries(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.erase_consent_entries(person uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  removed integer;
begin
  if not exists (
    select 1 from users
    where id = person and tenant_id = current_tenant_id() and status = 'deletion_pending'
  ) then
    raise exception 'erase_consent_entries: not a person being deleted in this college';
  end if;
  delete from consent_entries where user_id = person and tenant_id = current_tenant_id();
  get diagnostics removed = row_count;
  return removed;
end $$;


--
-- Name: erase_function_notes(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.erase_function_notes(person uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  who record;
  blanked integer;
begin
  select name, urn into who from users
  where id = person and tenant_id = current_tenant_id() and status = 'deletion_pending';
  if not found then
    raise exception 'erase_function_notes: not a person being deleted in this college';
  end if;
  -- Words only, spaced, lower case: so 'Asha Rao,' matches 'asha  rao' and 'Ashar' does not.
  update function_updates u set body = 'Erased with the person.'
  where u.tenant_id = current_tenant_id() and u.kind = 'note'
    and exists (
      select 1 from unnest(array[
        case when btrim(who.name) ~ '[[:alnum:]][^[:alnum:]]+[[:alnum:]]' then who.name end,
        case when length(regexp_replace(who.urn, '[^[:alnum:]]+', '', 'g')) >= 4
          or who.urn ~ '[[:alpha:]]' then who.urn end
      ]) as n(v)
      where btrim(regexp_replace(lower(coalesce(n.v, '')), '[^[:alnum:]]+', ' ', 'g')) <> ''
        and position(
          ' ' || btrim(regexp_replace(lower(n.v), '[^[:alnum:]]+', ' ', 'g')) || ' '
          in ' ' || regexp_replace(lower(u.body), '[^[:alnum:]]+', ' ', 'g') || ' '
        ) > 0
    );
  get diagnostics blanked = row_count;
  return blanked;
end $$;


--
-- Name: erase_function_version_names(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.erase_function_version_names(person uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
declare
  renamed integer;
begin
  perform 1 from users
  where id = person and tenant_id = current_tenant_id() and status = 'deletion_pending';
  if not found then
    raise exception 'erase_function_version_names: not a person being deleted in this college';
  end if;
  update function_versions v set snapshot = v.snapshot
    || case when v.snapshot ->> 'inChargeId' = person::text
         then '{"inChargeName": "Erased person"}'::jsonb else '{}'::jsonb end
    || case when v.snapshot ->> 'permittedBy' = person::text
         then '{"permittedByName": "Erased person"}'::jsonb else '{}'::jsonb end
    || case when v.issued_by = person
         then '{"issuedByName": "Erased person"}'::jsonb else '{}'::jsonb end
  where v.tenant_id = current_tenant_id()
    and (v.issued_by = person
      or v.snapshot ->> 'inChargeId' = person::text
      or v.snapshot ->> 'permittedBy' = person::text);
  get diagnostics renamed = row_count;
  return renamed;
end $$;


--
-- Name: refuse_change(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.refuse_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ begin raise exception '% is append-only', tg_table_name; end $$;


--
-- Name: resolve_tenant(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.resolve_tenant(request_host text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
    select d.tenant_id
    from tenant_domains d join tenants t on t.id = d.tenant_id
    where d.host = lower(request_host) and t.status = 'active'
  $$;


--
-- Name: set_college_names(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_college_names(full_name text, short text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
begin
  if current_tenant_id() is null then
    raise exception 'set_college_names: no college in context';
  end if;
  update tenants set name = full_name, short_name = short, updated_at = now()
  where id = current_tenant_id() and kind = 'college';
  if not found then
    raise exception 'set_college_names: not a college';
  end if;
end $$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ begin new.updated_at := now(); return new; end $$;


--
-- Name: bam; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.bam (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    version integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    queue text,
    table_name text NOT NULL,
    command text NOT NULL,
    error text,
    created_on timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    started_on timestamp with time zone,
    completed_on timestamp with time zone
);


--
-- Name: instance; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.instance (
    id uuid NOT NULL,
    name text,
    host text NOT NULL,
    pid integer NOT NULL,
    version text NOT NULL,
    node_version text NOT NULL,
    application_name text,
    heartbeat_seconds integer NOT NULL,
    supervise boolean NOT NULL,
    schedule boolean NOT NULL,
    migrate boolean NOT NULL,
    persist_queue_stats boolean NOT NULL,
    persist_warnings boolean NOT NULL,
    pool_max integer,
    pool_total integer,
    pool_idle integer,
    pool_waiting integer,
    workers jsonb DEFAULT '[]'::jsonb NOT NULL,
    metrics jsonb,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    crash_restarts integer DEFAULT 0 NOT NULL,
    crash_restarts_since timestamp with time zone,
    started_on timestamp with time zone DEFAULT now() NOT NULL,
    heartbeat_on timestamp with time zone DEFAULT now() NOT NULL,
    stopped_on timestamp with time zone
);


--
-- Name: job; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.job (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    priority integer DEFAULT 0 NOT NULL,
    data jsonb,
    state pgboss.job_state DEFAULT 'created'::pgboss.job_state NOT NULL,
    retry_limit integer DEFAULT 2 NOT NULL,
    retry_count integer DEFAULT 0 NOT NULL,
    retry_delay integer DEFAULT 0 NOT NULL,
    retry_backoff boolean DEFAULT false NOT NULL,
    retry_delay_max integer,
    expire_seconds integer DEFAULT 900 NOT NULL,
    deletion_seconds integer DEFAULT 604800 NOT NULL,
    singleton_key text,
    singleton_on timestamp without time zone,
    group_id text,
    group_tier text,
    start_after timestamp with time zone DEFAULT now() NOT NULL,
    created_on timestamp with time zone DEFAULT now() NOT NULL,
    started_on timestamp with time zone,
    completed_on timestamp with time zone,
    keep_until timestamp with time zone DEFAULT (now() + '336:00:00'::interval) NOT NULL,
    output jsonb,
    dead_letter text,
    policy text,
    heartbeat_on timestamp with time zone,
    heartbeat_seconds integer,
    blocked boolean DEFAULT false NOT NULL,
    blocking boolean DEFAULT false NOT NULL,
    pending_dependencies integer DEFAULT 0 NOT NULL,
    source_name text,
    source_id uuid,
    source_created_on timestamp with time zone,
    source_retry_count integer,
    source_output jsonb,
    source_root_id uuid,
    trace_context jsonb,
    upsert_by_key boolean
)
PARTITION BY LIST (name);


--
-- Name: job_common; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.job_common (
    id uuid DEFAULT gen_random_uuid() CONSTRAINT job_id_not_null NOT NULL,
    name text CONSTRAINT job_name_not_null NOT NULL,
    priority integer DEFAULT 0 CONSTRAINT job_priority_not_null NOT NULL,
    data jsonb,
    state pgboss.job_state DEFAULT 'created'::pgboss.job_state CONSTRAINT job_state_not_null NOT NULL,
    retry_limit integer DEFAULT 2 CONSTRAINT job_retry_limit_not_null NOT NULL,
    retry_count integer DEFAULT 0 CONSTRAINT job_retry_count_not_null NOT NULL,
    retry_delay integer DEFAULT 0 CONSTRAINT job_retry_delay_not_null NOT NULL,
    retry_backoff boolean DEFAULT false CONSTRAINT job_retry_backoff_not_null NOT NULL,
    retry_delay_max integer,
    expire_seconds integer DEFAULT 900 CONSTRAINT job_expire_seconds_not_null NOT NULL,
    deletion_seconds integer DEFAULT 604800 CONSTRAINT job_deletion_seconds_not_null NOT NULL,
    singleton_key text,
    singleton_on timestamp without time zone,
    group_id text,
    group_tier text,
    start_after timestamp with time zone DEFAULT now() CONSTRAINT job_start_after_not_null NOT NULL,
    created_on timestamp with time zone DEFAULT now() CONSTRAINT job_created_on_not_null NOT NULL,
    started_on timestamp with time zone,
    completed_on timestamp with time zone,
    keep_until timestamp with time zone DEFAULT (now() + '336:00:00'::interval) CONSTRAINT job_keep_until_not_null NOT NULL,
    output jsonb,
    dead_letter text,
    policy text,
    heartbeat_on timestamp with time zone,
    heartbeat_seconds integer,
    blocked boolean DEFAULT false CONSTRAINT job_blocked_not_null NOT NULL,
    blocking boolean DEFAULT false CONSTRAINT job_blocking_not_null NOT NULL,
    pending_dependencies integer DEFAULT 0 CONSTRAINT job_pending_dependencies_not_null NOT NULL,
    source_name text,
    source_id uuid,
    source_created_on timestamp with time zone,
    source_retry_count integer,
    source_output jsonb,
    source_root_id uuid,
    trace_context jsonb,
    upsert_by_key boolean,
    CONSTRAINT job_key_strict_fifo_singleton_key_check CHECK ((NOT ((policy = 'key_strict_fifo'::text) AND (singleton_key IS NULL))))
);


--
-- Name: job_dependency; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.job_dependency (
    child_name text NOT NULL,
    child_id uuid NOT NULL,
    parent_name text NOT NULL,
    parent_id uuid NOT NULL
);


--
-- Name: queue; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.queue (
    name text NOT NULL,
    policy text NOT NULL,
    retry_limit integer NOT NULL,
    retry_delay integer NOT NULL,
    retry_backoff boolean NOT NULL,
    retry_delay_max integer,
    expire_seconds integer NOT NULL,
    retention_seconds integer NOT NULL,
    deletion_seconds integer NOT NULL,
    dead_letter text,
    partition boolean NOT NULL,
    table_name text NOT NULL,
    deferred_count integer DEFAULT 0 NOT NULL,
    blocked_count integer DEFAULT 0 NOT NULL,
    queued_count integer DEFAULT 0 NOT NULL,
    ready_count integer DEFAULT 0 NOT NULL,
    warning_queued integer DEFAULT 0 NOT NULL,
    active_count integer DEFAULT 0 NOT NULL,
    failed_count integer DEFAULT 0 NOT NULL,
    total_count integer DEFAULT 0 NOT NULL,
    retained_count integer,
    retained_on timestamp with time zone,
    created_delta integer DEFAULT 0 NOT NULL,
    completed_delta integer DEFAULT 0 NOT NULL,
    failed_delta integer DEFAULT 0 NOT NULL,
    delta_on timestamp with time zone,
    delta_seconds integer,
    wait_bins integer[],
    run_bins integer[],
    ready_oldest_seconds integer,
    ready_history integer[] DEFAULT '{}'::integer[] NOT NULL,
    heartbeat_seconds integer,
    notify boolean DEFAULT false NOT NULL,
    paused_on timestamp with time zone,
    singletons_active text[],
    monitor_claim_on timestamp with time zone,
    monitor_on timestamp with time zone,
    maintain_on timestamp with time zone,
    created_on timestamp with time zone DEFAULT now() NOT NULL,
    updated_on timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT queue_check CHECK ((dead_letter IS DISTINCT FROM name))
);


--
-- Name: queue_stats; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.queue_stats (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    deferred_count integer DEFAULT 0 NOT NULL,
    queued_count integer DEFAULT 0 NOT NULL,
    ready_count integer DEFAULT 0 NOT NULL,
    active_count integer DEFAULT 0 NOT NULL,
    failed_count integer DEFAULT 0 NOT NULL,
    total_count integer DEFAULT 0 NOT NULL,
    created_delta integer,
    completed_delta integer,
    failed_delta integer,
    delta_seconds integer,
    delta_on timestamp with time zone,
    wait_bins integer[],
    run_bins integer[],
    ready_oldest_seconds integer,
    captured_on timestamp with time zone DEFAULT now() NOT NULL
)
PARTITION BY RANGE (captured_on);


--
-- Name: schedule; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.schedule (
    name text NOT NULL,
    key text DEFAULT ''::text NOT NULL,
    kind text DEFAULT 'cron'::text NOT NULL,
    cron text NOT NULL,
    timezone text DEFAULT 'UTC'::text,
    data jsonb,
    options jsonb,
    created_on timestamp with time zone DEFAULT now() NOT NULL,
    updated_on timestamp with time zone DEFAULT now() NOT NULL,
    last_job_id uuid,
    sent_on timestamp with time zone,
    CONSTRAINT schedule_kind_check CHECK ((kind = ANY (ARRAY['cron'::text, 'rrule'::text])))
);


--
-- Name: subscription; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.subscription (
    event text NOT NULL,
    name text NOT NULL,
    created_on timestamp with time zone DEFAULT now() NOT NULL,
    updated_on timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: version; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.version (
    version integer NOT NULL,
    cron_on timestamp with time zone,
    bam_on timestamp with time zone,
    flow_on timestamp with time zone,
    reindex_on timestamp with time zone,
    monitor_backoff_on timestamp with time zone
);


--
-- Name: warning; Type: TABLE; Schema: pgboss; Owner: -
--

CREATE TABLE pgboss.warning (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    type text NOT NULL,
    message text NOT NULL,
    data jsonb,
    created_on timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: activity_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.activity_sessions (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    kind text NOT NULL,
    batch_id uuid NOT NULL,
    subject_id uuid,
    term_id uuid,
    scheduled_on date NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    upload_window_minutes smallint DEFAULT 180 NOT NULL,
    allow_alternate_dish boolean DEFAULT false NOT NULL,
    copied_from_session_id uuid,
    status text DEFAULT 'open'::text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    upload_extended_until timestamp with time zone,
    lab_id uuid,
    ends_at timestamp with time zone,
    pax smallint,
    published_at timestamp with time zone DEFAULT now(),
    lab_clash_accepted boolean DEFAULT false NOT NULL,
    CONSTRAINT activity_sessions_check CHECK (((NOT allow_alternate_dish) OR (subject_id IS NOT NULL))),
    CONSTRAINT activity_sessions_ends_after_start CHECK (((ends_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT activity_sessions_kind_check CHECK ((kind = ANY (ARRAY['kitchen_lab'::text, 'outside_activity'::text]))),
    CONSTRAINT activity_sessions_pax_check CHECK (((pax >= 1) AND (pax <= 500))),
    CONSTRAINT activity_sessions_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'open'::text, 'closed'::text, 'archived'::text]))),
    CONSTRAINT activity_sessions_upload_window_minutes_check CHECK (((upload_window_minutes >= 30) AND (upload_window_minutes <= 1440)))
);

ALTER TABLE ONLY public.activity_sessions FORCE ROW LEVEL SECURITY;


--
-- Name: ai_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_cache (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    input_hash bytea NOT NULL,
    output text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT ai_cache_input_hash_check CHECK ((length(input_hash) = 32)),
    CONSTRAINT ai_cache_output_check CHECK ((length(output) <= 20000))
);

ALTER TABLE ONLY public.ai_cache FORCE ROW LEVEL SECURITY;


--
-- Name: ai_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_usage (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    feature text NOT NULL,
    model text NOT NULL,
    input_tokens integer DEFAULT 0 NOT NULL,
    output_tokens integer DEFAULT 0 NOT NULL,
    cost_paise numeric(12,4) DEFAULT 0 NOT NULL,
    is_cache_hit boolean DEFAULT false NOT NULL,
    input_hash bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ai_usage_cost_paise_check CHECK ((cost_paise >= (0)::numeric)),
    CONSTRAINT ai_usage_feature_check CHECK ((feature = 'improve_method'::text)),
    CONSTRAINT ai_usage_input_hash_check CHECK ((length(input_hash) = 32)),
    CONSTRAINT ai_usage_input_tokens_check CHECK ((input_tokens >= 0)),
    CONSTRAINT ai_usage_model_check CHECK (((length(model) >= 1) AND (length(model) <= 100))),
    CONSTRAINT ai_usage_output_tokens_check CHECK ((output_tokens >= 0))
);

ALTER TABLE ONLY public.ai_usage FORCE ROW LEVEL SECURITY;


--
-- Name: announcements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.announcements (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    author_id uuid NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    audience_type text NOT NULL,
    audience_role_id uuid,
    audience_batch_id uuid,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT announcements_audience_type_check CHECK ((audience_type = ANY (ARRAY['everyone'::text, 'role'::text, 'batch'::text]))),
    CONSTRAINT announcements_body_check CHECK (((length(body) >= 1) AND (length(body) <= 2000))),
    CONSTRAINT announcements_check CHECK (((audience_type = 'role'::text) = (audience_role_id IS NOT NULL))),
    CONSTRAINT announcements_check1 CHECK (((audience_type = 'batch'::text) = (audience_batch_id IS NOT NULL))),
    CONSTRAINT announcements_title_check CHECK (((length(title) >= 1) AND (length(title) <= 120)))
);

ALTER TABLE ONLY public.announcements FORCE ROW LEVEL SECURITY;


--
-- Name: assessment_components; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.assessment_components (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    assessment_id uuid NOT NULL,
    label text NOT NULL,
    marks_awarded numeric(6,2),
    marks_max numeric(6,2),
    comment text,
    "position" smallint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assessment_components_comment_check CHECK ((length(comment) <= 2000)),
    CONSTRAINT assessment_components_label_check CHECK (((length(label) >= 1) AND (length(label) <= 120))),
    CONSTRAINT assessment_components_marks_awarded_check CHECK ((marks_awarded >= (0)::numeric)),
    CONSTRAINT assessment_components_marks_max_check CHECK ((marks_max > (0)::numeric))
);

ALTER TABLE ONLY public.assessment_components FORCE ROW LEVEL SECURITY;


--
-- Name: assessments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.assessments (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    record_id uuid NOT NULL,
    assessor_id uuid NOT NULL,
    rating smallint,
    marks_awarded numeric(6,2),
    marks_max numeric(6,2),
    feedback text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    signed_off_at timestamp with time zone,
    signoff_name text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assessments_check CHECK (((marks_awarded IS NULL) OR ((marks_max IS NOT NULL) AND (marks_awarded <= marks_max)))),
    CONSTRAINT assessments_check1 CHECK (((status = 'signed_off'::text) = ((signed_off_at IS NOT NULL) AND (signoff_name IS NOT NULL)))),
    CONSTRAINT assessments_feedback_check CHECK ((length(feedback) <= 4000)),
    CONSTRAINT assessments_marks_awarded_check CHECK ((marks_awarded >= (0)::numeric)),
    CONSTRAINT assessments_marks_max_check CHECK ((marks_max > (0)::numeric)),
    CONSTRAINT assessments_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT assessments_signoff_name_check CHECK (((length(signoff_name) >= 1) AND (length(signoff_name) <= 120))),
    CONSTRAINT assessments_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'signed_off'::text])))
);

ALTER TABLE ONLY public.assessments FORCE ROW LEVEL SECURITY;


--
-- Name: attendance_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_entries (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    session_id uuid NOT NULL,
    window_id uuid,
    student_id uuid NOT NULL,
    status text NOT NULL,
    method text NOT NULL,
    marked_at timestamp with time zone DEFAULT now() NOT NULL,
    device_id uuid,
    is_user_verified boolean DEFAULT false NOT NULL,
    location_result text,
    selfie_media_id uuid,
    flags text[] DEFAULT '{}'::text[] NOT NULL,
    corrected_by uuid,
    correction_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT attendance_entries_check CHECK (((corrected_by IS NULL) = (correction_reason IS NULL))),
    CONSTRAINT attendance_entries_correction_reason_check CHECK (((length(correction_reason) >= 3) AND (length(correction_reason) <= 500))),
    CONSTRAINT attendance_entries_location_result_check CHECK ((location_result = ANY (ARRAY['inside'::text, 'outside'::text, 'unknown'::text]))),
    CONSTRAINT attendance_entries_method_check CHECK ((method = ANY (ARRAY['scan'::text, 'manual'::text, 'poster'::text]))),
    CONSTRAINT attendance_entries_status_check CHECK ((status = ANY (ARRAY['present'::text, 'absent'::text, 'late'::text, 'excused'::text])))
);

ALTER TABLE ONLY public.attendance_entries FORCE ROW LEVEL SECURITY;


--
-- Name: attendance_windows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_windows (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    session_id uuid NOT NULL,
    opened_by uuid,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    closes_at timestamp with time zone NOT NULL,
    closed_at timestamp with time zone,
    secret_encrypted bytea,
    step_seconds smallint DEFAULT 5 NOT NULL,
    options jsonb DEFAULT '{}'::jsonb NOT NULL,
    lab_screen_id uuid,
    CONSTRAINT attendance_windows_check CHECK ((closes_at > opened_at)),
    CONSTRAINT attendance_windows_check1 CHECK (((closed_at IS NULL) = (secret_encrypted IS NOT NULL))),
    CONSTRAINT attendance_windows_opened_by_someone CHECK (((opened_by IS NOT NULL) OR (lab_screen_id IS NOT NULL))),
    CONSTRAINT attendance_windows_secret_encrypted_check CHECK ((length(secret_encrypted) = 60)),
    CONSTRAINT attendance_windows_step_seconds_check CHECK (((step_seconds >= 2) AND (step_seconds <= 30)))
);

ALTER TABLE ONLY public.attendance_windows FORCE ROW LEVEL SECURITY;


--
-- Name: auth_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_accounts (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    account_id text NOT NULL,
    provider_id text NOT NULL,
    password text,
    access_token text,
    refresh_token text,
    id_token text,
    access_token_expires_at timestamp with time zone,
    refresh_token_expires_at timestamp with time zone,
    scope text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.auth_accounts FORCE ROW LEVEL SECURITY;


--
-- Name: auth_code_uses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_code_uses (
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    code_hash bytea NOT NULL,
    used_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT auth_code_uses_code_hash_check CHECK ((length(code_hash) = 32))
);

ALTER TABLE ONLY public.auth_code_uses FORCE ROW LEVEL SECURITY;


--
-- Name: auth_passkeys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_passkeys (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    name text,
    public_key text NOT NULL,
    credential_id text NOT NULL,
    counter integer NOT NULL,
    device_type text NOT NULL,
    backed_up boolean NOT NULL,
    transports text,
    aaguid text,
    created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE ONLY public.auth_passkeys FORCE ROW LEVEL SECURITY;


--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    token text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    ip_address text,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_strong_auth_at timestamp with time zone,
    last_passkey_auth_at timestamp with time zone
);

ALTER TABLE ONLY public.auth_sessions FORCE ROW LEVEL SECURITY;


--
-- Name: auth_sign_in_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sign_in_attempts (
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    email_hash bytea NOT NULL,
    window_started_at timestamp with time zone NOT NULL,
    window_failures integer NOT NULL,
    consecutive_failures integer NOT NULL,
    locked_until timestamp with time zone
);

ALTER TABLE ONLY public.auth_sign_in_attempts FORCE ROW LEVEL SECURITY;


--
-- Name: auth_two_factors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_two_factors (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    secret text NOT NULL,
    backup_codes text NOT NULL,
    verified boolean DEFAULT true NOT NULL,
    failed_verification_count integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone
);

ALTER TABLE ONLY public.auth_two_factors FORCE ROW LEVEL SECURITY;


--
-- Name: auth_verifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_verifications (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.auth_verifications FORCE ROW LEVEL SECURITY;


--
-- Name: batch_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.batch_members (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    batch_id uuid NOT NULL,
    user_id uuid NOT NULL,
    member_kind text NOT NULL,
    subject_id uuid,
    joined_on date DEFAULT CURRENT_DATE NOT NULL,
    left_on date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT batch_members_check CHECK (((left_on IS NULL) OR (left_on >= joined_on))),
    CONSTRAINT batch_members_member_kind_check CHECK ((member_kind = ANY (ARRAY['student'::text, 'faculty'::text])))
);

ALTER TABLE ONLY public.batch_members FORCE ROW LEVEL SECURITY;


--
-- Name: batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.batches (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    programme_id uuid NOT NULL,
    name text NOT NULL,
    start_year smallint NOT NULL,
    course_ends_on date NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT batches_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80))),
    CONSTRAINT batches_start_year_check CHECK (((start_year >= 2000) AND (start_year <= 2100))),
    CONSTRAINT batches_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.batches FORCE ROW LEVEL SECURITY;


--
-- Name: consent_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.consent_entries (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    purpose_key text NOT NULL,
    action text NOT NULL,
    given_by text NOT NULL,
    method text NOT NULL,
    notice_version text,
    recorded_by uuid,
    letter_on date,
    is_letter_verified boolean DEFAULT false NOT NULL,
    scan_media_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consent_entries_action_check CHECK ((action = ANY (ARRAY['given'::text, 'withdrawn'::text]))),
    CONSTRAINT consent_entries_check CHECK (((method <> 'paper_letter'::text) OR ((letter_on IS NOT NULL) AND (recorded_by IS NOT NULL)))),
    CONSTRAINT consent_entries_given_by_check CHECK ((given_by = ANY (ARRAY['self'::text, 'parent'::text]))),
    CONSTRAINT consent_entries_method_check CHECK ((method = ANY (ARRAY['in_app'::text, 'paper_letter'::text]))),
    CONSTRAINT consent_entries_purpose_key_check CHECK ((purpose_key = ANY (ARRAY['privacy_notice'::text, 'social_sharing'::text, 'showcase_name'::text, 'selfie_attendance'::text, 'location_check'::text, 'core_use_minor'::text, 'profile_photo'::text])))
);

ALTER TABLE ONLY public.consent_entries FORCE ROW LEVEL SECURITY;


--
-- Name: courses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.courses (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    key text,
    name text NOT NULL,
    parent_id uuid,
    "position" smallint NOT NULL,
    is_offered boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT courses_check CHECK (((parent_id IS NULL) OR (parent_id <> id))),
    CONSTRAINT courses_key_check CHECK ((key ~ '^[a-z][a-z0-9_]{0,40}$'::text)),
    CONSTRAINT courses_name_check CHECK (((length(name) >= 1) AND (length(name) <= 60))),
    CONSTRAINT courses_position_check CHECK ((("position" >= 0) AND ("position" <= 10000)))
);

ALTER TABLE ONLY public.courses FORCE ROW LEVEL SECURITY;


--
-- Name: device_change_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.device_change_requests (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    public_key jsonb NOT NULL,
    key_thumbprint text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT device_change_requests_check CHECK (((status = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT device_change_requests_key_thumbprint_check CHECK ((key_thumbprint ~ '^[A-Za-z0-9_-]{43}$'::text)),
    CONSTRAINT device_change_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text, 'replaced'::text])))
);

ALTER TABLE ONLY public.device_change_requests FORCE ROW LEVEL SECURITY;


--
-- Name: dish_ingredients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dish_ingredients (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    dish_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,
    quantity numeric(12,3) NOT NULL,
    unit_id uuid NOT NULL,
    mise_en_place text,
    "position" smallint NOT NULL,
    CONSTRAINT dish_ingredients_mise_en_place_check CHECK (((length(mise_en_place) >= 1) AND (length(mise_en_place) <= 200))),
    CONSTRAINT dish_ingredients_position_check CHECK ((("position" >= 0) AND ("position" <= 199))),
    CONSTRAINT dish_ingredients_quantity_check CHECK ((quantity > (0)::numeric))
);

ALTER TABLE ONLY public.dish_ingredients FORCE ROW LEVEL SECURITY;


--
-- Name: dish_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dish_revisions (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    dish_id uuid NOT NULL,
    changed_by uuid,
    snapshot jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.dish_revisions FORCE ROW LEVEL SECURITY;


--
-- Name: dishes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dishes (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    base_pax smallint NOT NULL,
    cooking_time_min smallint,
    temperature_c smallint,
    portion_size numeric(10,2),
    portion_unit_id uuid,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    course_id uuid,
    method text DEFAULT ''::text NOT NULL,
    prep_time_min smallint,
    kind text DEFAULT 'dish'::text NOT NULL,
    CONSTRAINT dishes_activity_no_cooking CHECK (((kind = 'dish'::text) OR ((cooking_time_min IS NULL) AND (temperature_c IS NULL)))),
    CONSTRAINT dishes_base_pax_check CHECK (((base_pax >= 1) AND (base_pax <= 500))),
    CONSTRAINT dishes_check CHECK (((portion_size IS NULL) = (portion_unit_id IS NULL))),
    CONSTRAINT dishes_code_check CHECK ((code ~ '^[A-Za-z0-9-]{1,20}$'::text)),
    CONSTRAINT dishes_cooking_time_min_check CHECK (((cooking_time_min >= 0) AND (cooking_time_min <= 1440))),
    CONSTRAINT dishes_kind_check CHECK ((kind = ANY (ARRAY['dish'::text, 'activity'::text]))),
    CONSTRAINT dishes_method_check CHECK ((length(method) <= 20000)),
    CONSTRAINT dishes_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT dishes_portion_size_check CHECK ((portion_size > (0)::numeric)),
    CONSTRAINT dishes_prep_time_min_check CHECK (((prep_time_min >= 0) AND (prep_time_min <= 1440))),
    CONSTRAINT dishes_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text]))),
    CONSTRAINT dishes_temperature_c_check CHECK (((temperature_c >= '-40'::integer) AND (temperature_c <= 400)))
);

ALTER TABLE ONLY public.dishes FORCE ROW LEVEL SECURITY;


--
-- Name: email_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_messages (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid,
    requested_by uuid,
    template text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    provider_message_id text,
    error text,
    sent_at timestamp with time zone,
    bounced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_messages_error_check CHECK ((length(error) <= 500)),
    CONSTRAINT email_messages_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sent'::text, 'failed'::text, 'bounced'::text, 'complained'::text]))),
    CONSTRAINT email_messages_template_check CHECK ((template ~ '^[a-z_]+$'::text))
);

ALTER TABLE ONLY public.email_messages FORCE ROW LEVEL SECURITY;


--
-- Name: erasure_archive; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.erasure_archive (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    erase_after timestamp with time zone NOT NULL,
    payload jsonb NOT NULL,
    object_keys text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.erasure_archive FORCE ROW LEVEL SECURITY;


--
-- Name: function_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.function_assignments (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    function_id uuid NOT NULL,
    user_id uuid NOT NULL,
    duty_id uuid NOT NULL,
    added_by uuid NOT NULL,
    seen_at timestamp with time zone,
    outcome text,
    hours numeric(4,1),
    confirmed_by uuid,
    confirmed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    duty_name text,
    CONSTRAINT function_assignments_check CHECK (((outcome IS NULL) = (confirmed_at IS NULL))),
    CONSTRAINT function_assignments_duty_name_check CHECK (((length(duty_name) >= 1) AND (length(duty_name) <= 60))),
    CONSTRAINT function_assignments_hours_check CHECK (((hours >= (0)::numeric) AND (hours <= (24)::numeric))),
    CONSTRAINT function_assignments_outcome_check CHECK ((outcome = ANY (ARRAY['worked'::text, 'absent'::text])))
);

ALTER TABLE ONLY public.function_assignments FORCE ROW LEVEL SECURITY;


--
-- Name: function_duties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.function_duties (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    name text NOT NULL,
    is_kitchen boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT function_duties_name_check CHECK (((length(name) >= 1) AND (length(name) <= 60))),
    CONSTRAINT function_duties_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.function_duties FORCE ROW LEVEL SECURITY;


--
-- Name: function_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.function_items (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    function_id uuid NOT NULL,
    "position" integer NOT NULL,
    name text NOT NULL,
    dish_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    course_id uuid,
    pax integer,
    CONSTRAINT function_items_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT function_items_pax_check CHECK (((pax >= 1) AND (pax <= 10000))),
    CONSTRAINT function_items_position_check CHECK ((("position" >= 0) AND ("position" <= 79)))
);

ALTER TABLE ONLY public.function_items FORCE ROW LEVEL SECURITY;


--
-- Name: function_updates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.function_updates (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    function_id uuid NOT NULL,
    kind text NOT NULL,
    body text NOT NULL,
    audience text DEFAULT 'planners'::text NOT NULL,
    author_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT function_updates_audience_check CHECK ((audience = ANY (ARRAY['planners'::text, 'kitchen'::text, 'team'::text]))),
    CONSTRAINT function_updates_body_check CHECK (((length(body) >= 1) AND (length(body) <= 500))),
    CONSTRAINT function_updates_kind_check CHECK ((kind = ANY (ARRAY['terms'::text, 'menu'::text, 'team'::text, 'note'::text])))
);

ALTER TABLE ONLY public.function_updates FORCE ROW LEVEL SECURITY;


--
-- Name: function_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.function_versions (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    function_id uuid NOT NULL,
    version_no integer NOT NULL,
    snapshot jsonb NOT NULL,
    issued_by uuid NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    signed_at timestamp with time zone,
    signed_by uuid,
    CONSTRAINT function_versions_check CHECK (((signed_at IS NULL) = (signed_by IS NULL))),
    CONSTRAINT function_versions_version_no_check CHECK (((version_no >= 1) AND (version_no <= 999)))
);

ALTER TABLE ONLY public.function_versions FORCE ROW LEVEL SECURITY;


--
-- Name: functions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.functions (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    number_year integer NOT NULL,
    number_seq integer NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    nature text NOT NULL,
    party_name text,
    bill_to text,
    booked_by text,
    party_mobile text,
    id_copy_collected boolean DEFAULT false NOT NULL,
    payment_mode text,
    price_paise integer,
    held_on date,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    booked_on date,
    lab_id uuid,
    venue text,
    lab_clash_accepted boolean DEFAULT false NOT NULL,
    seating text,
    pax_min integer,
    pax_max integer,
    service text,
    vips text,
    special_arrangements text,
    entrance_exit text,
    visitor_book text,
    flowers text,
    other_arrangements text,
    note text,
    in_charge_id uuid NOT NULL,
    created_by uuid NOT NULL,
    permitted jsonb,
    permitted_by uuid,
    permitted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    actual_pax integer,
    number_prefix text DEFAULT ''::text NOT NULL,
    CONSTRAINT functions_actual_pax_check CHECK (((actual_pax >= 0) AND (actual_pax <= 10000))),
    CONSTRAINT functions_bill_to_check CHECK ((length(bill_to) <= 500)),
    CONSTRAINT functions_booked_by_check CHECK ((length(booked_by) <= 120)),
    CONSTRAINT functions_check CHECK (((ends_at IS NULL) OR (starts_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT functions_check1 CHECK (((pax_min IS NULL) OR (pax_max IS NULL) OR (pax_min <= pax_max))),
    CONSTRAINT functions_entrance_exit_check CHECK ((length(entrance_exit) <= 500)),
    CONSTRAINT functions_flowers_check CHECK ((length(flowers) <= 500)),
    CONSTRAINT functions_nature_check CHECK (((length(nature) >= 1) AND (length(nature) <= 80))),
    CONSTRAINT functions_note_check CHECK ((length(note) <= 2000)),
    CONSTRAINT functions_number_prefix_check CHECK ((length(number_prefix) <= 40)),
    CONSTRAINT functions_number_seq_check CHECK ((number_seq > 0)),
    CONSTRAINT functions_number_year_check CHECK (((number_year >= 2000) AND (number_year <= 2999))),
    CONSTRAINT functions_other_arrangements_check CHECK ((length(other_arrangements) <= 1000)),
    CONSTRAINT functions_party_mobile_check CHECK ((party_mobile ~ '^\+?[0-9]{7,15}$'::text)),
    CONSTRAINT functions_party_name_check CHECK ((length(party_name) <= 120)),
    CONSTRAINT functions_pax_max_check CHECK (((pax_max >= 1) AND (pax_max <= 10000))),
    CONSTRAINT functions_pax_min_check CHECK (((pax_min >= 1) AND (pax_min <= 10000))),
    CONSTRAINT functions_payment_mode_check CHECK ((length(payment_mode) <= 80)),
    CONSTRAINT functions_price_paise_check CHECK (((price_paise >= 0) AND (price_paise <= 100000000))),
    CONSTRAINT functions_seating_check CHECK ((length(seating) <= 120)),
    CONSTRAINT functions_service_check CHECK ((length(service) <= 120)),
    CONSTRAINT functions_special_arrangements_check CHECK ((length(special_arrangements) <= 1000)),
    CONSTRAINT functions_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'awaiting'::text, 'permitted'::text, 'refused'::text, 'withdrawn'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT functions_venue_check CHECK ((length(venue) <= 120)),
    CONSTRAINT functions_vips_check CHECK ((length(vips) <= 500)),
    CONSTRAINT functions_visitor_book_check CHECK ((length(visitor_book) <= 500))
);

ALTER TABLE ONLY public.functions FORCE ROW LEVEL SECURITY;


--
-- Name: import_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.import_runs (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    kind text NOT NULL,
    file_sha256 bytea NOT NULL,
    status text NOT NULL,
    stats jsonb DEFAULT '{}'::jsonb NOT NULL,
    errors jsonb DEFAULT '[]'::jsonb NOT NULL,
    started_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT import_runs_file_sha256_check CHECK ((length(file_sha256) = 32)),
    CONSTRAINT import_runs_kind_check CHECK ((kind = 'catalogue'::text)),
    CONSTRAINT import_runs_status_check CHECK ((status = ANY (ARRAY['dry_run'::text, 'done'::text, 'failed'::text])))
);

ALTER TABLE ONLY public.import_runs FORCE ROW LEVEL SECURITY;


--
-- Name: ingredient_conversions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingredient_conversions (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    ingredient_id uuid NOT NULL,
    from_dimension text NOT NULL,
    factor numeric(14,6) NOT NULL,
    set_by uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    pending_before date,
    CONSTRAINT ingredient_conversions_factor_check CHECK (((factor > (0)::numeric) AND (factor <= (100000)::numeric))),
    CONSTRAINT ingredient_conversions_from_dimension_check CHECK ((from_dimension = ANY (ARRAY['mass'::text, 'volume'::text, 'count'::text, 'bunch'::text, 'sprig'::text, 'pinch'::text])))
);

ALTER TABLE ONLY public.ingredient_conversions FORCE ROW LEVEL SECURITY;


--
-- Name: ingredient_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingredient_rates (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    ingredient_id uuid NOT NULL,
    price_paise integer NOT NULL,
    pack_quantity numeric(12,3) NOT NULL,
    pack_unit_id uuid NOT NULL,
    set_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ingredient_rates_pack_quantity_check CHECK (((pack_quantity > (0)::numeric) AND (pack_quantity <= (999999)::numeric))),
    CONSTRAINT ingredient_rates_price_paise_check CHECK (((price_paise >= 0) AND (price_paise <= 100000000)))
);

ALTER TABLE ONLY public.ingredient_rates FORCE ROW LEVEL SECURITY;


--
-- Name: ingredient_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingredient_requests (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    requested_by uuid NOT NULL,
    name text NOT NULL,
    normalized_name text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    resolved_by uuid,
    resolved_ingredient_id uuid,
    resolved_at timestamp with time zone,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ingredient_requests_check CHECK (((status = 'open'::text) = (resolved_at IS NULL))),
    CONSTRAINT ingredient_requests_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT ingredient_requests_normalized_name_check CHECK (((length(normalized_name) >= 1) AND (length(normalized_name) <= 120))),
    CONSTRAINT ingredient_requests_note_check CHECK ((length(note) <= 500)),
    CONSTRAINT ingredient_requests_status_check CHECK ((status = ANY (ARRAY['open'::text, 'approved'::text, 'rejected'::text, 'merged'::text])))
);

ALTER TABLE ONLY public.ingredient_requests FORCE ROW LEVEL SECURITY;


--
-- Name: ingredients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ingredients (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    name text NOT NULL,
    normalized_name text NOT NULL,
    aliases text[] DEFAULT '{}'::text[] NOT NULL,
    default_unit_id uuid NOT NULL,
    category text,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text DEFAULT 'ingredient'::text NOT NULL,
    CONSTRAINT ingredients_aliases_check CHECK ((cardinality(aliases) <= 20)),
    CONSTRAINT ingredients_category_check CHECK (((length(category) >= 1) AND (length(category) <= 60))),
    CONSTRAINT ingredients_kind_check CHECK ((kind = ANY (ARRAY['ingredient'::text, 'material'::text]))),
    CONSTRAINT ingredients_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT ingredients_normalized_name_check CHECK (((length(normalized_name) >= 1) AND (length(normalized_name) <= 120))),
    CONSTRAINT ingredients_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.ingredients FORCE ROW LEVEL SECURITY;


--
-- Name: invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invites (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    token_hash bytea NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT invites_token_hash_check CHECK ((length(token_hash) = 32))
);

ALTER TABLE ONLY public.invites FORCE ROW LEVEL SECURITY;


--
-- Name: kept_team_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kept_team_usage (
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    session_id uuid NOT NULL,
    dish_id uuid NOT NULL,
    team_no smallint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.kept_team_usage FORCE ROW LEVEL SECURITY;


--
-- Name: lab_screens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lab_screens (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    lab_id uuid NOT NULL,
    name text NOT NULL,
    pair_code_hash bytea,
    pair_expires_at timestamp with time zone,
    token_hash bytea,
    prev_token_hash bytea,
    rotated_at timestamp with time zone,
    next_token_hash bytea,
    next_offered_at timestamp with time zone,
    token_used_at timestamp with time zone,
    spent_token_hashes bytea[] DEFAULT '{}'::bytea[] NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    paired_at timestamp with time zone,
    last_seen_at timestamp with time zone,
    revoked_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    pair_failures integer DEFAULT 0 NOT NULL,
    CONSTRAINT lab_screens_check CHECK (((revoked_at IS NULL) OR ((token_hash IS NULL) AND (prev_token_hash IS NULL) AND (next_token_hash IS NULL)))),
    CONSTRAINT lab_screens_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80)))
);

ALTER TABLE ONLY public.lab_screens FORCE ROW LEVEL SECURITY;


--
-- Name: labs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.labs (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    poster_code text,
    store_id uuid,
    CONSTRAINT labs_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80))),
    CONSTRAINT labs_poster_code_check CHECK ((poster_code ~ '^[A-Za-z0-9_-]{22}$'::text)),
    CONSTRAINT labs_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.labs FORCE ROW LEVEL SECURITY;


--
-- Name: media; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    kind text NOT NULL,
    owner_user_id uuid,
    entity_type text,
    entity_id uuid,
    object_key text NOT NULL,
    content_type text NOT NULL,
    byte_size bigint NOT NULL,
    sha256 bytea,
    variants jsonb DEFAULT '{}'::jsonb NOT NULL,
    credit_text text,
    "position" integer,
    captured_at timestamp with time zone,
    status text DEFAULT 'pending'::text NOT NULL,
    delete_after timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    synced_late boolean DEFAULT false NOT NULL,
    CONSTRAINT media_byte_size_check CHECK ((byte_size > 0)),
    CONSTRAINT media_check CHECK (((entity_type IS NULL) = (entity_id IS NULL))),
    CONSTRAINT media_credit_text_check CHECK ((length(credit_text) <= 200)),
    CONSTRAINT media_kind_check CHECK ((kind = ANY (ARRAY['dish_photo'::text, 'selfie'::text, 'consent_scan'::text, 'pdf_export'::text, 'share_image'::text, 'tenant_logo'::text, 'tenant_icon'::text, 'data_export'::text, 'profile_photo'::text]))),
    CONSTRAINT media_sha256_check CHECK ((length(sha256) = 32)),
    CONSTRAINT media_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'ready'::text, 'rejected'::text, 'taken_down'::text, 'deleted'::text])))
);

ALTER TABLE ONLY public.media FORCE ROW LEVEL SECURITY;


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    link text,
    source_announcement_id uuid,
    pushed_at timestamp with time zone,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notifications_announcement_check CHECK (((type = 'announcement'::text) = (source_announcement_id IS NOT NULL))),
    CONSTRAINT notifications_body_check CHECK ((length(body) <= 2000)),
    CONSTRAINT notifications_link_check CHECK ((link ~ '^/[A-Za-z0-9/_-]{0,200}$'::text)),
    CONSTRAINT notifications_title_check CHECK (((length(title) >= 1) AND (length(title) <= 200))),
    CONSTRAINT notifications_type_check CHECK ((type = ANY (ARRAY['record_reviewed'::text, 'record_returned'::text, 'export_ready'::text, 'export_failed'::text, 'announcement'::text, 'rights_raised'::text, 'rights_updated'::text, 'rights_due'::text, 'retention_warning'::text, 'device_change_requested'::text, 'device_change_decided'::text, 'function_awaiting'::text, 'function_decided'::text, 'function_assigned'::text, 'function_changed'::text, 'photo_taken_down'::text])))
);

ALTER TABLE ONLY public.notifications FORCE ROW LEVEL SECURITY;


--
-- Name: pdf_export_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pdf_export_items (
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    export_id uuid NOT NULL,
    record_id uuid NOT NULL,
    "position" smallint NOT NULL,
    CONSTRAINT pdf_export_items_position_check CHECK ((("position" >= 0) AND ("position" <= 99)))
);

ALTER TABLE ONLY public.pdf_export_items FORCE ROW LEVEL SECURITY;


--
-- Name: pdf_exports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pdf_exports (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    template_key text NOT NULL,
    options jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    media_id uuid,
    sha256 bytea,
    page_count integer,
    byte_size bigint,
    error text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pdf_exports_byte_size_check CHECK ((byte_size > 0)),
    CONSTRAINT pdf_exports_check CHECK (((status = 'ready'::text) = ((media_id IS NOT NULL) AND (expires_at IS NOT NULL)))),
    CONSTRAINT pdf_exports_error_check CHECK ((length(error) <= 300)),
    CONSTRAINT pdf_exports_page_count_check CHECK ((page_count > 0)),
    CONSTRAINT pdf_exports_sha256_check CHECK ((length(sha256) = 32)),
    CONSTRAINT pdf_exports_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'rendering'::text, 'ready'::text, 'failed'::text, 'expired'::text]))),
    CONSTRAINT pdf_exports_template_key_check CHECK ((template_key = ANY (ARRAY['mise'::text, 'pass'::text, 'glasshouse'::text])))
);

ALTER TABLE ONLY public.pdf_exports FORCE ROW LEVEL SECURITY;


--
-- Name: permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permissions (
    key text NOT NULL,
    module text NOT NULL,
    description text NOT NULL,
    CONSTRAINT permissions_key_check CHECK ((key ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$'::text))
);


--
-- Name: programmes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.programmes (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    name text NOT NULL,
    code text NOT NULL,
    duration_semesters smallint NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT programmes_code_check CHECK ((code ~ '^[A-Za-z0-9-]{1,20}$'::text)),
    CONSTRAINT programmes_duration_semesters_check CHECK (((duration_semesters >= 1) AND (duration_semesters <= 12))),
    CONSTRAINT programmes_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT programmes_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.programmes FORCE ROW LEVEL SECURITY;


--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_pushed_at timestamp with time zone,
    CONSTRAINT push_subscriptions_auth_check CHECK ((auth ~ '^[A-Za-z0-9_-]{22}$'::text)),
    CONSTRAINT push_subscriptions_endpoint_check CHECK (((endpoint ~ '^https://'::text) AND (length(endpoint) <= 1000))),
    CONSTRAINT push_subscriptions_p256dh_check CHECK ((p256dh ~ '^[A-Za-z0-9_-]{87}$'::text))
);

ALTER TABLE ONLY public.push_subscriptions FORCE ROW LEVEL SECURITY;


--
-- Name: record_ingredient_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.record_ingredient_lines (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    record_id uuid NOT NULL,
    ingredient_id uuid,
    ingredient_name text NOT NULL,
    request_id uuid,
    quantity numeric(12,3),
    unit_id uuid,
    base_quantity numeric(12,3),
    mise_en_place text,
    "position" integer NOT NULL,
    is_manual boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    removed_at timestamp with time zone,
    base_unit_id uuid,
    rate_price_paise integer,
    rate_quantity numeric(12,3),
    rate_unit_id uuid,
    rate_source text,
    is_unpriced boolean DEFAULT false NOT NULL,
    amount_paise integer,
    CONSTRAINT record_ingredient_lines_amount_paise_check CHECK (((amount_paise >= 0) AND (amount_paise <= 1000000000))),
    CONSTRAINT record_ingredient_lines_base_quantity_check CHECK ((base_quantity > (0)::numeric)),
    CONSTRAINT record_ingredient_lines_base_unit_check CHECK (((base_unit_id IS NULL) OR (base_quantity IS NOT NULL))),
    CONSTRAINT record_ingredient_lines_check CHECK (((quantity IS NULL) OR (unit_id IS NOT NULL))),
    CONSTRAINT record_ingredient_lines_ingredient_name_check CHECK (((length(ingredient_name) >= 1) AND (length(ingredient_name) <= 120))),
    CONSTRAINT record_ingredient_lines_mise_en_place_check CHECK ((length(mise_en_place) <= 200)),
    CONSTRAINT record_ingredient_lines_position_check CHECK (("position" >= 0)),
    CONSTRAINT record_ingredient_lines_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT record_ingredient_lines_rate_price_paise_check CHECK (((rate_price_paise >= 0) AND (rate_price_paise <= 100000000))),
    CONSTRAINT record_ingredient_lines_rate_quantity_check CHECK (((rate_quantity > (0)::numeric) AND (rate_quantity <= (999999)::numeric))),
    CONSTRAINT record_ingredient_lines_rate_source_check CHECK ((rate_source = ANY (ARRAY['college'::text, 'blinkit'::text, 'market'::text, 'shop'::text, 'other'::text]))),
    CONSTRAINT record_ingredient_lines_rate_whole CHECK ((((rate_price_paise IS NULL) = (rate_quantity IS NULL)) AND ((rate_price_paise IS NULL) = (rate_unit_id IS NULL)) AND ((rate_price_paise IS NULL) = (rate_source IS NULL))))
);

ALTER TABLE ONLY public.record_ingredient_lines FORCE ROW LEVEL SECURITY;


--
-- Name: record_revisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.record_revisions (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    record_id uuid NOT NULL,
    section text NOT NULL,
    content text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT record_revisions_content_check CHECK ((length(content) <= 20000)),
    CONSTRAINT record_revisions_reason_check CHECK ((reason = ANY (ARRAY['conflict'::text, 'returned'::text, 'restored'::text]))),
    CONSTRAINT record_revisions_section_check CHECK ((section = ANY (ARRAY['method'::text, 'notes'::text])))
);

ALTER TABLE ONLY public.record_revisions FORCE ROW LEVEL SECURITY;


--
-- Name: rights_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rights_requests (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    raised_by uuid NOT NULL,
    type text NOT NULL,
    details text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    warned_days smallint DEFAULT 0 NOT NULL,
    handled_by uuid,
    resolution text,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    bundle_status text,
    bundle_media_id uuid,
    bundle_expires_at timestamp with time zone,
    CONSTRAINT rights_requests_bundle_status_check CHECK ((bundle_status = ANY (ARRAY['pending'::text, 'ready'::text, 'failed'::text, 'expired'::text]))),
    CONSTRAINT rights_requests_check CHECK (((status = ANY (ARRAY['resolved'::text, 'rejected'::text])) = ((resolved_at IS NOT NULL) AND (resolution IS NOT NULL)))),
    CONSTRAINT rights_requests_check1 CHECK (((bundle_status = 'ready'::text) = ((bundle_media_id IS NOT NULL) AND (bundle_expires_at IS NOT NULL)))),
    CONSTRAINT rights_requests_check2 CHECK (((bundle_status IS NULL) OR (type = 'access'::text))),
    CONSTRAINT rights_requests_details_check CHECK (((length(details) >= 10) AND (length(details) <= 2000))),
    CONSTRAINT rights_requests_resolution_check CHECK (((length(resolution) >= 3) AND (length(resolution) <= 2000))),
    CONSTRAINT rights_requests_status_check CHECK ((status = ANY (ARRAY['open'::text, 'in_progress'::text, 'resolved'::text, 'rejected'::text]))),
    CONSTRAINT rights_requests_type_check CHECK ((type = ANY (ARRAY['access'::text, 'correction'::text, 'erasure'::text, 'grievance'::text]))),
    CONSTRAINT rights_requests_warned_days_check CHECK ((warned_days = ANY (ARRAY[0, 60, 80])))
);

ALTER TABLE ONLY public.rights_requests FORCE ROW LEVEL SECURITY;


--
-- Name: role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.role_permissions (
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    role_id uuid NOT NULL,
    permission_key text NOT NULL
);

ALTER TABLE ONLY public.role_permissions FORCE ROW LEVEL SECURITY;


--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roles (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    key text NOT NULL,
    name text NOT NULL,
    is_system boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT roles_key_check CHECK ((key ~ '^[a-z][a-z_]{1,39}$'::text)),
    CONSTRAINT roles_name_check CHECK (((length(name) >= 1) AND (length(name) <= 60)))
);

ALTER TABLE ONLY public.roles FORCE ROW LEVEL SECURITY;


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);


--
-- Name: session_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_items (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    session_id uuid NOT NULL,
    dish_id uuid NOT NULL,
    "position" smallint NOT NULL,
    course_id uuid,
    pax smallint,
    team_size smallint,
    note text,
    CONSTRAINT session_items_note_check CHECK ((length(note) <= 2000)),
    CONSTRAINT session_items_pax_check CHECK (((pax >= 1) AND (pax <= 500))),
    CONSTRAINT session_items_position_check CHECK ((("position" >= 0) AND ("position" <= 39))),
    CONSTRAINT session_items_team_size_check CHECK (((team_size >= 1) AND (team_size <= 40)))
);

ALTER TABLE ONLY public.session_items FORCE ROW LEVEL SECURITY;


--
-- Name: share_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.share_events (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    record_id uuid NOT NULL,
    platform text NOT NULL,
    template_key text NOT NULL,
    method text NOT NULL,
    with_name boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT share_events_method_check CHECK ((method = ANY (ARRAY['native'::text, 'download'::text]))),
    CONSTRAINT share_events_platform_check CHECK ((platform ~ '^[a-z_]{1,40}$'::text)),
    CONSTRAINT share_events_template_key_check CHECK ((template_key = ANY (ARRAY['mise'::text, 'pass'::text, 'glasshouse'::text])))
);

ALTER TABLE ONLY public.share_events FORCE ROW LEVEL SECURITY;


--
-- Name: showcase_picks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.showcase_picks (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    record_id uuid NOT NULL,
    dish_id uuid NOT NULL,
    source_batch_id uuid NOT NULL,
    picked_by uuid NOT NULL,
    caption text,
    "position" smallint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT showcase_picks_caption_check CHECK (((length(caption) >= 1) AND (length(caption) <= 200))),
    CONSTRAINT showcase_picks_position_check CHECK ((("position" >= 1) AND ("position" <= 50)))
);

ALTER TABLE ONLY public.showcase_picks FORCE ROW LEVEL SECURITY;


--
-- Name: status_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.status_events (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    from_status text,
    to_status text NOT NULL,
    actor_id uuid,
    reason text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT status_events_reason_check CHECK ((length(reason) <= 500))
);

ALTER TABLE ONLY public.status_events FORCE ROW LEVEL SECURITY;


--
-- Name: stock_bills; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_bills (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    store_id uuid NOT NULL,
    received_on date NOT NULL,
    supplier text,
    bill_no text,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    client_id uuid,
    CONSTRAINT stock_bills_bill_no_check CHECK (((length(bill_no) >= 1) AND (length(bill_no) <= 60))),
    CONSTRAINT stock_bills_supplier_check CHECK (((length(supplier) >= 1) AND (length(supplier) <= 120)))
);

ALTER TABLE ONLY public.stock_bills FORCE ROW LEVEL SECURITY;


--
-- Name: stock_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_entries (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    store_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,
    kind text NOT NULL,
    quantity numeric(14,3) NOT NULL,
    value_paise bigint NOT NULL,
    entered_quantity numeric(12,3),
    entered_unit_id uuid,
    price_paise bigint,
    bill_id uuid,
    corrects_id uuid,
    reason text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    session_id uuid,
    dish_id uuid,
    team_no smallint,
    function_id uuid,
    client_id uuid,
    CONSTRAINT stock_entries_by_check CHECK (((created_by IS NULL) = (session_id IS NOT NULL))),
    CONSTRAINT stock_entries_check CHECK (((kind <> 'received'::text) OR ((quantity > (0)::numeric) AND (price_paise IS NOT NULL) AND (bill_id IS NOT NULL)))),
    CONSTRAINT stock_entries_check1 CHECK (((kind <> 'wastage'::text) OR ((quantity < (0)::numeric) AND (reason IS NOT NULL)))),
    CONSTRAINT stock_entries_check2 CHECK (((kind <> 'correction'::text) OR ((corrects_id IS NOT NULL) AND (reason IS NOT NULL)))),
    CONSTRAINT stock_entries_check3 CHECK (((kind = 'correction'::text) = (corrects_id IS NOT NULL))),
    CONSTRAINT stock_entries_function_check CHECK (((kind = ANY (ARRAY['issued'::text, 'returned'::text])) = (function_id IS NOT NULL))),
    CONSTRAINT stock_entries_issue_check CHECK ((((kind <> 'issued'::text) OR (quantity < (0)::numeric)) AND ((kind <> 'returned'::text) OR (quantity > (0)::numeric)))),
    CONSTRAINT stock_entries_kind_check CHECK ((kind = ANY (ARRAY['received'::text, 'wastage'::text, 'count'::text, 'correction'::text, 'used'::text, 'issued'::text, 'returned'::text]))),
    CONSTRAINT stock_entries_practical_check CHECK ((((session_id IS NULL) = (dish_id IS NULL)) AND ((session_id IS NULL) = (team_no IS NULL)))),
    CONSTRAINT stock_entries_price_paise_check CHECK (((price_paise >= 0) AND (price_paise <= 1000000000))),
    CONSTRAINT stock_entries_reason_check CHECK (((length(reason) >= 1) AND (length(reason) <= 300))),
    CONSTRAINT stock_entries_used_check CHECK ((((kind = 'used'::text) AND (session_id IS NOT NULL)) OR ((kind = 'count'::text) AND ((session_id IS NULL) OR (reason IS NOT NULL))) OR ((kind <> ALL (ARRAY['used'::text, 'count'::text])) AND (session_id IS NULL))))
);

ALTER TABLE ONLY public.stock_entries FORCE ROW LEVEL SECURITY;


--
-- Name: store_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.store_items (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    store_id uuid NOT NULL,
    ingredient_id uuid NOT NULL,
    min_quantity numeric(14,3) NOT NULL,
    set_by uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT store_items_min_quantity_check CHECK ((min_quantity > (0)::numeric))
);

ALTER TABLE ONLY public.store_items FORCE ROW LEVEL SECURITY;


--
-- Name: store_managers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.store_managers (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    store_id uuid NOT NULL,
    user_id uuid NOT NULL,
    added_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY public.store_managers FORCE ROW LEVEL SECURITY;


--
-- Name: stores; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stores (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    name text NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT stores_check CHECK (((NOT is_default) OR (status = 'active'::text))),
    CONSTRAINT stores_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80))),
    CONSTRAINT stores_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.stores FORCE ROW LEVEL SECURITY;


--
-- Name: subjects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subjects (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    programme_id uuid NOT NULL,
    semester_no smallint NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT subjects_code_check CHECK ((code ~ '^[A-Za-z0-9-]{1,20}$'::text)),
    CONSTRAINT subjects_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120))),
    CONSTRAINT subjects_semester_no_check CHECK (((semester_no >= 1) AND (semester_no <= 12))),
    CONSTRAINT subjects_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);

ALTER TABLE ONLY public.subjects FORCE ROW LEVEL SECURITY;


--
-- Name: syllabus_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.syllabus_items (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    subject_id uuid NOT NULL,
    dish_id uuid NOT NULL,
    "position" smallint NOT NULL,
    CONSTRAINT syllabus_items_position_check CHECK ((("position" >= 0) AND ("position" <= 499)))
);

ALTER TABLE ONLY public.syllabus_items FORCE ROW LEVEL SECURITY;


--
-- Name: tenant_branding; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenant_branding (
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    app_name text NOT NULL,
    accent_color text,
    logo_media_id uuid,
    header_media_id uuid,
    pdf_header_text text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_branding_accent_color_check CHECK ((accent_color ~ '^#[0-9a-f]{6}$'::text)),
    CONSTRAINT tenant_branding_app_name_check CHECK (((length(app_name) >= 1) AND (length(app_name) <= 40))),
    CONSTRAINT tenant_branding_pdf_header_text_check CHECK ((length(pdf_header_text) <= 500))
);

ALTER TABLE ONLY public.tenant_branding FORCE ROW LEVEL SECURITY;


--
-- Name: tenant_domains; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenant_domains (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    host text NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_domains_host_check CHECK ((host ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'::text))
);

ALTER TABLE ONLY public.tenant_domains FORCE ROW LEVEL SECURITY;


--
-- Name: tenant_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenant_settings (
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenant_settings_key_check CHECK ((key ~ '^[a-z][a-z0-9_.]{0,99}$'::text))
);

ALTER TABLE ONLY public.tenant_settings FORCE ROW LEVEL SECURITY;


--
-- Name: tenants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenants (
    id uuid DEFAULT uuidv7() NOT NULL,
    kind text DEFAULT 'college'::text NOT NULL,
    name text NOT NULL,
    short_name text NOT NULL,
    slug text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    timezone text DEFAULT 'Asia/Kolkata'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tenants_kind_check CHECK ((kind = ANY (ARRAY['college'::text, 'platform'::text]))),
    CONSTRAINT tenants_name_check CHECK (((length(name) >= 1) AND (length(name) <= 200))),
    CONSTRAINT tenants_short_name_check CHECK (((length(short_name) >= 1) AND (length(short_name) <= 60))),
    CONSTRAINT tenants_slug_check CHECK ((slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'::text)),
    CONSTRAINT tenants_status_check CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text])))
);

ALTER TABLE ONLY public.tenants FORCE ROW LEVEL SECURITY;


--
-- Name: terms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.terms (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    batch_id uuid NOT NULL,
    semester_no smallint NOT NULL,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    CONSTRAINT terms_check CHECK ((ends_on > starts_on)),
    CONSTRAINT terms_semester_no_check CHECK (((semester_no >= 1) AND (semester_no <= 12)))
);

ALTER TABLE ONLY public.terms FORCE ROW LEVEL SECURITY;


--
-- Name: units; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.units (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    dimension text NOT NULL,
    to_base_factor numeric(14,6) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT units_code_check CHECK ((code ~ '^[a-z][a-z0-9_]{0,15}$'::text)),
    CONSTRAINT units_dimension_check CHECK ((dimension = ANY (ARRAY['mass'::text, 'volume'::text, 'count'::text, 'bunch'::text, 'sprig'::text, 'pinch'::text]))),
    CONSTRAINT units_name_check CHECK (((length(name) >= 1) AND (length(name) <= 40))),
    CONSTRAINT units_to_base_factor_check CHECK ((to_base_factor > (0)::numeric))
);

ALTER TABLE ONLY public.units FORCE ROW LEVEL SECURITY;


--
-- Name: user_devices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_devices (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    public_key jsonb NOT NULL,
    key_thumbprint text NOT NULL,
    bound_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    CONSTRAINT user_devices_key_thumbprint_check CHECK ((key_thumbprint ~ '^[A-Za-z0-9_-]{43}$'::text))
);

ALTER TABLE ONLY public.user_devices FORCE ROW LEVEL SECURITY;


--
-- Name: user_permission_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_permission_grants (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    permission_key text NOT NULL,
    effect text NOT NULL,
    granted_by uuid NOT NULL,
    valid_until timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_permission_grants_effect_check CHECK ((effect = ANY (ARRAY['allow'::text, 'deny'::text])))
);

ALTER TABLE ONLY public.user_permission_grants FORCE ROW LEVEL SECURITY;


--
-- Name: user_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_profiles (
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    gender text,
    phone text,
    guardian_name text,
    guardian_relation text,
    guardian_phone text,
    blood_group text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    avatar text,
    CONSTRAINT user_profiles_avatar_check CHECK ((avatar = ANY (ARRAY['curry'::text, 'dumpling'::text, 'noodles'::text, 'salad'::text, 'cake'::text, 'cupcake'::text, 'croissant'::text, 'pizza'::text, 'chilli'::text, 'lemon'::text, 'avocado'::text, 'doughnut'::text, 'cheese'::text, 'carrot'::text, 'cookie'::text, 'watermelon'::text]))),
    CONSTRAINT user_profiles_blood_group_check CHECK ((blood_group = ANY (ARRAY['A+'::text, 'A-'::text, 'B+'::text, 'B-'::text, 'AB+'::text, 'AB-'::text, 'O+'::text, 'O-'::text, 'unknown'::text]))),
    CONSTRAINT user_profiles_gender_check CHECK ((gender = ANY (ARRAY['female'::text, 'male'::text, 'other'::text, 'prefer_not_to_say'::text]))),
    CONSTRAINT user_profiles_guardian_name_check CHECK (((char_length(guardian_name) >= 1) AND (char_length(guardian_name) <= 200))),
    CONSTRAINT user_profiles_guardian_phone_check CHECK ((guardian_phone ~ '^\+?[0-9]{7,15}$'::text)),
    CONSTRAINT user_profiles_guardian_relation_check CHECK ((guardian_relation = ANY (ARRAY['mother'::text, 'father'::text, 'guardian'::text, 'other'::text]))),
    CONSTRAINT user_profiles_phone_check CHECK ((phone ~ '^\+?[0-9]{7,15}$'::text))
);

ALTER TABLE ONLY public.user_profiles FORCE ROW LEVEL SECURITY;


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    user_id uuid NOT NULL,
    role_id uuid NOT NULL,
    scope_type text,
    scope_id uuid,
    valid_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_roles_check CHECK (((scope_type IS NULL) = (scope_id IS NULL))),
    CONSTRAINT user_roles_scope_type_check CHECK ((scope_type = 'batch'::text))
);

ALTER TABLE ONLY public.user_roles FORCE ROW LEVEL SECURITY;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    email text NOT NULL,
    name text NOT NULL,
    urn text,
    date_of_birth date,
    minor_until date GENERATED ALWAYS AS (((date_of_birth + '18 years'::interval))::date) STORED,
    status text DEFAULT 'active'::text NOT NULL,
    must_change_password boolean DEFAULT true NOT NULL,
    deletion_scheduled_for timestamp with time zone,
    last_processed_at timestamp with time zone,
    email_verified boolean DEFAULT false NOT NULL,
    image text,
    two_factor_enabled boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    retention_stage smallint DEFAULT 0 NOT NULL,
    retention_warned_at timestamp with time zone,
    age_confirmed_at timestamp with time zone,
    CONSTRAINT users_check CHECK (((retention_stage = 0) = (retention_warned_at IS NULL))),
    CONSTRAINT users_email_check CHECK (((email = lower(email)) AND ((length(email) >= 3) AND (length(email) <= 254)))),
    CONSTRAINT users_name_check CHECK (((length(name) >= 1) AND (length(name) <= 200))),
    CONSTRAINT users_retention_stage_check CHECK ((retention_stage = ANY (ARRAY[0, 1, 2]))),
    CONSTRAINT users_status_check CHECK ((status = ANY (ARRAY['invited'::text, 'active'::text, 'blocked'::text, 'deletion_pending'::text, 'erased'::text]))),
    CONSTRAINT users_urn_check CHECK (((length(urn) >= 1) AND (length(urn) <= 40)))
);

ALTER TABLE ONLY public.users FORCE ROW LEVEL SECURITY;


--
-- Name: work_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.work_records (
    id uuid DEFAULT uuidv7() NOT NULL,
    tenant_id uuid DEFAULT public.current_tenant_id() NOT NULL,
    kind text DEFAULT 'food_production'::text NOT NULL,
    session_id uuid NOT NULL,
    student_id uuid NOT NULL,
    dish_id uuid NOT NULL,
    sheet_no integer NOT NULL,
    record_on date NOT NULL,
    semester_no smallint,
    base_pax smallint NOT NULL,
    pax smallint NOT NULL,
    cooking_time_min smallint,
    temperature_c smallint,
    dish_name text NOT NULL,
    method text DEFAULT ''::text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    yield_portions smallint,
    portion_size numeric(10,2),
    portion_unit_id uuid,
    status text DEFAULT 'draft'::text NOT NULL,
    submitted_at timestamp with time zone,
    signoff_name text,
    is_late boolean DEFAULT false NOT NULL,
    header_version integer DEFAULT 1 NOT NULL,
    lines_version integer DEFAULT 1 NOT NULL,
    method_version integer DEFAULT 1 NOT NULL,
    notes_version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    return_note text,
    returned_at timestamp with time zone,
    costing_version smallint DEFAULT 1 NOT NULL,
    reference_method text DEFAULT ''::text NOT NULL,
    team_no smallint DEFAULT 1 NOT NULL,
    menu_names text[],
    CONSTRAINT work_records_base_pax_check CHECK (((base_pax >= 1) AND (base_pax <= 500))),
    CONSTRAINT work_records_check CHECK (((portion_size IS NULL) = (portion_unit_id IS NULL))),
    CONSTRAINT work_records_cooking_time_min_check CHECK (((cooking_time_min >= 0) AND (cooking_time_min <= 1440))),
    CONSTRAINT work_records_dish_name_check CHECK (((length(dish_name) >= 1) AND (length(dish_name) <= 120))),
    CONSTRAINT work_records_kind_check CHECK ((kind = ANY (ARRAY['food_production'::text, 'activity'::text]))),
    CONSTRAINT work_records_method_check CHECK ((length(method) <= 20000)),
    CONSTRAINT work_records_notes_check CHECK ((length(notes) <= 4000)),
    CONSTRAINT work_records_pax_check CHECK (((pax >= 1) AND (pax <= 500))),
    CONSTRAINT work_records_portion_size_check CHECK ((portion_size > (0)::numeric)),
    CONSTRAINT work_records_reference_method_check CHECK ((length(reference_method) <= 20000)),
    CONSTRAINT work_records_return_note_check CHECK (((length(return_note) >= 1) AND (length(return_note) <= 2000))),
    CONSTRAINT work_records_semester_no_check CHECK (((semester_no >= 1) AND (semester_no <= 12))),
    CONSTRAINT work_records_sheet_no_check CHECK ((sheet_no > 0)),
    CONSTRAINT work_records_signoff_name_check CHECK (((length(signoff_name) >= 1) AND (length(signoff_name) <= 120))),
    CONSTRAINT work_records_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'reviewed'::text]))),
    CONSTRAINT work_records_team_no_check CHECK (((team_no >= 1) AND (team_no <= 40))),
    CONSTRAINT work_records_temperature_c_check CHECK (((temperature_c >= '-40'::integer) AND (temperature_c <= 400))),
    CONSTRAINT work_records_yield_portions_check CHECK (((yield_portions >= 0) AND (yield_portions <= 5000)))
);

ALTER TABLE ONLY public.work_records FORCE ROW LEVEL SECURITY;


--
-- Name: job_common; Type: TABLE ATTACH; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.job ATTACH PARTITION pgboss.job_common DEFAULT;


--
-- Name: bam bam_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.bam
    ADD CONSTRAINT bam_pkey PRIMARY KEY (id);


--
-- Name: instance instance_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.instance
    ADD CONSTRAINT instance_pkey PRIMARY KEY (id);


--
-- Name: job job_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.job
    ADD CONSTRAINT job_pkey PRIMARY KEY (name, id);


--
-- Name: job_common job_common_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.job_common
    ADD CONSTRAINT job_common_pkey PRIMARY KEY (name, id);


--
-- Name: job_dependency job_dependency_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.job_dependency
    ADD CONSTRAINT job_dependency_pkey PRIMARY KEY (child_name, child_id, parent_name, parent_id);


--
-- Name: queue queue_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.queue
    ADD CONSTRAINT queue_pkey PRIMARY KEY (name);


--
-- Name: queue_stats queue_stats_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.queue_stats
    ADD CONSTRAINT queue_stats_pkey PRIMARY KEY (id, captured_on);


--
-- Name: schedule schedule_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.schedule
    ADD CONSTRAINT schedule_pkey PRIMARY KEY (name, key);


--
-- Name: subscription subscription_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.subscription
    ADD CONSTRAINT subscription_pkey PRIMARY KEY (event, name);


--
-- Name: version version_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.version
    ADD CONSTRAINT version_pkey PRIMARY KEY (version);


--
-- Name: warning warning_pkey; Type: CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.warning
    ADD CONSTRAINT warning_pkey PRIMARY KEY (id);


--
-- Name: activity_sessions activity_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_pkey PRIMARY KEY (id);


--
-- Name: activity_sessions activity_sessions_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: ai_cache ai_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_cache
    ADD CONSTRAINT ai_cache_pkey PRIMARY KEY (id);


--
-- Name: ai_cache ai_cache_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_cache
    ADD CONSTRAINT ai_cache_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: ai_cache ai_cache_tenant_id_input_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_cache
    ADD CONSTRAINT ai_cache_tenant_id_input_hash_key UNIQUE (tenant_id, input_hash);


--
-- Name: ai_usage ai_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage
    ADD CONSTRAINT ai_usage_pkey PRIMARY KEY (id);


--
-- Name: ai_usage ai_usage_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage
    ADD CONSTRAINT ai_usage_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: announcements announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_pkey PRIMARY KEY (id);


--
-- Name: announcements announcements_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: assessment_components assessment_components_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessment_components
    ADD CONSTRAINT assessment_components_pkey PRIMARY KEY (id);


--
-- Name: assessment_components assessment_components_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessment_components
    ADD CONSTRAINT assessment_components_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: assessments assessments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT assessments_pkey PRIMARY KEY (id);


--
-- Name: assessments assessments_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT assessments_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: assessments assessments_tenant_id_record_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT assessments_tenant_id_record_id_key UNIQUE (tenant_id, record_id);


--
-- Name: attendance_entries attendance_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_pkey PRIMARY KEY (id);


--
-- Name: attendance_entries attendance_entries_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: attendance_entries attendance_entries_tenant_id_session_id_student_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_session_id_student_id_key UNIQUE (tenant_id, session_id, student_id);


--
-- Name: attendance_windows attendance_windows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_windows
    ADD CONSTRAINT attendance_windows_pkey PRIMARY KEY (id);


--
-- Name: attendance_windows attendance_windows_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_windows
    ADD CONSTRAINT attendance_windows_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: audit_log audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);


--
-- Name: audit_log audit_log_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: audit_log audit_log_tenant_id_seq_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_tenant_id_seq_key UNIQUE (tenant_id, seq);


--
-- Name: auth_accounts auth_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_accounts
    ADD CONSTRAINT auth_accounts_pkey PRIMARY KEY (id);


--
-- Name: auth_accounts auth_accounts_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_accounts
    ADD CONSTRAINT auth_accounts_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: auth_code_uses auth_code_uses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_code_uses
    ADD CONSTRAINT auth_code_uses_pkey PRIMARY KEY (tenant_id, user_id, code_hash);


--
-- Name: auth_passkeys auth_passkeys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_passkeys
    ADD CONSTRAINT auth_passkeys_pkey PRIMARY KEY (id);


--
-- Name: auth_passkeys auth_passkeys_tenant_id_credential_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_passkeys
    ADD CONSTRAINT auth_passkeys_tenant_id_credential_id_key UNIQUE (tenant_id, credential_id);


--
-- Name: auth_passkeys auth_passkeys_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_passkeys
    ADD CONSTRAINT auth_passkeys_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: auth_sessions auth_sessions_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_token_key UNIQUE (token);


--
-- Name: auth_sign_in_attempts auth_sign_in_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sign_in_attempts
    ADD CONSTRAINT auth_sign_in_attempts_pkey PRIMARY KEY (tenant_id, email_hash);


--
-- Name: auth_two_factors auth_two_factors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_two_factors
    ADD CONSTRAINT auth_two_factors_pkey PRIMARY KEY (id);


--
-- Name: auth_two_factors auth_two_factors_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_two_factors
    ADD CONSTRAINT auth_two_factors_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: auth_verifications auth_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_verifications
    ADD CONSTRAINT auth_verifications_pkey PRIMARY KEY (id);


--
-- Name: auth_verifications auth_verifications_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_verifications
    ADD CONSTRAINT auth_verifications_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: batch_members batch_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batch_members
    ADD CONSTRAINT batch_members_pkey PRIMARY KEY (id);


--
-- Name: batch_members batch_members_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batch_members
    ADD CONSTRAINT batch_members_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: batches batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batches
    ADD CONSTRAINT batches_pkey PRIMARY KEY (id);


--
-- Name: batches batches_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batches
    ADD CONSTRAINT batches_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: batches batches_tenant_id_programme_id_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batches
    ADD CONSTRAINT batches_tenant_id_programme_id_name_key UNIQUE (tenant_id, programme_id, name);


--
-- Name: consent_entries consent_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_entries
    ADD CONSTRAINT consent_entries_pkey PRIMARY KEY (id);


--
-- Name: consent_entries consent_entries_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_entries
    ADD CONSTRAINT consent_entries_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: courses courses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_pkey PRIMARY KEY (id);


--
-- Name: courses courses_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: courses courses_tenant_id_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_tenant_id_key_key UNIQUE (tenant_id, key);


--
-- Name: device_change_requests device_change_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_change_requests
    ADD CONSTRAINT device_change_requests_pkey PRIMARY KEY (id);


--
-- Name: device_change_requests device_change_requests_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_change_requests
    ADD CONSTRAINT device_change_requests_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: dish_ingredients dish_ingredients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_ingredients
    ADD CONSTRAINT dish_ingredients_pkey PRIMARY KEY (id);


--
-- Name: dish_ingredients dish_ingredients_tenant_id_dish_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_ingredients
    ADD CONSTRAINT dish_ingredients_tenant_id_dish_id_position_key UNIQUE (tenant_id, dish_id, "position");


--
-- Name: dish_ingredients dish_ingredients_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_ingredients
    ADD CONSTRAINT dish_ingredients_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: dish_revisions dish_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_revisions
    ADD CONSTRAINT dish_revisions_pkey PRIMARY KEY (id);


--
-- Name: dish_revisions dish_revisions_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_revisions
    ADD CONSTRAINT dish_revisions_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: dishes dishes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_pkey PRIMARY KEY (id);


--
-- Name: dishes dishes_tenant_id_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_tenant_id_code_key UNIQUE (tenant_id, code);


--
-- Name: dishes dishes_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: email_messages email_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_messages
    ADD CONSTRAINT email_messages_pkey PRIMARY KEY (id);


--
-- Name: email_messages email_messages_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_messages
    ADD CONSTRAINT email_messages_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: erasure_archive erasure_archive_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.erasure_archive
    ADD CONSTRAINT erasure_archive_pkey PRIMARY KEY (id);


--
-- Name: erasure_archive erasure_archive_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.erasure_archive
    ADD CONSTRAINT erasure_archive_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: function_assignments function_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_pkey PRIMARY KEY (id);


--
-- Name: function_assignments function_assignments_tenant_id_function_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_tenant_id_function_id_user_id_key UNIQUE (tenant_id, function_id, user_id);


--
-- Name: function_assignments function_assignments_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: function_duties function_duties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_duties
    ADD CONSTRAINT function_duties_pkey PRIMARY KEY (id);


--
-- Name: function_duties function_duties_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_duties
    ADD CONSTRAINT function_duties_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: function_items function_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_items
    ADD CONSTRAINT function_items_pkey PRIMARY KEY (id);


--
-- Name: function_items function_items_tenant_id_function_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_items
    ADD CONSTRAINT function_items_tenant_id_function_id_position_key UNIQUE (tenant_id, function_id, "position");


--
-- Name: function_items function_items_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_items
    ADD CONSTRAINT function_items_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: function_updates function_updates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_updates
    ADD CONSTRAINT function_updates_pkey PRIMARY KEY (id);


--
-- Name: function_updates function_updates_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_updates
    ADD CONSTRAINT function_updates_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: function_versions function_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_versions
    ADD CONSTRAINT function_versions_pkey PRIMARY KEY (id);


--
-- Name: function_versions function_versions_tenant_id_function_id_version_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_versions
    ADD CONSTRAINT function_versions_tenant_id_function_id_version_no_key UNIQUE (tenant_id, function_id, version_no);


--
-- Name: function_versions function_versions_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_versions
    ADD CONSTRAINT function_versions_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: functions functions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.functions
    ADD CONSTRAINT functions_pkey PRIMARY KEY (id);


--
-- Name: functions functions_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.functions
    ADD CONSTRAINT functions_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: functions functions_tenant_id_number_year_number_seq_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.functions
    ADD CONSTRAINT functions_tenant_id_number_year_number_seq_key UNIQUE (tenant_id, number_year, number_seq);


--
-- Name: import_runs import_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_runs
    ADD CONSTRAINT import_runs_pkey PRIMARY KEY (id);


--
-- Name: import_runs import_runs_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_runs
    ADD CONSTRAINT import_runs_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: ingredient_conversions ingredient_conversions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_conversions
    ADD CONSTRAINT ingredient_conversions_pkey PRIMARY KEY (id);


--
-- Name: ingredient_conversions ingredient_conversions_tenant_id_ingredient_id_from_dimensi_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_conversions
    ADD CONSTRAINT ingredient_conversions_tenant_id_ingredient_id_from_dimensi_key UNIQUE (tenant_id, ingredient_id, from_dimension);


--
-- Name: ingredient_rates ingredient_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_rates
    ADD CONSTRAINT ingredient_rates_pkey PRIMARY KEY (id);


--
-- Name: ingredient_rates ingredient_rates_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_rates
    ADD CONSTRAINT ingredient_rates_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: ingredient_requests ingredient_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_requests
    ADD CONSTRAINT ingredient_requests_pkey PRIMARY KEY (id);


--
-- Name: ingredient_requests ingredient_requests_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_requests
    ADD CONSTRAINT ingredient_requests_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: ingredients ingredients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_pkey PRIMARY KEY (id);


--
-- Name: ingredients ingredients_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: ingredients ingredients_tenant_id_normalized_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_tenant_id_normalized_name_key UNIQUE (tenant_id, normalized_name);


--
-- Name: invites invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_pkey PRIMARY KEY (id);


--
-- Name: invites invites_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: invites invites_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_token_hash_key UNIQUE (token_hash);


--
-- Name: kept_team_usage kept_team_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kept_team_usage
    ADD CONSTRAINT kept_team_usage_pkey PRIMARY KEY (tenant_id, session_id, dish_id, team_no);


--
-- Name: lab_screens lab_screens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_screens
    ADD CONSTRAINT lab_screens_pkey PRIMARY KEY (id);


--
-- Name: lab_screens lab_screens_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_screens
    ADD CONSTRAINT lab_screens_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: lab_screens lab_screens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_screens
    ADD CONSTRAINT lab_screens_token_hash_key UNIQUE (token_hash);


--
-- Name: labs labs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.labs
    ADD CONSTRAINT labs_pkey PRIMARY KEY (id);


--
-- Name: labs labs_poster_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.labs
    ADD CONSTRAINT labs_poster_code_key UNIQUE (poster_code);


--
-- Name: labs labs_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.labs
    ADD CONSTRAINT labs_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: media media_object_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_object_key_key UNIQUE (object_key);


--
-- Name: media media_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_pkey PRIMARY KEY (id);


--
-- Name: media media_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: pdf_export_items pdf_export_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_export_items
    ADD CONSTRAINT pdf_export_items_pkey PRIMARY KEY (tenant_id, export_id, record_id);


--
-- Name: pdf_export_items pdf_export_items_tenant_id_export_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_export_items
    ADD CONSTRAINT pdf_export_items_tenant_id_export_id_position_key UNIQUE (tenant_id, export_id, "position");


--
-- Name: pdf_exports pdf_exports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_exports
    ADD CONSTRAINT pdf_exports_pkey PRIMARY KEY (id);


--
-- Name: pdf_exports pdf_exports_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_exports
    ADD CONSTRAINT pdf_exports_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: permissions permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (key);


--
-- Name: programmes programmes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.programmes
    ADD CONSTRAINT programmes_pkey PRIMARY KEY (id);


--
-- Name: programmes programmes_tenant_id_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.programmes
    ADD CONSTRAINT programmes_tenant_id_code_key UNIQUE (tenant_id, code);


--
-- Name: programmes programmes_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.programmes
    ADD CONSTRAINT programmes_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: push_subscriptions push_subscriptions_tenant_id_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_tenant_id_endpoint_key UNIQUE (tenant_id, endpoint);


--
-- Name: push_subscriptions push_subscriptions_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: record_ingredient_lines record_ingredient_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_pkey PRIMARY KEY (id);


--
-- Name: record_ingredient_lines record_ingredient_lines_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: record_revisions record_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_revisions
    ADD CONSTRAINT record_revisions_pkey PRIMARY KEY (id);


--
-- Name: record_revisions record_revisions_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_revisions
    ADD CONSTRAINT record_revisions_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: rights_requests rights_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rights_requests
    ADD CONSTRAINT rights_requests_pkey PRIMARY KEY (id);


--
-- Name: rights_requests rights_requests_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rights_requests
    ADD CONSTRAINT rights_requests_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: role_permissions role_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (tenant_id, role_id, permission_key);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: roles roles_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: roles roles_tenant_id_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_tenant_id_key_key UNIQUE (tenant_id, key);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: session_items session_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_pkey PRIMARY KEY (id);


--
-- Name: session_items session_items_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: session_items session_items_tenant_id_session_id_dish_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_tenant_id_session_id_dish_id_key UNIQUE (tenant_id, session_id, dish_id);


--
-- Name: session_items session_items_tenant_id_session_id_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_tenant_id_session_id_position_key UNIQUE (tenant_id, session_id, "position");


--
-- Name: share_events share_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_events
    ADD CONSTRAINT share_events_pkey PRIMARY KEY (id);


--
-- Name: share_events share_events_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_events
    ADD CONSTRAINT share_events_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: showcase_picks showcase_picks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showcase_picks
    ADD CONSTRAINT showcase_picks_pkey PRIMARY KEY (id);


--
-- Name: showcase_picks showcase_picks_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showcase_picks
    ADD CONSTRAINT showcase_picks_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: showcase_picks showcase_picks_tenant_id_record_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showcase_picks
    ADD CONSTRAINT showcase_picks_tenant_id_record_id_key UNIQUE (tenant_id, record_id);


--
-- Name: status_events status_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.status_events
    ADD CONSTRAINT status_events_pkey PRIMARY KEY (id);


--
-- Name: status_events status_events_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.status_events
    ADD CONSTRAINT status_events_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: stock_bills stock_bills_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_bills
    ADD CONSTRAINT stock_bills_pkey PRIMARY KEY (id);


--
-- Name: stock_bills stock_bills_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_bills
    ADD CONSTRAINT stock_bills_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: stock_entries stock_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_pkey PRIMARY KEY (id);


--
-- Name: stock_entries stock_entries_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: store_items store_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_items
    ADD CONSTRAINT store_items_pkey PRIMARY KEY (id);


--
-- Name: store_items store_items_tenant_id_store_id_ingredient_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_items
    ADD CONSTRAINT store_items_tenant_id_store_id_ingredient_id_key UNIQUE (tenant_id, store_id, ingredient_id);


--
-- Name: store_managers store_managers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_managers
    ADD CONSTRAINT store_managers_pkey PRIMARY KEY (id);


--
-- Name: store_managers store_managers_tenant_id_store_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_managers
    ADD CONSTRAINT store_managers_tenant_id_store_id_user_id_key UNIQUE (tenant_id, store_id, user_id);


--
-- Name: stores stores_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stores
    ADD CONSTRAINT stores_pkey PRIMARY KEY (id);


--
-- Name: stores stores_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stores
    ADD CONSTRAINT stores_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: subjects subjects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subjects
    ADD CONSTRAINT subjects_pkey PRIMARY KEY (id);


--
-- Name: subjects subjects_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subjects
    ADD CONSTRAINT subjects_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: subjects subjects_tenant_id_programme_id_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subjects
    ADD CONSTRAINT subjects_tenant_id_programme_id_code_key UNIQUE (tenant_id, programme_id, code);


--
-- Name: syllabus_items syllabus_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.syllabus_items
    ADD CONSTRAINT syllabus_items_pkey PRIMARY KEY (id);


--
-- Name: syllabus_items syllabus_items_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.syllabus_items
    ADD CONSTRAINT syllabus_items_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: syllabus_items syllabus_items_tenant_id_subject_id_dish_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.syllabus_items
    ADD CONSTRAINT syllabus_items_tenant_id_subject_id_dish_id_key UNIQUE (tenant_id, subject_id, dish_id);


--
-- Name: tenant_branding tenant_branding_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_branding
    ADD CONSTRAINT tenant_branding_pkey PRIMARY KEY (tenant_id);


--
-- Name: tenant_domains tenant_domains_host_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_domains
    ADD CONSTRAINT tenant_domains_host_key UNIQUE (host);


--
-- Name: tenant_domains tenant_domains_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_domains
    ADD CONSTRAINT tenant_domains_pkey PRIMARY KEY (id);


--
-- Name: tenant_domains tenant_domains_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_domains
    ADD CONSTRAINT tenant_domains_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: tenant_settings tenant_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_settings
    ADD CONSTRAINT tenant_settings_pkey PRIMARY KEY (tenant_id, key);


--
-- Name: tenants tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_pkey PRIMARY KEY (id);


--
-- Name: tenants tenants_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenants
    ADD CONSTRAINT tenants_slug_key UNIQUE (slug);


--
-- Name: terms terms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.terms
    ADD CONSTRAINT terms_pkey PRIMARY KEY (id);


--
-- Name: terms terms_tenant_id_batch_id_semester_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.terms
    ADD CONSTRAINT terms_tenant_id_batch_id_semester_no_key UNIQUE (tenant_id, batch_id, semester_no);


--
-- Name: terms terms_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.terms
    ADD CONSTRAINT terms_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: units units_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.units
    ADD CONSTRAINT units_pkey PRIMARY KEY (id);


--
-- Name: units units_tenant_id_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.units
    ADD CONSTRAINT units_tenant_id_code_key UNIQUE (tenant_id, code);


--
-- Name: units units_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.units
    ADD CONSTRAINT units_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: user_devices user_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_devices
    ADD CONSTRAINT user_devices_pkey PRIMARY KEY (id);


--
-- Name: user_devices user_devices_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_devices
    ADD CONSTRAINT user_devices_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: user_permission_grants user_permission_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permission_grants
    ADD CONSTRAINT user_permission_grants_pkey PRIMARY KEY (id);


--
-- Name: user_permission_grants user_permission_grants_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permission_grants
    ADD CONSTRAINT user_permission_grants_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: user_profiles user_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_pkey PRIMARY KEY (tenant_id, user_id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: user_roles user_roles_tenant_id_user_id_role_id_scope_type_scope_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_tenant_id_user_id_role_id_scope_type_scope_id_key UNIQUE NULLS NOT DISTINCT (tenant_id, user_id, role_id, scope_type, scope_id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: work_records work_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_pkey PRIMARY KEY (id);


--
-- Name: work_records work_records_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: work_records work_records_tenant_id_student_id_session_id_dish_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_tenant_id_student_id_session_id_dish_id_key UNIQUE (tenant_id, student_id, session_id, dish_id);


--
-- Name: work_records work_records_tenant_id_student_id_sheet_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_tenant_id_student_id_sheet_no_key UNIQUE (tenant_id, student_id, sheet_no);


--
-- Name: job_common_i1; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE UNIQUE INDEX job_common_i1 ON pgboss.job_common USING btree (name, COALESCE(singleton_key, ''::text)) WHERE ((state = 'created'::pgboss.job_state) AND (policy = 'short'::text));


--
-- Name: job_common_i10; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i10 ON pgboss.job_common USING btree (name, singleton_key, state DESC, created_on, id) INCLUDE (start_after) WHERE ((state < 'active'::pgboss.job_state) AND (NOT blocked) AND (policy = 'key_strict_fifo'::text));


--
-- Name: job_common_i11; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i11 ON pgboss.job_common USING btree (name, priority DESC, created_on, start_after) WHERE ((state < 'active'::pgboss.job_state) AND (NOT blocked));


--
-- Name: job_common_i12; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i12 ON pgboss.job_common USING btree (source_root_id) WHERE (source_root_id IS NOT NULL);


--
-- Name: job_common_i13; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE UNIQUE INDEX job_common_i13 ON pgboss.job_common USING btree (name, singleton_key) WHERE ((state = 'created'::pgboss.job_state) AND upsert_by_key);


--
-- Name: job_common_i14; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i14 ON pgboss.job_common USING btree (name, state, blocked, start_after) WHERE (state = ANY (ARRAY['created'::pgboss.job_state, 'retry'::pgboss.job_state, 'active'::pgboss.job_state, 'failed'::pgboss.job_state]));


--
-- Name: job_common_i15; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i15 ON pgboss.job_common USING btree (name, created_on);


--
-- Name: job_common_i16; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i16 ON pgboss.job_common USING btree (name, completed_on) WHERE (completed_on IS NOT NULL);


--
-- Name: job_common_i17; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i17 ON pgboss.job_common USING btree (name, singleton_key, created_on) WHERE ((state < 'active'::pgboss.job_state) AND (singleton_key IS NOT NULL));


--
-- Name: job_common_i2; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE UNIQUE INDEX job_common_i2 ON pgboss.job_common USING btree (name, COALESCE(singleton_key, ''::text)) WHERE ((state = 'active'::pgboss.job_state) AND (policy = 'singleton'::text));


--
-- Name: job_common_i3; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE UNIQUE INDEX job_common_i3 ON pgboss.job_common USING btree (name, state, COALESCE(singleton_key, ''::text)) WHERE ((state <= 'active'::pgboss.job_state) AND (policy = 'stately'::text));


--
-- Name: job_common_i4; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE UNIQUE INDEX job_common_i4 ON pgboss.job_common USING btree (name, singleton_on, COALESCE(singleton_key, ''::text)) WHERE ((state <> 'cancelled'::pgboss.job_state) AND (singleton_on IS NOT NULL));


--
-- Name: job_common_i6; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE UNIQUE INDEX job_common_i6 ON pgboss.job_common USING btree (name, COALESCE(singleton_key, ''::text)) WHERE ((state <= 'active'::pgboss.job_state) AND (policy = 'exclusive'::text));


--
-- Name: job_common_i7; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i7 ON pgboss.job_common USING btree (name, group_id) WHERE ((state = 'active'::pgboss.job_state) AND (group_id IS NOT NULL));


--
-- Name: job_common_i8; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE UNIQUE INDEX job_common_i8 ON pgboss.job_common USING btree (name, singleton_key) WHERE ((state = ANY (ARRAY['active'::pgboss.job_state, 'retry'::pgboss.job_state, 'failed'::pgboss.job_state])) AND (policy = 'key_strict_fifo'::text));


--
-- Name: job_common_i9; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_common_i9 ON pgboss.job_common USING btree (name, id) WHERE (blocking AND (state = 'completed'::pgboss.job_state));


--
-- Name: job_dep_parent_idx; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX job_dep_parent_idx ON pgboss.job_dependency USING btree (parent_name, parent_id);


--
-- Name: queue_stats_i1; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX queue_stats_i1 ON ONLY pgboss.queue_stats USING btree (name, captured_on DESC) INCLUDE (deferred_count, queued_count, ready_count, active_count, failed_count, total_count);


--
-- Name: warning_i1; Type: INDEX; Schema: pgboss; Owner: -
--

CREATE INDEX warning_i1 ON pgboss.warning USING btree (created_on DESC);


--
-- Name: activity_sessions_batch_day; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_sessions_batch_day ON public.activity_sessions USING btree (tenant_id, batch_id, scheduled_on);


--
-- Name: activity_sessions_day; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_sessions_day ON public.activity_sessions USING btree (tenant_id, scheduled_on);


--
-- Name: activity_sessions_lab_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX activity_sessions_lab_time ON public.activity_sessions USING btree (tenant_id, lab_id, starts_at) WHERE ((lab_id IS NOT NULL) AND (status <> 'archived'::text));


--
-- Name: ai_usage_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ai_usage_month ON public.ai_usage USING btree (tenant_id, created_at);


--
-- Name: ai_usage_user_day; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ai_usage_user_day ON public.ai_usage USING btree (tenant_id, user_id, created_at);


--
-- Name: announcements_published; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX announcements_published ON public.announcements USING btree (tenant_id, published_at DESC);


--
-- Name: attendance_windows_one_open; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX attendance_windows_one_open ON public.attendance_windows USING btree (tenant_id, session_id) WHERE (closed_at IS NULL);


--
-- Name: audit_log_actor_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_actor_recent ON public.audit_log USING btree (tenant_id, actor_id, at);


--
-- Name: audit_log_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX audit_log_entity ON public.audit_log USING btree (tenant_id, entity_type, entity_id);


--
-- Name: auth_accounts_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_accounts_user ON public.auth_accounts USING btree (tenant_id, user_id);


--
-- Name: auth_passkeys_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_passkeys_user ON public.auth_passkeys USING btree (tenant_id, user_id);


--
-- Name: auth_sessions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_user ON public.auth_sessions USING btree (tenant_id, user_id);


--
-- Name: auth_two_factors_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_two_factors_user ON public.auth_two_factors USING btree (tenant_id, user_id);


--
-- Name: auth_verifications_identifier; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_verifications_identifier ON public.auth_verifications USING btree (tenant_id, identifier);


--
-- Name: batch_members_current; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX batch_members_current ON public.batch_members USING btree (tenant_id, batch_id) WHERE (left_on IS NULL);


--
-- Name: batch_members_one_current_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX batch_members_one_current_batch ON public.batch_members USING btree (tenant_id, user_id) WHERE ((member_kind = 'student'::text) AND (left_on IS NULL));


--
-- Name: batch_members_one_open_faculty; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX batch_members_one_open_faculty ON public.batch_members USING btree (tenant_id, batch_id, user_id) WHERE ((member_kind = 'faculty'::text) AND (left_on IS NULL));


--
-- Name: consent_entries_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX consent_entries_user ON public.consent_entries USING btree (tenant_id, user_id, purpose_key, created_at);


--
-- Name: device_change_requests_one_open; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX device_change_requests_one_open ON public.device_change_requests USING btree (tenant_id, user_id) WHERE (status = 'pending'::text);


--
-- Name: dish_ingredients_ingredient; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dish_ingredients_ingredient ON public.dish_ingredients USING btree (tenant_id, ingredient_id);


--
-- Name: dish_revisions_dish; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX dish_revisions_dish ON public.dish_revisions USING btree (tenant_id, dish_id, created_at DESC);


--
-- Name: email_messages_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_messages_user ON public.email_messages USING btree (tenant_id, user_id);


--
-- Name: erasure_archive_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX erasure_archive_due ON public.erasure_archive USING btree (tenant_id, erase_after);


--
-- Name: function_assignments_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX function_assignments_user ON public.function_assignments USING btree (tenant_id, user_id);


--
-- Name: function_duties_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX function_duties_name ON public.function_duties USING btree (tenant_id, lower(name)) WHERE (status = 'active'::text);


--
-- Name: function_updates_function; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX function_updates_function ON public.function_updates USING btree (tenant_id, function_id, created_at);


--
-- Name: functions_day; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX functions_day ON public.functions USING btree (tenant_id, held_on);


--
-- Name: functions_lab; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX functions_lab ON public.functions USING btree (tenant_id, lab_id, starts_at) WHERE (lab_id IS NOT NULL);


--
-- Name: ingredient_rates_newest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ingredient_rates_newest ON public.ingredient_rates USING btree (tenant_id, ingredient_id, created_at DESC);


--
-- Name: ingredient_requests_by_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ingredient_requests_by_student ON public.ingredient_requests USING btree (tenant_id, requested_by, created_at);


--
-- Name: ingredient_requests_one_open; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ingredient_requests_one_open ON public.ingredient_requests USING btree (tenant_id, normalized_name) WHERE (status = 'open'::text);


--
-- Name: ingredients_aliases; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ingredients_aliases ON public.ingredients USING gin (aliases);


--
-- Name: invites_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX invites_user ON public.invites USING btree (tenant_id, user_id);


--
-- Name: lab_screens_lab; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lab_screens_lab ON public.lab_screens USING btree (tenant_id, lab_id);


--
-- Name: labs_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX labs_name ON public.labs USING btree (tenant_id, lower(name));


--
-- Name: media_dish_photos_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_dish_photos_recent ON public.media USING btree (tenant_id, created_at DESC) WHERE ((kind = 'dish_photo'::text) AND (status = 'ready'::text));


--
-- Name: media_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX media_entity ON public.media USING btree (tenant_id, entity_type, entity_id);


--
-- Name: notifications_one_per_announcement; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX notifications_one_per_announcement ON public.notifications USING btree (tenant_id, source_announcement_id, user_id) WHERE (source_announcement_id IS NOT NULL);


--
-- Name: notifications_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX notifications_user ON public.notifications USING btree (tenant_id, user_id, created_at DESC);


--
-- Name: pdf_exports_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX pdf_exports_user ON public.pdf_exports USING btree (tenant_id, user_id, created_at DESC);


--
-- Name: push_subscriptions_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_subscriptions_session ON public.push_subscriptions USING btree (tenant_id, session_id);


--
-- Name: push_subscriptions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX push_subscriptions_user ON public.push_subscriptions USING btree (tenant_id, user_id);


--
-- Name: record_lines_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX record_lines_record ON public.record_ingredient_lines USING btree (tenant_id, record_id, "position");


--
-- Name: record_lines_request; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX record_lines_request ON public.record_ingredient_lines USING btree (tenant_id, request_id) WHERE (request_id IS NOT NULL);


--
-- Name: record_revisions_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX record_revisions_record ON public.record_revisions USING btree (tenant_id, record_id, created_at);


--
-- Name: rights_requests_open; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rights_requests_open ON public.rights_requests USING btree (tenant_id, status, due_at);


--
-- Name: rights_requests_person; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rights_requests_person ON public.rights_requests USING btree (tenant_id, user_id, created_at);


--
-- Name: share_events_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX share_events_user ON public.share_events USING btree (tenant_id, user_id, created_at DESC);


--
-- Name: showcase_picks_dish; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX showcase_picks_dish ON public.showcase_picks USING btree (tenant_id, dish_id, source_batch_id, "position");


--
-- Name: status_events_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX status_events_entity ON public.status_events USING btree (tenant_id, entity_type, entity_id, at);


--
-- Name: stock_bills_client; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stock_bills_client ON public.stock_bills USING btree (tenant_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: stock_entries_client; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stock_entries_client ON public.stock_entries USING btree (tenant_id, client_id, ingredient_id) WHERE (client_id IS NOT NULL);


--
-- Name: stock_entries_corrected_once; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stock_entries_corrected_once ON public.stock_entries USING btree (tenant_id, corrects_id) WHERE (corrects_id IS NOT NULL);


--
-- Name: stock_entries_function; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_entries_function ON public.stock_entries USING btree (tenant_id, function_id) WHERE (function_id IS NOT NULL);


--
-- Name: stock_entries_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_entries_item ON public.stock_entries USING btree (tenant_id, store_id, ingredient_id, created_at);


--
-- Name: stock_entries_team; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stock_entries_team ON public.stock_entries USING btree (tenant_id, session_id, dish_id, team_no) WHERE (kind = 'used'::text);


--
-- Name: store_managers_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX store_managers_user ON public.store_managers USING btree (tenant_id, user_id);


--
-- Name: stores_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stores_name ON public.stores USING btree (tenant_id, lower(name)) WHERE (status = 'active'::text);


--
-- Name: stores_one_default; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stores_one_default ON public.stores USING btree (tenant_id) WHERE is_default;


--
-- Name: tenant_domains_one_primary; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX tenant_domains_one_primary ON public.tenant_domains USING btree (tenant_id) WHERE is_primary;


--
-- Name: user_devices_one_per_student; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_devices_one_per_student ON public.user_devices USING btree (tenant_id, user_id) WHERE (revoked_at IS NULL);


--
-- Name: user_devices_one_student_per_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX user_devices_one_student_per_key ON public.user_devices USING btree (tenant_id, key_thumbprint) WHERE (revoked_at IS NULL);


--
-- Name: user_permission_grants_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX user_permission_grants_user ON public.user_permission_grants USING btree (tenant_id, user_id);


--
-- Name: users_email_per_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_email_per_tenant ON public.users USING btree (tenant_id, email);


--
-- Name: users_urn_per_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_urn_per_tenant ON public.users USING btree (tenant_id, urn) WHERE (urn IS NOT NULL);


--
-- Name: work_records_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX work_records_session ON public.work_records USING btree (tenant_id, session_id);


--
-- Name: job_common_pkey; Type: INDEX ATTACH; Schema: pgboss; Owner: -
--

ALTER INDEX pgboss.job_pkey ATTACH PARTITION pgboss.job_common_pkey;


--
-- Name: audit_log append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER append_only BEFORE DELETE OR UPDATE ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.refuse_change();


--
-- Name: audit_log chain; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER chain BEFORE INSERT ON public.audit_log FOR EACH ROW EXECUTE FUNCTION public.audit_log_chain();


--
-- Name: activity_sessions set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.activity_sessions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: assessments set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.assessments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: attendance_entries set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.attendance_entries FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: batches set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.batches FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: courses set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.courses FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: device_change_requests set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.device_change_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: dishes set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.dishes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: email_messages set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.email_messages FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: function_assignments set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.function_assignments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: function_duties set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.function_duties FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: functions set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.functions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: ingredient_conversions set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ingredient_conversions FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: ingredients set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.ingredients FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: lab_screens set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lab_screens FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: labs set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.labs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: media set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.media FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: pdf_exports set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.pdf_exports FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: programmes set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.programmes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: rights_requests set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.rights_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: roles set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.roles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: store_items set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.store_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: stores set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.stores FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: subjects set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.subjects FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: tenant_branding set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.tenant_branding FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: tenant_settings set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.tenant_settings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: tenants set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: user_profiles set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.user_profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: users set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: work_records set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.work_records FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: job_common dlq_fkey; Type: FK CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.job_common
    ADD CONSTRAINT dlq_fkey FOREIGN KEY (dead_letter) REFERENCES pgboss.queue(name) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;


--
-- Name: job_common q_fkey; Type: FK CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.job_common
    ADD CONSTRAINT q_fkey FOREIGN KEY (name) REFERENCES pgboss.queue(name) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;


--
-- Name: queue queue_dead_letter_fkey; Type: FK CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.queue
    ADD CONSTRAINT queue_dead_letter_fkey FOREIGN KEY (dead_letter) REFERENCES pgboss.queue(name);


--
-- Name: schedule schedule_name_fkey; Type: FK CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.schedule
    ADD CONSTRAINT schedule_name_fkey FOREIGN KEY (name) REFERENCES pgboss.queue(name) ON DELETE CASCADE;


--
-- Name: subscription subscription_name_fkey; Type: FK CONSTRAINT; Schema: pgboss; Owner: -
--

ALTER TABLE ONLY pgboss.subscription
    ADD CONSTRAINT subscription_name_fkey FOREIGN KEY (name) REFERENCES pgboss.queue(name) ON DELETE CASCADE;


--
-- Name: activity_sessions activity_sessions_tenant_id_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_tenant_id_batch_id_fkey FOREIGN KEY (tenant_id, batch_id) REFERENCES public.batches(tenant_id, id);


--
-- Name: activity_sessions activity_sessions_tenant_id_copied_from_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_tenant_id_copied_from_session_id_fkey FOREIGN KEY (tenant_id, copied_from_session_id) REFERENCES public.activity_sessions(tenant_id, id);


--
-- Name: activity_sessions activity_sessions_tenant_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_tenant_id_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES public.users(tenant_id, id);


--
-- Name: activity_sessions activity_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: activity_sessions activity_sessions_tenant_id_lab_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_tenant_id_lab_id_fkey FOREIGN KEY (tenant_id, lab_id) REFERENCES public.labs(tenant_id, id);


--
-- Name: activity_sessions activity_sessions_tenant_id_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_tenant_id_subject_id_fkey FOREIGN KEY (tenant_id, subject_id) REFERENCES public.subjects(tenant_id, id);


--
-- Name: activity_sessions activity_sessions_tenant_id_term_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.activity_sessions
    ADD CONSTRAINT activity_sessions_tenant_id_term_id_fkey FOREIGN KEY (tenant_id, term_id) REFERENCES public.terms(tenant_id, id);


--
-- Name: ai_cache ai_cache_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_cache
    ADD CONSTRAINT ai_cache_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: ai_usage ai_usage_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage
    ADD CONSTRAINT ai_usage_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: ai_usage ai_usage_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage
    ADD CONSTRAINT ai_usage_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: announcements announcements_tenant_id_audience_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_tenant_id_audience_batch_id_fkey FOREIGN KEY (tenant_id, audience_batch_id) REFERENCES public.batches(tenant_id, id);


--
-- Name: announcements announcements_tenant_id_audience_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_tenant_id_audience_role_id_fkey FOREIGN KEY (tenant_id, audience_role_id) REFERENCES public.roles(tenant_id, id);


--
-- Name: announcements announcements_tenant_id_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_tenant_id_author_id_fkey FOREIGN KEY (tenant_id, author_id) REFERENCES public.users(tenant_id, id);


--
-- Name: announcements announcements_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcements
    ADD CONSTRAINT announcements_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: assessment_components assessment_components_tenant_id_assessment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessment_components
    ADD CONSTRAINT assessment_components_tenant_id_assessment_id_fkey FOREIGN KEY (tenant_id, assessment_id) REFERENCES public.assessments(tenant_id, id) ON DELETE CASCADE;


--
-- Name: assessment_components assessment_components_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessment_components
    ADD CONSTRAINT assessment_components_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: assessments assessments_tenant_id_assessor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT assessments_tenant_id_assessor_id_fkey FOREIGN KEY (tenant_id, assessor_id) REFERENCES public.users(tenant_id, id);


--
-- Name: assessments assessments_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT assessments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: assessments assessments_tenant_id_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assessments
    ADD CONSTRAINT assessments_tenant_id_record_id_fkey FOREIGN KEY (tenant_id, record_id) REFERENCES public.work_records(tenant_id, id);


--
-- Name: attendance_entries attendance_entries_tenant_id_corrected_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_corrected_by_fkey FOREIGN KEY (tenant_id, corrected_by) REFERENCES public.users(tenant_id, id);


--
-- Name: attendance_entries attendance_entries_tenant_id_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_device_id_fkey FOREIGN KEY (tenant_id, device_id) REFERENCES public.user_devices(tenant_id, id);


--
-- Name: attendance_entries attendance_entries_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: attendance_entries attendance_entries_tenant_id_selfie_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_selfie_media_id_fkey FOREIGN KEY (tenant_id, selfie_media_id) REFERENCES public.media(tenant_id, id) ON DELETE SET NULL (selfie_media_id);


--
-- Name: attendance_entries attendance_entries_tenant_id_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_session_id_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES public.activity_sessions(tenant_id, id);


--
-- Name: attendance_entries attendance_entries_tenant_id_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_student_id_fkey FOREIGN KEY (tenant_id, student_id) REFERENCES public.users(tenant_id, id);


--
-- Name: attendance_entries attendance_entries_tenant_id_window_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_entries
    ADD CONSTRAINT attendance_entries_tenant_id_window_id_fkey FOREIGN KEY (tenant_id, window_id) REFERENCES public.attendance_windows(tenant_id, id);


--
-- Name: attendance_windows attendance_windows_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_windows
    ADD CONSTRAINT attendance_windows_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: attendance_windows attendance_windows_tenant_id_lab_screen_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_windows
    ADD CONSTRAINT attendance_windows_tenant_id_lab_screen_id_fkey FOREIGN KEY (tenant_id, lab_screen_id) REFERENCES public.lab_screens(tenant_id, id);


--
-- Name: attendance_windows attendance_windows_tenant_id_opened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_windows
    ADD CONSTRAINT attendance_windows_tenant_id_opened_by_fkey FOREIGN KEY (tenant_id, opened_by) REFERENCES public.users(tenant_id, id);


--
-- Name: attendance_windows attendance_windows_tenant_id_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_windows
    ADD CONSTRAINT attendance_windows_tenant_id_session_id_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES public.activity_sessions(tenant_id, id);


--
-- Name: audit_log audit_log_tenant_id_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_tenant_id_actor_id_fkey FOREIGN KEY (tenant_id, actor_id) REFERENCES public.users(tenant_id, id);


--
-- Name: audit_log audit_log_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: auth_accounts auth_accounts_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_accounts
    ADD CONSTRAINT auth_accounts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: auth_accounts auth_accounts_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_accounts
    ADD CONSTRAINT auth_accounts_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: auth_code_uses auth_code_uses_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_code_uses
    ADD CONSTRAINT auth_code_uses_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: auth_code_uses auth_code_uses_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_code_uses
    ADD CONSTRAINT auth_code_uses_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: auth_passkeys auth_passkeys_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_passkeys
    ADD CONSTRAINT auth_passkeys_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: auth_passkeys auth_passkeys_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_passkeys
    ADD CONSTRAINT auth_passkeys_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: auth_sessions auth_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: auth_sessions auth_sessions_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: auth_sign_in_attempts auth_sign_in_attempts_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sign_in_attempts
    ADD CONSTRAINT auth_sign_in_attempts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: auth_two_factors auth_two_factors_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_two_factors
    ADD CONSTRAINT auth_two_factors_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: auth_two_factors auth_two_factors_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_two_factors
    ADD CONSTRAINT auth_two_factors_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: auth_verifications auth_verifications_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_verifications
    ADD CONSTRAINT auth_verifications_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: batch_members batch_members_tenant_id_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batch_members
    ADD CONSTRAINT batch_members_tenant_id_batch_id_fkey FOREIGN KEY (tenant_id, batch_id) REFERENCES public.batches(tenant_id, id);


--
-- Name: batch_members batch_members_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batch_members
    ADD CONSTRAINT batch_members_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: batch_members batch_members_tenant_id_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batch_members
    ADD CONSTRAINT batch_members_tenant_id_subject_id_fkey FOREIGN KEY (tenant_id, subject_id) REFERENCES public.subjects(tenant_id, id);


--
-- Name: batch_members batch_members_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batch_members
    ADD CONSTRAINT batch_members_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: batches batches_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batches
    ADD CONSTRAINT batches_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: batches batches_tenant_id_programme_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.batches
    ADD CONSTRAINT batches_tenant_id_programme_id_fkey FOREIGN KEY (tenant_id, programme_id) REFERENCES public.programmes(tenant_id, id);


--
-- Name: consent_entries consent_entries_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_entries
    ADD CONSTRAINT consent_entries_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: consent_entries consent_entries_tenant_id_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_entries
    ADD CONSTRAINT consent_entries_tenant_id_recorded_by_fkey FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.users(tenant_id, id);


--
-- Name: consent_entries consent_entries_tenant_id_scan_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_entries
    ADD CONSTRAINT consent_entries_tenant_id_scan_media_id_fkey FOREIGN KEY (tenant_id, scan_media_id) REFERENCES public.media(tenant_id, id);


--
-- Name: consent_entries consent_entries_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.consent_entries
    ADD CONSTRAINT consent_entries_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: courses courses_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: courses courses_tenant_id_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_tenant_id_parent_id_fkey FOREIGN KEY (tenant_id, parent_id) REFERENCES public.courses(tenant_id, id);


--
-- Name: device_change_requests device_change_requests_tenant_id_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_change_requests
    ADD CONSTRAINT device_change_requests_tenant_id_decided_by_fkey FOREIGN KEY (tenant_id, decided_by) REFERENCES public.users(tenant_id, id);


--
-- Name: device_change_requests device_change_requests_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_change_requests
    ADD CONSTRAINT device_change_requests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: device_change_requests device_change_requests_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.device_change_requests
    ADD CONSTRAINT device_change_requests_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: dish_ingredients dish_ingredients_tenant_id_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_ingredients
    ADD CONSTRAINT dish_ingredients_tenant_id_dish_id_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id) ON DELETE CASCADE;


--
-- Name: dish_ingredients dish_ingredients_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_ingredients
    ADD CONSTRAINT dish_ingredients_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: dish_ingredients dish_ingredients_tenant_id_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_ingredients
    ADD CONSTRAINT dish_ingredients_tenant_id_ingredient_id_fkey FOREIGN KEY (tenant_id, ingredient_id) REFERENCES public.ingredients(tenant_id, id);


--
-- Name: dish_ingredients dish_ingredients_tenant_id_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_ingredients
    ADD CONSTRAINT dish_ingredients_tenant_id_unit_id_fkey FOREIGN KEY (tenant_id, unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: dish_revisions dish_revisions_tenant_id_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_revisions
    ADD CONSTRAINT dish_revisions_tenant_id_changed_by_fkey FOREIGN KEY (tenant_id, changed_by) REFERENCES public.users(tenant_id, id);


--
-- Name: dish_revisions dish_revisions_tenant_id_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_revisions
    ADD CONSTRAINT dish_revisions_tenant_id_dish_id_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id) ON DELETE CASCADE;


--
-- Name: dish_revisions dish_revisions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dish_revisions
    ADD CONSTRAINT dish_revisions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: dishes dishes_tenant_id_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_tenant_id_course_id_fkey FOREIGN KEY (tenant_id, course_id) REFERENCES public.courses(tenant_id, id);


--
-- Name: dishes dishes_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: dishes dishes_tenant_id_portion_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dishes
    ADD CONSTRAINT dishes_tenant_id_portion_unit_id_fkey FOREIGN KEY (tenant_id, portion_unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: email_messages email_messages_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_messages
    ADD CONSTRAINT email_messages_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: email_messages email_messages_tenant_id_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_messages
    ADD CONSTRAINT email_messages_tenant_id_requested_by_fkey FOREIGN KEY (tenant_id, requested_by) REFERENCES public.users(tenant_id, id);


--
-- Name: email_messages email_messages_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_messages
    ADD CONSTRAINT email_messages_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: erasure_archive erasure_archive_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.erasure_archive
    ADD CONSTRAINT erasure_archive_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: erasure_archive erasure_archive_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.erasure_archive
    ADD CONSTRAINT erasure_archive_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: function_assignments function_assignments_tenant_id_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_tenant_id_added_by_fkey FOREIGN KEY (tenant_id, added_by) REFERENCES public.users(tenant_id, id);


--
-- Name: function_assignments function_assignments_tenant_id_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_tenant_id_confirmed_by_fkey FOREIGN KEY (tenant_id, confirmed_by) REFERENCES public.users(tenant_id, id);


--
-- Name: function_assignments function_assignments_tenant_id_duty_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_tenant_id_duty_id_fkey FOREIGN KEY (tenant_id, duty_id) REFERENCES public.function_duties(tenant_id, id);


--
-- Name: function_assignments function_assignments_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: function_assignments function_assignments_tenant_id_function_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_tenant_id_function_id_fkey FOREIGN KEY (tenant_id, function_id) REFERENCES public.functions(tenant_id, id) ON DELETE CASCADE;


--
-- Name: function_assignments function_assignments_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_assignments
    ADD CONSTRAINT function_assignments_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: function_duties function_duties_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_duties
    ADD CONSTRAINT function_duties_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: function_items function_items_course_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_items
    ADD CONSTRAINT function_items_course_fkey FOREIGN KEY (tenant_id, course_id) REFERENCES public.courses(tenant_id, id);


--
-- Name: function_items function_items_tenant_id_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_items
    ADD CONSTRAINT function_items_tenant_id_dish_id_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id);


--
-- Name: function_items function_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_items
    ADD CONSTRAINT function_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: function_items function_items_tenant_id_function_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_items
    ADD CONSTRAINT function_items_tenant_id_function_id_fkey FOREIGN KEY (tenant_id, function_id) REFERENCES public.functions(tenant_id, id) ON DELETE CASCADE;


--
-- Name: function_updates function_updates_tenant_id_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_updates
    ADD CONSTRAINT function_updates_tenant_id_author_id_fkey FOREIGN KEY (tenant_id, author_id) REFERENCES public.users(tenant_id, id);


--
-- Name: function_updates function_updates_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_updates
    ADD CONSTRAINT function_updates_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: function_updates function_updates_tenant_id_function_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_updates
    ADD CONSTRAINT function_updates_tenant_id_function_id_fkey FOREIGN KEY (tenant_id, function_id) REFERENCES public.functions(tenant_id, id) ON DELETE CASCADE;


--
-- Name: function_versions function_versions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_versions
    ADD CONSTRAINT function_versions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: function_versions function_versions_tenant_id_function_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_versions
    ADD CONSTRAINT function_versions_tenant_id_function_id_fkey FOREIGN KEY (tenant_id, function_id) REFERENCES public.functions(tenant_id, id) ON DELETE CASCADE;


--
-- Name: function_versions function_versions_tenant_id_issued_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_versions
    ADD CONSTRAINT function_versions_tenant_id_issued_by_fkey FOREIGN KEY (tenant_id, issued_by) REFERENCES public.users(tenant_id, id);


--
-- Name: function_versions function_versions_tenant_id_signed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.function_versions
    ADD CONSTRAINT function_versions_tenant_id_signed_by_fkey FOREIGN KEY (tenant_id, signed_by) REFERENCES public.users(tenant_id, id);


--
-- Name: functions functions_tenant_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.functions
    ADD CONSTRAINT functions_tenant_id_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES public.users(tenant_id, id);


--
-- Name: functions functions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.functions
    ADD CONSTRAINT functions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: functions functions_tenant_id_in_charge_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.functions
    ADD CONSTRAINT functions_tenant_id_in_charge_id_fkey FOREIGN KEY (tenant_id, in_charge_id) REFERENCES public.users(tenant_id, id);


--
-- Name: functions functions_tenant_id_lab_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.functions
    ADD CONSTRAINT functions_tenant_id_lab_id_fkey FOREIGN KEY (tenant_id, lab_id) REFERENCES public.labs(tenant_id, id);


--
-- Name: functions functions_tenant_id_permitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.functions
    ADD CONSTRAINT functions_tenant_id_permitted_by_fkey FOREIGN KEY (tenant_id, permitted_by) REFERENCES public.users(tenant_id, id);


--
-- Name: import_runs import_runs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_runs
    ADD CONSTRAINT import_runs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: import_runs import_runs_tenant_id_started_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.import_runs
    ADD CONSTRAINT import_runs_tenant_id_started_by_fkey FOREIGN KEY (tenant_id, started_by) REFERENCES public.users(tenant_id, id);


--
-- Name: ingredient_conversions ingredient_conversions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_conversions
    ADD CONSTRAINT ingredient_conversions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: ingredient_conversions ingredient_conversions_tenant_id_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_conversions
    ADD CONSTRAINT ingredient_conversions_tenant_id_ingredient_id_fkey FOREIGN KEY (tenant_id, ingredient_id) REFERENCES public.ingredients(tenant_id, id);


--
-- Name: ingredient_conversions ingredient_conversions_tenant_id_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_conversions
    ADD CONSTRAINT ingredient_conversions_tenant_id_set_by_fkey FOREIGN KEY (tenant_id, set_by) REFERENCES public.users(tenant_id, id);


--
-- Name: ingredient_rates ingredient_rates_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_rates
    ADD CONSTRAINT ingredient_rates_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: ingredient_rates ingredient_rates_tenant_id_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_rates
    ADD CONSTRAINT ingredient_rates_tenant_id_ingredient_id_fkey FOREIGN KEY (tenant_id, ingredient_id) REFERENCES public.ingredients(tenant_id, id) ON DELETE CASCADE;


--
-- Name: ingredient_rates ingredient_rates_tenant_id_pack_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_rates
    ADD CONSTRAINT ingredient_rates_tenant_id_pack_unit_id_fkey FOREIGN KEY (tenant_id, pack_unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: ingredient_rates ingredient_rates_tenant_id_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_rates
    ADD CONSTRAINT ingredient_rates_tenant_id_set_by_fkey FOREIGN KEY (tenant_id, set_by) REFERENCES public.users(tenant_id, id);


--
-- Name: ingredient_requests ingredient_requests_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_requests
    ADD CONSTRAINT ingredient_requests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: ingredient_requests ingredient_requests_tenant_id_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_requests
    ADD CONSTRAINT ingredient_requests_tenant_id_requested_by_fkey FOREIGN KEY (tenant_id, requested_by) REFERENCES public.users(tenant_id, id);


--
-- Name: ingredient_requests ingredient_requests_tenant_id_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_requests
    ADD CONSTRAINT ingredient_requests_tenant_id_resolved_by_fkey FOREIGN KEY (tenant_id, resolved_by) REFERENCES public.users(tenant_id, id);


--
-- Name: ingredient_requests ingredient_requests_tenant_id_resolved_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredient_requests
    ADD CONSTRAINT ingredient_requests_tenant_id_resolved_ingredient_id_fkey FOREIGN KEY (tenant_id, resolved_ingredient_id) REFERENCES public.ingredients(tenant_id, id);


--
-- Name: ingredients ingredients_tenant_id_default_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_tenant_id_default_unit_id_fkey FOREIGN KEY (tenant_id, default_unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: ingredients ingredients_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ingredients
    ADD CONSTRAINT ingredients_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: invites invites_tenant_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_tenant_id_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES public.users(tenant_id, id);


--
-- Name: invites invites_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: invites invites_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invites
    ADD CONSTRAINT invites_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: kept_team_usage kept_team_usage_tenant_id_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kept_team_usage
    ADD CONSTRAINT kept_team_usage_tenant_id_dish_id_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id);


--
-- Name: kept_team_usage kept_team_usage_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kept_team_usage
    ADD CONSTRAINT kept_team_usage_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: kept_team_usage kept_team_usage_tenant_id_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kept_team_usage
    ADD CONSTRAINT kept_team_usage_tenant_id_session_id_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES public.activity_sessions(tenant_id, id);


--
-- Name: lab_screens lab_screens_tenant_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_screens
    ADD CONSTRAINT lab_screens_tenant_id_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES public.users(tenant_id, id);


--
-- Name: lab_screens lab_screens_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_screens
    ADD CONSTRAINT lab_screens_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: lab_screens lab_screens_tenant_id_lab_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lab_screens
    ADD CONSTRAINT lab_screens_tenant_id_lab_id_fkey FOREIGN KEY (tenant_id, lab_id) REFERENCES public.labs(tenant_id, id);


--
-- Name: labs labs_store_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.labs
    ADD CONSTRAINT labs_store_fkey FOREIGN KEY (tenant_id, store_id) REFERENCES public.stores(tenant_id, id);


--
-- Name: labs labs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.labs
    ADD CONSTRAINT labs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: media media_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: media media_tenant_id_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media
    ADD CONSTRAINT media_tenant_id_owner_user_id_fkey FOREIGN KEY (tenant_id, owner_user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: notifications notifications_source_announcement_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_source_announcement_fkey FOREIGN KEY (tenant_id, source_announcement_id) REFERENCES public.announcements(tenant_id, id);


--
-- Name: notifications notifications_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: notifications notifications_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: pdf_export_items pdf_export_items_tenant_id_export_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_export_items
    ADD CONSTRAINT pdf_export_items_tenant_id_export_id_fkey FOREIGN KEY (tenant_id, export_id) REFERENCES public.pdf_exports(tenant_id, id) ON DELETE CASCADE;


--
-- Name: pdf_export_items pdf_export_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_export_items
    ADD CONSTRAINT pdf_export_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: pdf_export_items pdf_export_items_tenant_id_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_export_items
    ADD CONSTRAINT pdf_export_items_tenant_id_record_id_fkey FOREIGN KEY (tenant_id, record_id) REFERENCES public.work_records(tenant_id, id) ON DELETE CASCADE;


--
-- Name: pdf_exports pdf_exports_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_exports
    ADD CONSTRAINT pdf_exports_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: pdf_exports pdf_exports_tenant_id_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_exports
    ADD CONSTRAINT pdf_exports_tenant_id_media_id_fkey FOREIGN KEY (tenant_id, media_id) REFERENCES public.media(tenant_id, id);


--
-- Name: pdf_exports pdf_exports_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pdf_exports
    ADD CONSTRAINT pdf_exports_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: programmes programmes_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.programmes
    ADD CONSTRAINT programmes_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: push_subscriptions push_subscriptions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: push_subscriptions push_subscriptions_tenant_id_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_tenant_id_session_id_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES public.auth_sessions(tenant_id, id) ON DELETE CASCADE;


--
-- Name: push_subscriptions push_subscriptions_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: record_ingredient_lines record_ingredient_lines_tenant_id_base_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_tenant_id_base_unit_id_fkey FOREIGN KEY (tenant_id, base_unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: record_ingredient_lines record_ingredient_lines_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: record_ingredient_lines record_ingredient_lines_tenant_id_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_tenant_id_ingredient_id_fkey FOREIGN KEY (tenant_id, ingredient_id) REFERENCES public.ingredients(tenant_id, id);


--
-- Name: record_ingredient_lines record_ingredient_lines_tenant_id_rate_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_tenant_id_rate_unit_id_fkey FOREIGN KEY (tenant_id, rate_unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: record_ingredient_lines record_ingredient_lines_tenant_id_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_tenant_id_record_id_fkey FOREIGN KEY (tenant_id, record_id) REFERENCES public.work_records(tenant_id, id) ON DELETE CASCADE;


--
-- Name: record_ingredient_lines record_ingredient_lines_tenant_id_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_tenant_id_request_id_fkey FOREIGN KEY (tenant_id, request_id) REFERENCES public.ingredient_requests(tenant_id, id) ON DELETE SET NULL (request_id);


--
-- Name: record_ingredient_lines record_ingredient_lines_tenant_id_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_ingredient_lines
    ADD CONSTRAINT record_ingredient_lines_tenant_id_unit_id_fkey FOREIGN KEY (tenant_id, unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: record_revisions record_revisions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_revisions
    ADD CONSTRAINT record_revisions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: record_revisions record_revisions_tenant_id_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.record_revisions
    ADD CONSTRAINT record_revisions_tenant_id_record_id_fkey FOREIGN KEY (tenant_id, record_id) REFERENCES public.work_records(tenant_id, id) ON DELETE CASCADE;


--
-- Name: rights_requests rights_requests_tenant_id_bundle_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rights_requests
    ADD CONSTRAINT rights_requests_tenant_id_bundle_media_id_fkey FOREIGN KEY (tenant_id, bundle_media_id) REFERENCES public.media(tenant_id, id);


--
-- Name: rights_requests rights_requests_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rights_requests
    ADD CONSTRAINT rights_requests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: rights_requests rights_requests_tenant_id_handled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rights_requests
    ADD CONSTRAINT rights_requests_tenant_id_handled_by_fkey FOREIGN KEY (tenant_id, handled_by) REFERENCES public.users(tenant_id, id);


--
-- Name: rights_requests rights_requests_tenant_id_raised_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rights_requests
    ADD CONSTRAINT rights_requests_tenant_id_raised_by_fkey FOREIGN KEY (tenant_id, raised_by) REFERENCES public.users(tenant_id, id);


--
-- Name: rights_requests rights_requests_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rights_requests
    ADD CONSTRAINT rights_requests_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: role_permissions role_permissions_permission_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_permission_key_fkey FOREIGN KEY (permission_key) REFERENCES public.permissions(key);


--
-- Name: role_permissions role_permissions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: role_permissions role_permissions_tenant_id_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_tenant_id_role_id_fkey FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id) ON DELETE CASCADE;


--
-- Name: roles roles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: session_items session_items_tenant_id_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_tenant_id_course_id_fkey FOREIGN KEY (tenant_id, course_id) REFERENCES public.courses(tenant_id, id);


--
-- Name: session_items session_items_tenant_id_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_tenant_id_dish_id_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id);


--
-- Name: session_items session_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: session_items session_items_tenant_id_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_items
    ADD CONSTRAINT session_items_tenant_id_session_id_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES public.activity_sessions(tenant_id, id) ON DELETE CASCADE;


--
-- Name: share_events share_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_events
    ADD CONSTRAINT share_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: share_events share_events_tenant_id_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_events
    ADD CONSTRAINT share_events_tenant_id_record_id_fkey FOREIGN KEY (tenant_id, record_id) REFERENCES public.work_records(tenant_id, id) ON DELETE CASCADE;


--
-- Name: share_events share_events_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.share_events
    ADD CONSTRAINT share_events_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: showcase_picks showcase_picks_tenant_id_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showcase_picks
    ADD CONSTRAINT showcase_picks_tenant_id_dish_id_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id);


--
-- Name: showcase_picks showcase_picks_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showcase_picks
    ADD CONSTRAINT showcase_picks_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: showcase_picks showcase_picks_tenant_id_picked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showcase_picks
    ADD CONSTRAINT showcase_picks_tenant_id_picked_by_fkey FOREIGN KEY (tenant_id, picked_by) REFERENCES public.users(tenant_id, id);


--
-- Name: showcase_picks showcase_picks_tenant_id_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showcase_picks
    ADD CONSTRAINT showcase_picks_tenant_id_record_id_fkey FOREIGN KEY (tenant_id, record_id) REFERENCES public.work_records(tenant_id, id) ON DELETE CASCADE;


--
-- Name: showcase_picks showcase_picks_tenant_id_source_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.showcase_picks
    ADD CONSTRAINT showcase_picks_tenant_id_source_batch_id_fkey FOREIGN KEY (tenant_id, source_batch_id) REFERENCES public.batches(tenant_id, id);


--
-- Name: status_events status_events_tenant_id_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.status_events
    ADD CONSTRAINT status_events_tenant_id_actor_id_fkey FOREIGN KEY (tenant_id, actor_id) REFERENCES public.users(tenant_id, id);


--
-- Name: status_events status_events_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.status_events
    ADD CONSTRAINT status_events_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: stock_bills stock_bills_tenant_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_bills
    ADD CONSTRAINT stock_bills_tenant_id_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES public.users(tenant_id, id);


--
-- Name: stock_bills stock_bills_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_bills
    ADD CONSTRAINT stock_bills_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: stock_bills stock_bills_tenant_id_store_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_bills
    ADD CONSTRAINT stock_bills_tenant_id_store_id_fkey FOREIGN KEY (tenant_id, store_id) REFERENCES public.stores(tenant_id, id);


--
-- Name: stock_entries stock_entries_dish_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_dish_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id);


--
-- Name: stock_entries stock_entries_function_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_function_fkey FOREIGN KEY (tenant_id, function_id) REFERENCES public.functions(tenant_id, id);


--
-- Name: stock_entries stock_entries_session_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_session_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES public.activity_sessions(tenant_id, id);


--
-- Name: stock_entries stock_entries_tenant_id_bill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_tenant_id_bill_id_fkey FOREIGN KEY (tenant_id, bill_id) REFERENCES public.stock_bills(tenant_id, id);


--
-- Name: stock_entries stock_entries_tenant_id_corrects_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_tenant_id_corrects_id_fkey FOREIGN KEY (tenant_id, corrects_id) REFERENCES public.stock_entries(tenant_id, id);


--
-- Name: stock_entries stock_entries_tenant_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_tenant_id_created_by_fkey FOREIGN KEY (tenant_id, created_by) REFERENCES public.users(tenant_id, id);


--
-- Name: stock_entries stock_entries_tenant_id_entered_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_tenant_id_entered_unit_id_fkey FOREIGN KEY (tenant_id, entered_unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: stock_entries stock_entries_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: stock_entries stock_entries_tenant_id_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_tenant_id_ingredient_id_fkey FOREIGN KEY (tenant_id, ingredient_id) REFERENCES public.ingredients(tenant_id, id);


--
-- Name: stock_entries stock_entries_tenant_id_store_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_entries
    ADD CONSTRAINT stock_entries_tenant_id_store_id_fkey FOREIGN KEY (tenant_id, store_id) REFERENCES public.stores(tenant_id, id);


--
-- Name: store_items store_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_items
    ADD CONSTRAINT store_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: store_items store_items_tenant_id_ingredient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_items
    ADD CONSTRAINT store_items_tenant_id_ingredient_id_fkey FOREIGN KEY (tenant_id, ingredient_id) REFERENCES public.ingredients(tenant_id, id);


--
-- Name: store_items store_items_tenant_id_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_items
    ADD CONSTRAINT store_items_tenant_id_set_by_fkey FOREIGN KEY (tenant_id, set_by) REFERENCES public.users(tenant_id, id);


--
-- Name: store_items store_items_tenant_id_store_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_items
    ADD CONSTRAINT store_items_tenant_id_store_id_fkey FOREIGN KEY (tenant_id, store_id) REFERENCES public.stores(tenant_id, id);


--
-- Name: store_managers store_managers_tenant_id_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_managers
    ADD CONSTRAINT store_managers_tenant_id_added_by_fkey FOREIGN KEY (tenant_id, added_by) REFERENCES public.users(tenant_id, id);


--
-- Name: store_managers store_managers_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_managers
    ADD CONSTRAINT store_managers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: store_managers store_managers_tenant_id_store_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_managers
    ADD CONSTRAINT store_managers_tenant_id_store_id_fkey FOREIGN KEY (tenant_id, store_id) REFERENCES public.stores(tenant_id, id) ON DELETE CASCADE;


--
-- Name: store_managers store_managers_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.store_managers
    ADD CONSTRAINT store_managers_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: stores stores_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stores
    ADD CONSTRAINT stores_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: subjects subjects_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subjects
    ADD CONSTRAINT subjects_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: subjects subjects_tenant_id_programme_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subjects
    ADD CONSTRAINT subjects_tenant_id_programme_id_fkey FOREIGN KEY (tenant_id, programme_id) REFERENCES public.programmes(tenant_id, id);


--
-- Name: syllabus_items syllabus_items_tenant_id_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.syllabus_items
    ADD CONSTRAINT syllabus_items_tenant_id_dish_id_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id);


--
-- Name: syllabus_items syllabus_items_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.syllabus_items
    ADD CONSTRAINT syllabus_items_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: syllabus_items syllabus_items_tenant_id_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.syllabus_items
    ADD CONSTRAINT syllabus_items_tenant_id_subject_id_fkey FOREIGN KEY (tenant_id, subject_id) REFERENCES public.subjects(tenant_id, id) ON DELETE CASCADE;


--
-- Name: tenant_branding tenant_branding_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_branding
    ADD CONSTRAINT tenant_branding_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: tenant_branding tenant_branding_tenant_id_header_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_branding
    ADD CONSTRAINT tenant_branding_tenant_id_header_media_id_fkey FOREIGN KEY (tenant_id, header_media_id) REFERENCES public.media(tenant_id, id);


--
-- Name: tenant_branding tenant_branding_tenant_id_logo_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_branding
    ADD CONSTRAINT tenant_branding_tenant_id_logo_media_id_fkey FOREIGN KEY (tenant_id, logo_media_id) REFERENCES public.media(tenant_id, id);


--
-- Name: tenant_domains tenant_domains_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_domains
    ADD CONSTRAINT tenant_domains_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: tenant_settings tenant_settings_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_settings
    ADD CONSTRAINT tenant_settings_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: tenant_settings tenant_settings_tenant_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_settings
    ADD CONSTRAINT tenant_settings_tenant_id_updated_by_fkey FOREIGN KEY (tenant_id, updated_by) REFERENCES public.users(tenant_id, id);


--
-- Name: terms terms_tenant_id_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.terms
    ADD CONSTRAINT terms_tenant_id_batch_id_fkey FOREIGN KEY (tenant_id, batch_id) REFERENCES public.batches(tenant_id, id);


--
-- Name: terms terms_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.terms
    ADD CONSTRAINT terms_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: units units_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.units
    ADD CONSTRAINT units_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: user_devices user_devices_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_devices
    ADD CONSTRAINT user_devices_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: user_devices user_devices_tenant_id_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_devices
    ADD CONSTRAINT user_devices_tenant_id_revoked_by_fkey FOREIGN KEY (tenant_id, revoked_by) REFERENCES public.users(tenant_id, id);


--
-- Name: user_devices user_devices_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_devices
    ADD CONSTRAINT user_devices_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id);


--
-- Name: user_permission_grants user_permission_grants_permission_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permission_grants
    ADD CONSTRAINT user_permission_grants_permission_key_fkey FOREIGN KEY (permission_key) REFERENCES public.permissions(key);


--
-- Name: user_permission_grants user_permission_grants_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permission_grants
    ADD CONSTRAINT user_permission_grants_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: user_permission_grants user_permission_grants_tenant_id_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permission_grants
    ADD CONSTRAINT user_permission_grants_tenant_id_granted_by_fkey FOREIGN KEY (tenant_id, granted_by) REFERENCES public.users(tenant_id, id);


--
-- Name: user_permission_grants user_permission_grants_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permission_grants
    ADD CONSTRAINT user_permission_grants_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: user_profiles user_profiles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: user_profiles user_profiles_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_profiles
    ADD CONSTRAINT user_profiles_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: user_roles user_roles_tenant_id_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_tenant_id_role_id_fkey FOREIGN KEY (tenant_id, role_id) REFERENCES public.roles(tenant_id, id);


--
-- Name: user_roles user_roles_tenant_id_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_tenant_id_user_id_fkey FOREIGN KEY (tenant_id, user_id) REFERENCES public.users(tenant_id, id) ON DELETE CASCADE;


--
-- Name: users users_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: work_records work_records_tenant_id_dish_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_tenant_id_dish_id_fkey FOREIGN KEY (tenant_id, dish_id) REFERENCES public.dishes(tenant_id, id);


--
-- Name: work_records work_records_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id);


--
-- Name: work_records work_records_tenant_id_portion_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_tenant_id_portion_unit_id_fkey FOREIGN KEY (tenant_id, portion_unit_id) REFERENCES public.units(tenant_id, id);


--
-- Name: work_records work_records_tenant_id_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_tenant_id_session_id_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES public.activity_sessions(tenant_id, id);


--
-- Name: work_records work_records_tenant_id_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.work_records
    ADD CONSTRAINT work_records_tenant_id_student_id_fkey FOREIGN KEY (tenant_id, student_id) REFERENCES public.users(tenant_id, id);


--
-- Name: activity_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.activity_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_cache; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_cache ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: announcements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

--
-- Name: assessment_components; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.assessment_components ENABLE ROW LEVEL SECURITY;

--
-- Name: assessments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.assessments ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_windows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance_windows ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_code_uses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_code_uses ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_passkeys; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_passkeys ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_sign_in_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_sign_in_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_two_factors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_two_factors ENABLE ROW LEVEL SECURITY;

--
-- Name: auth_verifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_verifications ENABLE ROW LEVEL SECURITY;

--
-- Name: batch_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.batch_members ENABLE ROW LEVEL SECURITY;

--
-- Name: batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.batches ENABLE ROW LEVEL SECURITY;

--
-- Name: consent_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.consent_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: courses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;

--
-- Name: device_change_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.device_change_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: dish_ingredients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dish_ingredients ENABLE ROW LEVEL SECURITY;

--
-- Name: dish_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dish_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: dishes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dishes ENABLE ROW LEVEL SECURITY;

--
-- Name: email_messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: erasure_archive; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.erasure_archive ENABLE ROW LEVEL SECURITY;

--
-- Name: function_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.function_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: function_duties; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.function_duties ENABLE ROW LEVEL SECURITY;

--
-- Name: function_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.function_items ENABLE ROW LEVEL SECURITY;

--
-- Name: function_updates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.function_updates ENABLE ROW LEVEL SECURITY;

--
-- Name: function_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.function_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: functions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.functions ENABLE ROW LEVEL SECURITY;

--
-- Name: import_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.import_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: ingredient_conversions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ingredient_conversions ENABLE ROW LEVEL SECURITY;

--
-- Name: ingredient_rates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ingredient_rates ENABLE ROW LEVEL SECURITY;

--
-- Name: ingredient_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ingredient_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: ingredients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ingredients ENABLE ROW LEVEL SECURITY;

--
-- Name: invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;

--
-- Name: kept_team_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kept_team_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: lab_screens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lab_screens ENABLE ROW LEVEL SECURITY;

--
-- Name: labs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.labs ENABLE ROW LEVEL SECURITY;

--
-- Name: media; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: pdf_export_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pdf_export_items ENABLE ROW LEVEL SECURITY;

--
-- Name: pdf_exports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pdf_exports ENABLE ROW LEVEL SECURITY;

--
-- Name: programmes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.programmes ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: record_ingredient_lines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.record_ingredient_lines ENABLE ROW LEVEL SECURITY;

--
-- Name: record_revisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.record_revisions ENABLE ROW LEVEL SECURITY;

--
-- Name: rights_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.rights_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: role_permissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;

--
-- Name: roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;

--
-- Name: session_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_items ENABLE ROW LEVEL SECURITY;

--
-- Name: share_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.share_events ENABLE ROW LEVEL SECURITY;

--
-- Name: showcase_picks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.showcase_picks ENABLE ROW LEVEL SECURITY;

--
-- Name: status_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.status_events ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_bills; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stock_bills ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stock_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: store_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.store_items ENABLE ROW LEVEL SECURITY;

--
-- Name: store_managers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.store_managers ENABLE ROW LEVEL SECURITY;

--
-- Name: stores; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stores ENABLE ROW LEVEL SECURITY;

--
-- Name: subjects; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;

--
-- Name: syllabus_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.syllabus_items ENABLE ROW LEVEL SECURITY;

--
-- Name: tenant_branding; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tenant_branding ENABLE ROW LEVEL SECURITY;

--
-- Name: tenant_domains; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tenant_domains ENABLE ROW LEVEL SECURITY;

--
-- Name: activity_sessions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.activity_sessions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: ai_cache tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.ai_cache TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: ai_usage tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.ai_usage TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: announcements tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.announcements TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: assessment_components tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.assessment_components TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: assessments tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.assessments TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: attendance_entries tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.attendance_entries TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: attendance_windows tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.attendance_windows TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: audit_log tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.audit_log TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: auth_accounts tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.auth_accounts TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: auth_code_uses tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.auth_code_uses TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: auth_passkeys tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.auth_passkeys TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: auth_sessions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.auth_sessions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: auth_sign_in_attempts tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.auth_sign_in_attempts TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: auth_two_factors tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.auth_two_factors TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: auth_verifications tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.auth_verifications TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: batch_members tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.batch_members TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: batches tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.batches TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: consent_entries tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.consent_entries TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: courses tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.courses TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: device_change_requests tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.device_change_requests TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: dish_ingredients tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.dish_ingredients TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: dish_revisions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.dish_revisions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: dishes tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.dishes TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: email_messages tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.email_messages TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: erasure_archive tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.erasure_archive TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: function_assignments tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.function_assignments TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: function_duties tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.function_duties TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: function_items tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.function_items TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: function_updates tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.function_updates TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: function_versions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.function_versions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: functions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.functions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: import_runs tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.import_runs TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: ingredient_conversions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.ingredient_conversions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: ingredient_rates tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.ingredient_rates TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: ingredient_requests tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.ingredient_requests TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: ingredients tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.ingredients TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: invites tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.invites TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: kept_team_usage tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.kept_team_usage TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: lab_screens tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.lab_screens TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: labs tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.labs TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: media tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.media TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: notifications tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.notifications TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: pdf_export_items tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.pdf_export_items TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: pdf_exports tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.pdf_exports TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: programmes tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.programmes TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: push_subscriptions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.push_subscriptions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: record_ingredient_lines tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.record_ingredient_lines TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: record_revisions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.record_revisions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: rights_requests tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.rights_requests TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: role_permissions tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.role_permissions TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: roles tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.roles TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: session_items tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.session_items TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: share_events tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.share_events TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: showcase_picks tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.showcase_picks TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: status_events tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.status_events TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: stock_bills tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.stock_bills TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: stock_entries tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.stock_entries TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: store_items tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.store_items TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: store_managers tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.store_managers TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: stores tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.stores TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: subjects tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.subjects TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: syllabus_items tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.syllabus_items TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: tenant_branding tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.tenant_branding TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: tenant_domains tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.tenant_domains TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: tenant_settings tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.tenant_settings TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: tenants tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.tenants TO praxis_app USING ((id = public.current_tenant_id()));


--
-- Name: terms tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.terms TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: units tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.units TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: user_devices tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.user_devices TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: user_permission_grants tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.user_permission_grants TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: user_profiles tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.user_profiles TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: user_roles tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.user_roles TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: users tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.users TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: work_records tenant_isolation; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation ON public.work_records TO praxis_app USING ((tenant_id = public.current_tenant_id())) WITH CHECK ((tenant_id = public.current_tenant_id()));


--
-- Name: tenant_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tenant_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: tenants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

--
-- Name: terms; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.terms ENABLE ROW LEVEL SECURITY;

--
-- Name: units; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.units ENABLE ROW LEVEL SECURITY;

--
-- Name: user_devices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;

--
-- Name: user_permission_grants; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_permission_grants ENABLE ROW LEVEL SECURITY;

--
-- Name: user_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: user_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;

--
-- Name: work_records; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.work_records ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict dbmate


--
-- Dbmate schema migrations
--

INSERT INTO public.schema_migrations (version) VALUES
    ('20261204100000'),
    ('20261204100100'),
    ('20261204100200'),
    ('20261204100300'),
    ('20261204100400'),
    ('20261204100500'),
    ('20261204120000'),
    ('20261204120100'),
    ('20261204120200'),
    ('20261204120300'),
    ('20261205090000'),
    ('20261205100000'),
    ('20261205110000'),
    ('20261205120000'),
    ('20261205120100'),
    ('20261205120200'),
    ('20261205120300'),
    ('20261205130000'),
    ('20261205130100'),
    ('20261205140000'),
    ('20261205150000'),
    ('20261205160000'),
    ('20261205170000'),
    ('20261205180000'),
    ('20261205190000'),
    ('20261205200000'),
    ('20261205210000'),
    ('20261206080000'),
    ('20261206090000'),
    ('20261206100000'),
    ('20261209090017'),
    ('20261209100327'),
    ('20261214090000'),
    ('20261214100000'),
    ('20261214110000'),
    ('20261214120000'),
    ('20261215090000'),
    ('20261216090000'),
    ('20261216100000'),
    ('20261217090000'),
    ('20261217100000'),
    ('20261218090000'),
    ('20261218100000'),
    ('20261221100000'),
    ('20261221110000'),
    ('20261221120000'),
    ('20261221130000'),
    ('20261221140000'),
    ('20261224090000'),
    ('20261224120000'),
    ('20261224150000'),
    ('20261225090000'),
    ('20261225100000'),
    ('20261225110000'),
    ('20261225120000'),
    ('20261225130000'),
    ('20261226010000'),
    ('20261226010100'),
    ('20261226020000'),
    ('20261226030000'),
    ('20261226030100'),
    ('20261226050000'),
    ('20261226050100'),
    ('20261226060000'),
    ('20261226070000'),
    ('20261226100000'),
    ('20261226110000'),
    ('20261226120000');
