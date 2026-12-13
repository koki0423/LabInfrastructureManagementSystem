USE lims_v2;

ALTER TABLE assets_master
  ADD COLUMN university_asset_number varchar(64) COLLATE utf8mb4_0900_bin DEFAULT NULL AFTER management_number,
  ADD UNIQUE KEY ux_am_university_asset_number (university_asset_number);
