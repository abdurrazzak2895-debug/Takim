-- First 20 Takamol Center searches are paid too (2026-12-20):
-- revoke the unpaid initial quota granted by 0036. Rows that
-- already paid for a reset (reset_count > 0) keep their count.
UPDATE centre_search_quotas
SET searches_left = 0
WHERE reset_count = 0;
