-- Remove the daira (district) column permanently.
-- The ordering form now collects only the wilaya and the commune; the daira is no longer stored anywhere.

ALTER TABLE orders DROP COLUMN daira;
