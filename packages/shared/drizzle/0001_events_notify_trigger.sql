-- Fan out every outbox row to listeners. NOTIFY is delivered on commit, so
-- rolled-back writes never produce events. Payload stays tiny (id|type|ref)
-- to stay far under the 8000-byte NOTIFY limit; listeners hydrate from tables.
CREATE OR REPLACE FUNCTION radar_notify_event() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('radar_events', NEW.id::text || '|' || NEW.type || '|' || NEW.ref_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS events_notify ON events;
--> statement-breakpoint
CREATE TRIGGER events_notify AFTER INSERT ON events FOR EACH ROW EXECUTE FUNCTION radar_notify_event();
