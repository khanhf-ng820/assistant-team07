-- Run with psql -v ON_ERROR_STOP=1 -f supabase/tests/capture_media_roles.sql
-- against a disposable database with the Supabase migrations applied.
begin;

insert into auth.users (id, email) values
  ('6bb02364-d561-4d98-aa8c-eec9a888ac19', 'capture-media-test@example.invalid');
select set_config('request.jwt.claim.sub', '6bb02364-d561-4d98-aa8c-eec9a888ac19', true);

set local role authenticated;
do $$
begin
  begin
    insert into public.capture_media (id, owner_id, kind, storage_path, mime_type,
                                      size_bytes, sha256, width, height)
    values ('8d7712ae-ba89-4aad-b09a-ec8375598b76', auth.uid(), 'receipt',
            auth.uid() || '/receipt/8d7712ae-ba89-4aad-b09a-ec8375598b76.jpg',
            'image/jpeg', 300, repeat('a', 64), 32, 32);
    raise exception 'authenticated user could register capture media';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

set local role service_role;
insert into public.capture_media (id, owner_id, kind, storage_path, mime_type,
                                  size_bytes, sha256, width, height)
select id, '6bb02364-d561-4d98-aa8c-eec9a888ac19', 'receipt',
       '6bb02364-d561-4d98-aa8c-eec9a888ac19/receipt/' || id || '.jpg',
       'image/jpeg', 300, repeat('a', 64), 32, 32
from unnest(array[
  '8d7712ae-ba89-4aad-b09a-ec8375598b76',
  '20cd42fd-9593-4025-9942-94372880725b'
]::uuid[]) as media(id);

set local role authenticated;
do $$
declare
  media_ids uuid[] := array[
    '8d7712ae-ba89-4aad-b09a-ec8375598b76',
    '20cd42fd-9593-4025-9942-94372880725b'
  ]::uuid[];
  confirmed_id uuid;
begin
  confirmed_id := public.confirm_expense_with_media(
    10000, 'food', current_date, null, 'receipt', 'capture-media-role-test', media_ids
  );

  if confirmed_id is null or (
    select count(*) from public.capture_media as media
    where media.id = any(media_ids) and media.transaction_id = confirmed_id
  ) <> 2 then
    raise exception 'backend-registered media was not linked';
  end if;

  if public.confirm_expense_with_media(
    10000, 'food', current_date, null, 'receipt', 'capture-media-role-test',
    array[media_ids[2], media_ids[1]]
  ) is distinct from confirmed_id then
    raise exception 'exact attachment replay did not return the original transaction';
  end if;

  begin
    perform public.confirm_expense_with_media(
      10000, 'food', current_date, null, 'receipt', 'capture-media-role-test',
      array[media_ids[1]]
    );
    raise exception 'attachment subset was accepted on retry';
  exception when unique_violation then
    null;
  end;

  begin
    perform public.confirm_expense_with_media(
      10000, 'food', current_date, null, 'voice', 'capture-media-role-test', media_ids
    );
    raise exception 'changed source was accepted on retry';
  exception when unique_violation then
    null;
  end;
end;
$$;

rollback;
