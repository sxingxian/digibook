-- Comics (CBZ), Kindle books without DRM (MOBI, AZW3) and FictionBook files, next to EPUB and PDF.
alter table books drop constraint books_format_check;
alter table books add constraint books_format_check check (format in ('epub', 'pdf', 'cbz', 'mobi', 'azw3', 'fb2'));

-- A book's series and its place in it (1, 2, 2.5), and where the reader has put it. No reading_status: it follows
-- from how far they have read.
alter table books
  add column series text check (series is null or length(series) between 1 and 200),
  add column series_index real check (series_index is null or (series_index >= 0 and series_index <= 100000)),
  add column reading_status text check (reading_status is null or reading_status in ('to_read', 'reading', 'finished'));
