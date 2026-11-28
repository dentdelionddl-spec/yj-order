-- Y&J: Notion cutover support for notion.oem_inquiries_yj and notion.visit_stats_yj.
-- Apply once in the Supabase SQL editor (project ddl / adigccfynizkaijnqrhq) BEFORE deploying
-- the app that reads these tables. Safe to re-run.
--
-- Safe while production is still writing to Notion. This script does not call Notion.
-- The only row change is merging the duplicate 2026-11-11 visit rows inside Supabase.
--
-- The notion schema stays off the Data API exposed-schema list. The app uses public views
-- (security_invoker) and RPCs, granted only to service_role. RLS stays enabled with no
-- policies, so anon/authenticated cannot read customer rows even if a grant is added later
-- by mistake on the base tables (service_role bypasses RLS and is the only intended caller).
-- Do not grant these views or functions to anon or authenticated. Do not add notion to the
-- exposed schemas.

-- App code also sends notion_page_id. The default covers any insert that omits it.
ALTER TABLE notion.oem_inquiries_yj
  ALTER COLUMN notion_page_id SET DEFAULT gen_random_uuid();
ALTER TABLE notion.visit_stats_yj
  ALTER COLUMN notion_page_id SET DEFAULT gen_random_uuid();

-- Soft delete. The admin DELETE sets this; list/detail/stats hide those rows.
-- The row and its Storage objects stay. Restore with:
--   UPDATE notion.oem_inquiries_yj SET deleted_at = NULL WHERE notion_page_id = '...';
ALTER TABLE notion.oem_inquiries_yj
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
COMMENT ON COLUMN notion.oem_inquiries_yj.deleted_at IS
  'Set by the Y&J admin API instead of DELETE. NULL means the inquiry is still visible. Restore with SET deleted_at = NULL.';

CREATE INDEX IF NOT EXISTS oem_inquiries_yj_active_created_idx
  ON notion.oem_inquiries_yj ("접수일시" DESC)
  WHERE deleted_at IS NULL;

-- 2026-11-11 was inserted twice (a race in the visit writer).
-- Survivor 4144f7cd-6b86-81be-9ad6-e5efc4640c4b had 방문=8.
-- Extra    4144f7cd-6b86-816b-bd96-dbc1561e9a67 had 방문=1.
-- The day total is the sum (9 visits, 9 unique, 9 direct).
-- This deletes only the extra Supabase row. It does not edit or delete the Notion pages.
-- The sum is taken from the two rows as they are read. Re-running after the extra row
-- is gone does nothing, so the counters are not added twice. Update and delete commit together.
DO $$
DECLARE
  survivor uuid := '4144f7cd-6b86-81be-9ad6-e5efc4640c4b';
  extra uuid := '4144f7cd-6b86-816b-bd96-dbc1561e9a67';
  s notion.visit_stats_yj%ROWTYPE;
  e notion.visit_stats_yj%ROWTYPE;
BEGIN
  SELECT * INTO s
  FROM notion.visit_stats_yj
  WHERE notion_page_id = survivor AND "날짜" = '2026-11-11';
  SELECT * INTO e
  FROM notion.visit_stats_yj
  WHERE notion_page_id = extra AND "날짜" = '2026-11-11';

  IF e.notion_page_id IS NULL THEN
    RETURN;
  END IF;
  IF s.notion_page_id IS NULL THEN
    RAISE EXCEPTION '2026-11-11 survivor row is missing; extra Supabase row was not deleted';
  END IF;

  UPDATE notion.visit_stats_yj SET
    last_edited_time = now(),
    "방문" = CASE WHEN s."방문" IS NULL AND e."방문" IS NULL THEN NULL
              ELSE COALESCE(s."방문", 0) + COALESCE(e."방문", 0) END,
    "순방문" = CASE WHEN s."순방문" IS NULL AND e."순방문" IS NULL THEN NULL
                ELSE COALESCE(s."순방문", 0) + COALESCE(e."순방문", 0) END,
    "메타광고" = CASE WHEN s."메타광고" IS NULL AND e."메타광고" IS NULL THEN NULL
                  ELSE COALESCE(s."메타광고", 0) + COALESCE(e."메타광고", 0) END,
    "스레드" = CASE WHEN s."스레드" IS NULL AND e."스레드" IS NULL THEN NULL
                ELSE COALESCE(s."스레드", 0) + COALESCE(e."스레드", 0) END,
    "인스타" = CASE WHEN s."인스타" IS NULL AND e."인스타" IS NULL THEN NULL
                ELSE COALESCE(s."인스타", 0) + COALESCE(e."인스타", 0) END,
    "직접" = CASE WHEN s."직접" IS NULL AND e."직접" IS NULL THEN NULL
              ELSE COALESCE(s."직접", 0) + COALESCE(e."직접", 0) END,
    "기타" = CASE WHEN s."기타" IS NULL AND e."기타" IS NULL THEN NULL
              ELSE COALESCE(s."기타", 0) + COALESCE(e."기타", 0) END,
    "폼_시작" = CASE WHEN s."폼_시작" IS NULL AND e."폼_시작" IS NULL THEN NULL
                  ELSE COALESCE(s."폼_시작", 0) + COALESCE(e."폼_시작", 0) END
  WHERE notion_page_id = survivor
    AND "날짜" = '2026-11-11';

  DELETE FROM notion.visit_stats_yj
  WHERE notion_page_id = extra
    AND "날짜" = '2026-11-11';
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM notion.visit_stats_yj
    GROUP BY "날짜"
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'visit_stats_yj still has duplicate 날짜 rows';
  END IF;
