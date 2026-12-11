-- Hearts (one per person per item) and a notes thread per item.
create table if not exists votes (
    item_id bigint not null references items (id) on delete cascade,
    person text not null,
    created_at timestamptz not null default now(),
    primary key (item_id, person)
);

create table if not exists comments (
    id bigserial primary key,
    item_id bigint not null references items (id) on delete cascade,
    person text not null,
    body text not null check (length(body) between 1 and 2000),
    created_at timestamptz not null default now()
);
create index if not exists comments_item on comments (item_id, created_at);
