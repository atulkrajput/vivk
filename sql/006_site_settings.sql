-- Site-wide settings edited in the admin panel, one JSON value per key.
-- "tracking" holds the tracking codes and the Google Search Console verification token
-- (Admin -> Tracking Codes). Until this table exists the site keeps its default GA4 tag.
-- The app also creates this table on first use of the admin page (src/lib/site-settings.ts),
-- so running this is optional. Run it against the app's database, e.g.  mysql -u USER -p DB_NAME < sql/006_site_settings.sql

CREATE TABLE IF NOT EXISTS site_settings (
  setting_key VARCHAR(100) NOT NULL PRIMARY KEY,
  setting_value MEDIUMTEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;
