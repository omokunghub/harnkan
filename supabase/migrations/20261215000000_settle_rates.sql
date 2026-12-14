-- Close a trip in one currency at hand-entered rates: settle_rates[cur] = value of 1 `cur` in settle_currency.
-- Both null = not locked (balances per currency, "≈" estimates from today's rate).
alter table groups
  add column settle_currency text check (settle_currency ~ '^[A-Z]{3}$'),
  add column settle_rates jsonb check (settle_rates is null or jsonb_typeof(settle_rates) = 'object'),
  add constraint settle_lock_whole check ((settle_currency is null) = (settle_rates is null));
grant update (settle_currency, settle_rates) on groups to authenticated;

-- Changing the rate moves everyone's balance, so it goes in the group log.
create function log_settle_rates() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.settle_currency is distinct from old.settle_currency or new.settle_rates is distinct from old.settle_rates then
    insert into activity (group_id, action, detail)
    values (new.id, 'rate_lock', jsonb_build_object('currency', new.settle_currency, 'rates', new.settle_rates));
  end if;
  return new;
end $$;
create trigger log_settle_rates after update on groups for each row execute function log_settle_rates();
