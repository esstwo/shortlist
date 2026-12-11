-- Rooms (editable list) and a two-level category tree, plus the items themselves.
create table if not exists rooms (
    id serial primary key,
    name text not null unique,
    sort_order int not null default 0
);

insert into rooms (name, sort_order) values
    ('Living room', 10), ('Dining room', 20), ('Kitchen', 30),
    ('Master bedroom', 40), ('Guest bedroom', 50), ('Office', 60),
    ('Bathrooms', 70), ('Patio / Outdoor', 80), ('Garage', 90),
    ('Whole house', 100)
on conflict (name) do nothing;

-- parent_id null = top-level category (e.g. Furniture); otherwise a subcategory (e.g. Couch).
create table if not exists categories (
    id serial primary key,
    name text not null,
    parent_id int references categories (id) on delete cascade,
    created_at timestamptz not null default now()
);
create unique index if not exists categories_unique_name
    on categories (coalesce(parent_id, 0), lower(name));

create table if not exists items (
    id bigserial primary key,
    url text not null,
    canonical_url text not null unique,
    store text,
    title text,
    image_url text,
    price numeric(12, 2),
    currency text default 'USD',
    description text,
    category_id int references categories (id) on delete set null,
    room_id int references rooms (id) on delete set null,
    status text not null default 'considering'
        check (status in ('considering', 'shortlisted', 'purchased', 'rejected')),
    fetch_status text not null default 'pending'
        check (fetch_status in ('pending', 'ok', 'partial', 'blocked')),
    added_by text not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists items_created_at on items (created_at desc);
