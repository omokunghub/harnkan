-- Extra photos on any bill (hotel booking, tickets…), as many as you like. Files live in the receipts bucket
-- under {group_id}/photos/{bill_id}/…, so the storage policies already limit them to the trip's members.
create table bill_photos (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references bills on delete cascade,
  path text not null unique,
  created_by uuid not null default auth.uid() references auth.users,
  created_at timestamptz not null default now(),
  check (path like '%/photos/%')
);
create index on bill_photos (bill_id, created_at);
alter table bill_photos enable row level security;
create policy "members see bill photos" on bill_photos for select using (is_member(bill_group(bill_id)));
-- the file must sit in this bill's trip folder, and you can only add photos as yourself
create policy "members add bill photos" on bill_photos for insert with check (
  is_member(bill_group(bill_id)) and created_by = auth.uid()
  and split_part(path, '/', 1) = bill_group(bill_id)::text);
create policy "members remove bill photos" on bill_photos for delete using (is_member(bill_group(bill_id)));
