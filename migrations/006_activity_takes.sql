-- Who last changed an item's status (for "What's new"), when each person last looked,
-- which items each person has opened (new dots), and Claude's saved takes on comparisons.
alter table items add column if not exists status_changed_by text;
alter table items add column if not exists status_changed_at timestamptz;

create table if not exists person_seen (
    person text primary key,
    seen_at timestamptz not null default now(),
    first_seen_at timestamptz not null default now()
);

create table if not exists item_seen (
    person text not null,
    item_id bigint not null references items (id) on delete cascade,
    seen_at timestamptz not null default now(),
    primary key (person, item_id)
);

-- One saved take per set of items (key = sorted ids, e.g. "3,9,12"). fingerprint is a hash
-- of everything Claude saw, so a changed price, note, heart or status shows "Out of date".
create table if not exists compare_takes (
    key text primary key,
    fingerprint text not null,
    take jsonb not null,
    created_by text not null,
    created_at timestamptz not null default now()
);