END $$;

-- One row per KST day. Required for yj_visit_bump ON CONFLICT.
CREATE UNIQUE INDEX IF NOT EXISTS visit_stats_yj_day_key
  ON notion.visit_stats_yj ("날짜");

-- Next nextval is MAX(문의번호)+1. As of 2026-11-28 that max is 28, so the next number is 29.
-- Numbers 1 and 2 were never issued and must not be reused. Re-running does not rewind
-- the sequence. A failed insert after nextval leaves a gap; that gap is not filled.
CREATE SEQUENCE IF NOT EXISTS notion.inquiry_no_yj AS integer;

DO $$
DECLARE
  m bigint;
  cur bigint;
BEGIN
  SELECT COALESCE(MAX("문의번호"), 0)::bigint INTO m FROM notion.oem_inquiries_yj;
  SELECT last_value INTO cur FROM notion.inquiry_no_yj;
  cur := COALESCE(cur, 1);
  IF m > cur THEN
    PERFORM setval('notion.inquiry_no_yj', m, true);
  ELSIF cur <= 1 AND m < 3 THEN
    PERFORM setval('notion.inquiry_no_yj', 2, true);
  END IF;
END $$;

GRANT USAGE ON SCHEMA notion TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON notion.oem_inquiries_yj TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON notion.visit_stats_yj TO service_role;
GRANT USAGE, SELECT, UPDATE ON SEQUENCE notion.inquiry_no_yj TO service_role;

CREATE OR REPLACE VIEW public.oem_inquiries_yj
WITH (security_invoker = true) AS
SELECT * FROM notion.oem_inquiries_yj;

CREATE OR REPLACE VIEW public.visit_stats_yj
WITH (security_invoker = true) AS
SELECT * FROM notion.visit_stats_yj;

COMMENT ON VIEW public.oem_inquiries_yj IS
  'Y&J inquiries. service_role only. security_invoker so RLS and table grants still apply.';
COMMENT ON VIEW public.visit_stats_yj IS
  'Y&J daily visit stats. service_role only.';

REVOKE ALL ON TABLE public.oem_inquiries_yj FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.visit_stats_yj FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.oem_inquiries_yj TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.visit_stats_yj TO service_role;

CREATE OR REPLACE FUNCTION public.yj_next_inquiry_no()
RETURNS integer
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog, notion, public
AS $$
  SELECT nextval('notion.inquiry_no_yj')::integer;
$$;

