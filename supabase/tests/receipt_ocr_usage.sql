-- Run on a disposable database with the receipt OCR migration already applied.
begin;

do $$
begin
  if has_function_privilege('anon', 'public.reserve_receipt_ocr_attempt(uuid)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.reserve_receipt_ocr_attempt(uuid)', 'EXECUTE')
    or has_table_privilege('authenticated', 'public.receipt_ocr_daily_usage', 'SELECT') then
    raise exception 'OCR quota is exposed to a client role';
  end if;
end;
$$;

set local role service_role;
do $$
declare
  owner uuid := pg_catalog.md5('ocr-first-student')::uuid;
  attempt integer;
  owner_index integer;
  count_index integer;
begin
  for count_index in 1..10 loop
    attempt := public.reserve_receipt_ocr_attempt(owner);
    if attempt <> count_index then
      raise exception 'unexpected reservation number: %', attempt;
    end if;
  end loop;
  if public.reserve_receipt_ocr_attempt(owner) <> 0 then
    raise exception 'account quota was not enforced';
  end if;

  for owner_index in 1..9 loop
    owner := pg_catalog.md5('ocr-other-student-' || owner_index::text)::uuid;
    for count_index in 1..10 loop
      attempt := public.reserve_receipt_ocr_attempt(owner);
      if attempt <> owner_index * 10 + count_index then
        raise exception 'account rejection consumed a global reservation: %', attempt;
      end if;
    end loop;
  end loop;
  if public.reserve_receipt_ocr_attempt(pg_catalog.md5('ocr-over-limit')::uuid) <> 0 then
    raise exception 'shared quota was not enforced';
  end if;
end;
$$;

reset role;
do $$
begin
  if (select count(*) from public.receipt_ocr_daily_usage) <> 11
    or (select attempts from public.receipt_ocr_daily_usage where bucket = 'all') <> 100 then
    raise exception 'usage totals were not retained atomically';
  end if;
end;
$$;

rollback;
