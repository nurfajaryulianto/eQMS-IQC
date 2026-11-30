-- ============================================================
-- migration_subcont_realtime_sync.sql
-- Mengaktifkan Supabase Realtime (postgres_changes) untuk tabel
-- subcont_inspections dan style_models agar perubahan data
-- langsung muncul real-time di halaman Inspection Result.
-- Jalankan di: Supabase Dashboard -> SQL Editor -> Run
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'subcont_inspections'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.subcont_inspections;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'style_models'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.style_models;
  END IF;
END $$;
