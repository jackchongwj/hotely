# Progress

## Audit findings (2026-12-22, dev DB)
- Data consistent: day counts, invoice maths, payment sums, room/reservation links, flag combinations.
- Stale seed: dates are fixed in May/June, so 3 "checked in" stays are months overdue, 4 confirmed bookings never
  arrived, 6 housekeeping tasks overdue. Room 202 is Occupied with no reservation.
- Logging gap: only 5 call sites log; activity_logs has 1 row.
- Wording: /rooms/maintenance tab title is just "Hotel Admin"; Reservation List says "Days", others "Nights";
  billing says Check-in/Check-out, reservations say Arrival/Departure; availability prices show `$` but invoices use RM.

## Slices
- [x] 1 action log  - [x] 2 approvals (server)  - [x] 3 client  - [x] 4 wording  - [x] 5 seed
