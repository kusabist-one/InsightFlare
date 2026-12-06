-- The app (Kusabist Insight) site this host belongs to. People who may see that
-- site in the app may see this host's heatmaps. NULL: administrators only.
ALTER TABLE sites ADD COLUMN site_id TEXT;
