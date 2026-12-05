-- Time printed on the receipt (local wall clock, no time zone), next to spent_on. Null = not printed / not entered.
alter table bills add column spent_time time;
