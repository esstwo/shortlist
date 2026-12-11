-- Failed login attempts, used to rate-limit password guessing per IP.
create table if not exists login_attempts (
    id bigserial primary key,
    ip text not null,
    attempted_at timestamptz not null default now()
);
create index if not exists login_attempts_ip_time on login_attempts (ip, attempted_at);
