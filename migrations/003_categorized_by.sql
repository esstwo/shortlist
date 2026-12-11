-- Who set an item's category/room: 'ai' (Claude) or 'manual' (a person). AI never overrides manual.
alter table items add column if not exists categorized_by text
    check (categorized_by in ('ai', 'manual'));
