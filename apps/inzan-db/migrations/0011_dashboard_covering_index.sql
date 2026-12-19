-- Covering partial index for the dashboard KPI aggregate (/v1/dashboard/summary).
-- The query only needs status_lower + is_nearly_expired for live, non-merged clients, so SQLite can answer it
-- from this narrow index without touching the wide clients_idx table rows.
CREATE INDEX IF NOT EXISTS idx_clients_idx_kpi_cover
  ON clients_idx (status_lower, is_nearly_expired)
  WHERE is_deleted = 0 AND merged_into IS NULL;