-- Atomic create-or-increment for one KST day.
-- Allowed keys: 방문, 순방문, 메타광고, 스레드, 인스타, 직접, 기타, 폼_시작.
-- JSON may send "폼 시작"; it is stored on 폼_시작. There is no 2-5 step column.
-- Also stamps last_edited_time and 최종_기록.
CREATE OR REPLACE FUNCTION public.yj_visit_bump(p_day text, p_inc jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, notion, public
AS $$
DECLARE
  v_id uuid;
  v_created boolean := false;
  k text;
  v_sum integer := 0;
  v_visit integer := 0;
  v_unique integer := 0;
  v_meta integer := 0;
  v_threads integer := 0;
  v_insta integer := 0;
  v_direct integer := 0;
  v_other integer := 0;
  v_form integer := 0;
BEGIN
  IF p_day IS NULL OR p_day !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'bad day' USING ERRCODE = '22023';
  END IF;
  IF p_inc IS NULL OR jsonb_typeof(p_inc) <> 'object' THEN
    RAISE EXCEPTION 'bad inc' USING ERRCODE = '22023';
  END IF;

  FOR k IN SELECT jsonb_object_keys(p_inc)
  LOOP
    IF k = '폼 시작' THEN
      NULL;
    ELSIF k NOT IN (
      '방문', '순방문', '메타광고', '스레드', '인스타', '직접', '기타', '폼_시작'
    ) THEN
      RAISE EXCEPTION 'bad field' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(p_inc->>k, '') !~ '^[01]$' THEN
      RAISE EXCEPTION 'bad inc' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_visit := COALESCE((p_inc->>'방문')::integer, 0);
  v_unique := COALESCE((p_inc->>'순방문')::integer, 0);
  v_meta := COALESCE((p_inc->>'메타광고')::integer, 0);
  v_threads := COALESCE((p_inc->>'스레드')::integer, 0);
  v_insta := COALESCE((p_inc->>'인스타')::integer, 0);
  v_direct := COALESCE((p_inc->>'직접')::integer, 0);
  v_other := COALESCE((p_inc->>'기타')::integer, 0);
  v_form := COALESCE((p_inc->>'폼_시작')::integer, 0) + COALESCE((p_inc->>'폼 시작')::integer, 0);
  IF v_form > 1 THEN
    RAISE EXCEPTION 'bad inc' USING ERRCODE = '22023';
  END IF;
  v_sum := v_visit + v_unique + v_meta + v_threads + v_insta + v_direct + v_other + v_form;
  IF v_sum <= 0 THEN
    RAISE EXCEPTION 'bad inc' USING ERRCODE = '22023';
  END IF;

  FOR attempt IN 1..2 LOOP
    v_id := NULL;
    INSERT INTO notion.visit_stats_yj (
      notion_page_id, created_time, last_edited_time, "최종_기록",
      "날짜", "일자_start", "일자_end", "일자_is_datetime",
      "방문", "순방문", "메타광고", "스레드", "인스타", "직접", "기타", "폼_시작"
    ) VALUES (
      gen_random_uuid(), now(), now(), now(),
      p_day, p_day, NULL, false,
      v_visit, v_unique, v_meta, v_threads, v_insta, v_direct, v_other, v_form
    )
    ON CONFLICT ("날짜") DO NOTHING
    RETURNING notion_page_id INTO v_id;

    IF v_id IS NOT NULL THEN
      v_created := true;
      EXIT;
    END IF;

    v_id := NULL;
    UPDATE notion.visit_stats_yj SET
      last_edited_time = now(),
      "최종_기록" = now(),
      "방문" = COALESCE("방문", 0) + v_visit,
      "순방문" = COALESCE("순방문", 0) + v_unique,
      "메타광고" = COALESCE("메타광고", 0) + v_meta,
      "스레드" = COALESCE("스레드", 0) + v_threads,
      "인스타" = COALESCE("인스타", 0) + v_insta,
      "직접" = COALESCE("직접", 0) + v_direct,
      "기타" = COALESCE("기타", 0) + v_other,
      "폼_시작" = COALESCE("폼_시작", 0) + v_form
    WHERE "날짜" = p_day
    RETURNING notion_page_id INTO v_id;

    IF v_id IS NOT NULL THEN
      EXIT;
    END IF;
  END LOOP;

  IF v_id IS NULL THEN
    RAISE EXCEPTION 'visit bump failed' USING ERRCODE = 'P0001';
  END IF;

  RETURN jsonb_build_object('created', v_created, 'id', v_id);
END;
$$;

COMMENT ON FUNCTION public.yj_next_inquiry_no() IS
  'Next Y&J inquiry number. service_role only. Gaps are ok if an insert fails after nextval. Does not reuse 1 or 2.';
COMMENT ON FUNCTION public.yj_visit_bump(text, jsonb) IS
  'Atomic +1 for one KST day on notion.visit_stats_yj. service_role only. Accepts 폼 시작 as an alias of 폼_시작.';

REVOKE ALL ON FUNCTION public.yj_next_inquiry_no() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.yj_visit_bump(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.yj_next_inquiry_no() TO service_role;
GRANT EXECUTE ON FUNCTION public.yj_visit_bump(text, jsonb) TO service_role;

NOTIFY pgrst, 'reload schema';
