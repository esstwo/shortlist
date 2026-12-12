-- Comparable specs per item: raw "Label: value" text pulled from the store page, and the
-- tidy JSON Claude makes from it (dimensions in inches, material, color, rating, extras).
alter table items add column if not exists spec_text text;
alter table items add column if not exists specs jsonb;
