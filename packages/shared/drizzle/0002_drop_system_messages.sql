-- Discord system messages (member joins, pins) were stored as empty rows
-- before ingest started skipping them. Real messages always have text or an
-- "[attachment: ...]" placeholder, so empty content means a system message.
DELETE FROM messages WHERE content = '' AND analysis_status = 'skipped';
