-- Superior Niko may see what the reader sees here, their highlights and notes included, for links made with a code that
-- said so. Links from before this keep to titles and how far.
alter table niko_links add column everything boolean not null default false;
