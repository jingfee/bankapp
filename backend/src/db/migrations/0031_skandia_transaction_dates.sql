-- Skandia gives no transaction date, but its entry reference starts with when the transaction was
-- made, e.g. 2026-12-31-10.15.30.123456. Re-date stored booked rows by it, as
-- `madeOn` in enable-banking/http-enable-banking-client.ts does for new ones. Dedup keys are left alone.
UPDATE `transactions`
SET `transaction_date` = substr(`entry_reference`, 1, 10),
    `date` = substr(`entry_reference`, 1, 10)
WHERE `status` = 'booked'
  AND `transaction_date` IS NULL
  AND `entry_reference` GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9].[0-9][0-9].[0-9][0-9].[0-9][0-9][0-9][0-9][0-9][0-9]'
  AND date(substr(`entry_reference`, 1, 10), '+0 days') = substr(`entry_reference`, 1, 10)
  AND substr(`entry_reference`, 1, 10) <= `booking_date`;
