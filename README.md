# Hotely: Hotel Front-Office Management

A full-stack system for running a hotel front desk: reservations and a booking calendar, check-in and
check-out (with QR codes), room assignment, housekeeping and maintenance, guest records, invoices with
payments and PDF export, and revenue analytics. Staff sign in with role-based access, get live
notifications, and can chat in real time.

![Hotely dashboard in dark mode with occupancy, revenue, check-ins and recent reservations](docs/dashboard.webp)

**Try it without installing anything:**
[open the demo in StackBlitz](https://stackblitz.com/github/jackchongwj/hotely/tree/main/client?startScript=start:demo&view=preview).
It runs the real UI against sample data in your browser (details [below](#try-it-without-a-backend)).

## Features

**Front desk**
- Reservation list with search and status filters, plus a calendar view of every room
- One New Booking page for advance bookings and walk-ins (a walk-in is booked and checked in at once), with duplicate-guest detection and extend, edit, cancel and no-show actions
- Check-in and check-out with room assignment, early check-in and late check-out flags, and QR codes for reservations

**Rooms and operations**
- Room assignment board, room types and pricing, and room inventory
- Housekeeping and Maintenance are separate pages under Room. Housekeeping has a board and a sortable, filterable table of tasks with overdue highlighting; Maintenance holds repair tickets with priorities, categories and assignees
- Shift schedule, staff announcements and an activity log

**Guests and money**
- Guest records with ID documents, reservation history and CSV export
- Each night of a stay keeps the price it was booked at, so changing a room price never changes a booking that already exists. Revenue is counted on the night it is earned (the guest has checked in and the night has come)
- Rate plans (best available, corporate, bed and breakfast) with seasonal and weekday rates, extra adult prices and stay restrictions (minimum or maximum nights, closed, no arrivals, no departures); packages such as breakfast posted as invoice lines. The booking form quotes live, and a price calendar shows every room type's price day by day under any plan (the seed adds a year-end peak, school holidays, low season, weekend uplift and a long-stay plan). Administrators manage room types, rate plans and packages under Settings > Room Rates
- Night audit: the hotel works to a business date, which only the night audit moves on. It runs by itself once 03:00 hotel time has passed (`NIGHT_AUDIT_TIME`, `NIGHT_AUDIT_AUTO=off` to turn it off), catching up any missed days at start-up, and an administrator can run it by hand under Finance > Night Audit for any day that has ended. Before closing it lists arrivals not checked in (tick any to mark as no-shows on a manual run), stays past their departure and rooms marked Occupied with nobody in them; it keeps the day's occupancy, ADR, RevPAR, room revenue and payments in a history, and brings open invoices of guests in the house up to date. Dashboard, arrivals and revenue follow the business date
- Companies and travel agents: accounts the hotel bills later, under Finance > Companies. Everyone can look them up; administrators add, edit and delete them (a company with stays on record can only be switched off). Each has payment terms, an optional credit limit, a default rate plan and, for agents, a commission. Pick one when booking (or from the reservation edit) to bill the stay to it; its default rate plan is chosen for you. Each company can also have a standing rule for who pays what (the room, and each charge category, to the company or the guest), a company account that shows what it owes, what is overdue and how much of its credit limit is used, and one bank transfer can pay several invoices (oldest first). Finance > Companies > Account prints a statement of account (PDF) and emails it to the billing email; Reports > Receivables shows what every company owes by how late it is (not yet due, 1-30, 31-60, 61-90, over 90 days).
- Cards on file per guest (brand, last 4 digits, expiry and name only; the full number and security code are never accepted or stored)
- A Booking Platforms page under Finance: what Booking.com and Agoda still owe the hotel, with payouts ticked off as they reach the bank
- Split billing: a stay has a guest window and, when it is booked to a company, a company window. The room block and each folio charge can be sent to either, and a charge can be split between them. Each window has its own invoice. Only the guest's window holds up check-out. Moving, splitting and removing windows need administrator approval for other staff.
- Group (master) folios: a company can have several named group folios (Finance > Companies > Group folios). Stays booked to that company can send their room and extras to one, and it gets a single invoice for all of them, taxed per stay. A company invoice is billed to the company (PDF, and Send goes to its billing email); it has no online pay link, and staff record the transfer when it arrives.
- In-stay charges on a folio, invoices with payments and PDF export, and email delivery
- Reports: revenue, occupancy, RevPAR, average daily rate, booking channels and monthly summaries

**Platform**
- Administrator and staff roles, user management and hotel settings
- Real-time notifications over Socket.IO
- Team chat with unread badges: a shared channel, direct messages and named staff groups
- Light and dark themes

## Screenshots

| | |
| --- | --- |
| ![Reservation list with status badges, search and filters](docs/reservations.webp) | ![Booking calendar showing reservations across every room](docs/calendar.webp) |
| ![Room assignment board with vacant, occupied and maintenance rooms](docs/rooms.webp) | ![Housekeeping board with pending, in progress and completed tasks](docs/housekeeping.webp) |
| ![Maintenance tickets with priority and status](docs/maintenance.webp) | ![Reports with revenue and occupancy charts](docs/reports.webp) |

## Tech stack

| Layer | Stack |
| --- | --- |
| Client | React 18, TypeScript, Vite, React Router, Tailwind CSS, Recharts, Lucide icons, `socket.io-client` |
| API | Node.js (ES modules), Express 4, Socket.IO, Zod and express-validator for input checks |
| Data | PostgreSQL (hosted on Supabase) through Drizzle ORM and the `postgres` driver |
| Auth | bcrypt password hashing, short-lived JWT access tokens plus server-side refresh tokens in httpOnly cookies, login rate limiting, Helmet |
| Jobs and files | `node-cron` (a nightly session sweep), PDFKit for invoices, Multer for guest documents |
| Email | Resend, with SMTP through Nodemailer as a fallback |

## Try it without a backend

The client has a **demo mode** that replaces the API and the Socket.IO connection with an in-browser mock,
so the whole UI runs as static files:

```bash
cd client
npm install
npm run start:demo        # signs in as admin@hotely.com / Admin@123
```

- The mock lives in [`client/src/demo`](client/src/demo) and mirrors the endpoints in `server/controllers`.
- Its data comes from the seed script (plus a few extra tickets, shifts and announcements), with every date shifted so it is centred on today.
- Changes stay in memory and reset on reload. Chat replies are canned (a couple of conversations start unread so you can see the badge), and invoice PDFs and emails are not available.
- `npm run build:demo` makes a static build. The demo code is not part of the normal `npm run build`.

## Run it locally

You need a current Node.js LTS release and a PostgreSQL database (a free Supabase project works).

```bash
git clone https://github.com/jackchongwj/hotely.git
cd hotely
npm run install:all                      # root, server and client dependencies

cp server/.env.example server/.env       # then set DATABASE_URL and JWT_SECRET
```

1. **Create the tables.** The schema is in [`server/db/schema.js`](server/db/schema.js) and the Drizzle config is
   [`server/drizzle.config.js`](server/drizzle.config.js). From `server/`, run `npm run db:push`. It pushes the schema and then turns on row-level security for every table, which Supabase needs so the public API can't read your data (`drizzle-kit push` alone leaves new tables open). `npm run db:secure` does just the second part.
2. **Load sample data.** `npm run seed --prefix server` empties every table, then adds two users, 15 rooms in
   four types, ten guests and a spread of reservations, housekeeping tasks and inventory. It also adds four companies (one switched off, one travel agent), bills seven past stays to them (one group folio, two part payments) so the receivables report has debts of different ages, and books three coming stays to companies. It refuses to run with
   `NODE_ENV=production` unless you pass `--force`.
3. **Start both apps.** `npm run dev` runs the API on port 5001 and the client on <http://localhost:5173>.
   The client proxies `/api`, `/auth` and `/socket.io` to the API.

Sign in with the seeded accounts:

| Role | Email | Password |
| --- | --- | --- |
| Administrator | `admin@hotely.com` | `Admin@123` |
| Staff | `jack@hotely.com` | `Staff@123` |

These are sample credentials for local use. Change the seed before pointing the app at real data.

## Payments

Every channel is built and tested; the online ones switch on when you add their keys, with no code changes.

- **Pay Now (guest at the counter) vs Send pay link (guest away).** They are separate buttons on the invoice.
  *Pay Now* opens the Process Payment page and starts a gateway checkout for the amount, shown as a QR
  code for the guest's phone (cards, Apple Pay, Google Pay, FPX online banking). The payment records itself when the
  gateway confirms it. Cash, bank transfers and anything charged on a separate card terminal are logged by hand
  (brand, last four digits and approval code for terminals).
- **Receipts.** A photo or PDF (up to 5 MB) can be attached to any payment, at the time or later. Files are checked by
  content, not name, and are only served to signed-in staff. Only administrators can remove one. Refunds are recorded against the payment they return, with a
  reason, and the invoice totals are always rebuilt from that ledger. Payments and refunds by non-administrators wait
  for approval.
- **Card holds.** Pre-authorisations and incidental holds are recorded against the stay, then released or captured (all
  or part) onto the invoice.
- **Pay by link.** *Send pay link* emails the guest a link to a page that needs no sign-in. The guest picks a gateway:
  **Billplz** (FPX and Malaysian wallets, ringgit only) or **Stripe** (cards, any currency). The gateway reports the
  result to `/api/webhooks/billplz` or `/api/webhooks/stripe`, which are checked by signature and recorded once even if
  the gateway sends them twice. Hotel Settings → Online Payments shows what is connected, what is still missing and the
  webhook address to give each gateway. Set `PAYMENTS_SANDBOX=1` to try the whole flow with a test gateway.
- **Payment emails.** Guests get a receipt for every desk or online payment (deposits are labelled as such, with the
  refund rule), the pay link with the stay and expiry, a refund notice saying where the money goes and how long it
  takes, and, when a deposit was involved, a cancellation notice saying whether it was refunded or kept. Money a
  booking platform collected is not receipted. Mail goes out through Resend (or SMTP); a failed send is logged as
  `[email] … was not sent`. Hotel Settings → *Business Email* is where the hotel sets this up like a production site:
  the **sender name and address** guests see (stored in the database; `FROM_EMAIL` is only the fallback, and the address
  must be on a domain verified with the mail service), a **test email**, and every **email template**. The nine built-in
  emails (booking confirmation, check-in, check-out, invoice, pay link, pay link reminder, receipt, refund, cancellation)
  can be reworded, switched off, or reset to the default; they cannot be deleted. Staff can also **add custom templates**
  and send one to a guest from the reservation (*Email the guest*). A template is a subject and a plain-text message with
  `{{placeholders}}` such as `{{guest.firstName}}` or `{{payment.amount}}`; a placeholder on its own line, such as
  `{{details}}`, drops in a ready-made section. The app wraps the message in the hotel's branded layout, escapes every
  substituted value, rejects placeholders an email cannot use, and shows a live preview. API keys stay in the server
  environment and are never stored or shown. A pay link that was emailed and is still unpaid gets one reminder when it is within
  `PAY_LINK_REMINDER_HOURS` (default 24, 0 = off) of expiring; the check runs hourly. Mail to reserved example addresses
  (`@example.com`, `.test`) is skipped, so seed data never reaches the mail service. `HOTEL_TIMEZONE` (default `Asia/Kuala_Lumpur`) sets the times shown.
- **Booking.com and Agoda.** A stay booked through either can be marked *Prepaid by the platform* on the Process Payment
  page (with the platform's booking reference). No money is taken at the desk: the amount is listed under *Owed by
  booking platforms* on the Billing page until an administrator marks the payout received, with the bank reference.
  Hotel Settings → *Booking Platforms* shows whether each platform is linked and what is still to set. Once linked, a
  platform's bookings are imported automatically (guest, reservation, invoice and the prepayment). A booking with an
  unknown room type or no room left is kept as a visible error, and a change made on the platform is held for review.
  Bookings arrive as JSON at `/api/channels/<platform>/bookings` with a shared secret; mapping a platform's own feed to
  that shape is the part that needs the platform's partner access.
- **Deposits.** Choose a percentage of the room charge or a fixed amount per booking (never more than the room), and a
  refund cut-off, in Hotel Settings. Staff see the deposit due on the invoice and can
  take it at the desk or by link. Cancelling at least that many days before arrival refunds a desk deposit in the
  ledger; later cancellations keep it. A deposit paid online is flagged so someone returns it from the gateway's own
  dashboard.
- **Going live.** Billplz needs a merchant account (the sandbox is free); Stripe works with test keys straight away.
  Keys live only in `server/.env`, and are never sent to the browser.

## Team chat

The chat bubble at the bottom right opens a panel with an **All staff** channel, **groups**, and a direct-message
channel for each colleague, with online status and search. Messages travel over Socket.IO and are stored in the
`messages` table.

- **Groups.** Any signed-in staff member can press **+** next to *Groups*, name the group (up to 40 characters, for
  example *Human Resources*, *Front Desk* or *Managers*) and pick the people in it. Only members can read or write in
  it. The person who made the group can rename it and add or remove people from the **Group details** panel (the
  info button in the conversation header). Anyone can leave; if the owner leaves, the longest-standing member takes
  over, and a group with no members is deleted along with its messages.

- **Unread badge.** The bubble shows how many *conversations* have new messages, not how many messages. Inside the
  panel, conversations with unread messages are bold with a count, and the header shows "N new".
- **What counts as unread.** Messages from other people that arrived after you last read that conversation. Your own
  messages never count, and the conversation you are looking at is read as soon as a message lands in it.
- **Read state lives on the server** (`chat_reads`, one row per person and conversation), so the badge is right after
  a refresh or on another device. A conversation you have never opened counts from the day your account was created.
- **Direct messages and groups** are delivered to the recipient(s) even if they have not opened the conversation yet.

Socket events: the client sends `chat:send`, `chat:history`, `chat:read` and the group requests `chat:group:create`,
`chat:group:update` and `chat:group:leave` (each answers through an acknowledgement callback with `{ ok, group }` or
`{ ok: false, error }`). The server sends `chat:message`, `chat:history`, `chat:unread` (counts per conversation) and
`chat:groups` (your groups and their members). Both lists are sent when a socket connects. Group conversations use
the channel `grp_<group id>`; the tables are `chat_groups`, `chat_group_members` and `chat_reads`.

## Project structure

```
hotely/
├── client/                 React app (Vite)
│   └── src/
│       ├── components/     Pages and UI by area: booking, rooms, guests, billing, reports, staff, chat
│       ├── services/api.ts Typed API client used by every page
│       ├── context/        Auth, socket and theme providers
│       └── demo/           In-browser mock API for demo mode
└── server/                 Express API
    ├── routes/             /auth and /api route tables
    ├── controllers/        One file per feature: reservations, rooms, guests, invoices, analytics, ...
    ├── middleware/         Auth, validation, uploads, errors
    ├── services/           Tokens, email, notifications, sockets
    ├── db/                 Drizzle schema, client and sequences
    └── seed.js             Sample data
```

## Notes

- Every `/api` route needs a signed-in user. Administrators alone can manage users, room types, shifts and hotel
  settings, void invoices and delete maintenance tickets. Signing in is limited to 10 attempts per 15 minutes,
  and all refresh tokens are cleared at midnight.
- The client keeps data that many pages reuse (guests, room types, staff list, hotel settings, reports, dashboard
  figures, the room rack and calendar) for a short time, from 15 seconds for room status up to 5 minutes for reports
  and settings, so moving between pages does not refetch it. Any change you save, and signing in or out, empties
  that cache, so your own edits show up straight away; other people's changes can take up to the cache time to
  appear. The lifetimes are the `TTL` table in `client/src/services/api.ts`.
- **Rate limits.** Signing in is limited to 10 attempts per 15 minutes per address, and `/auth/register` and
  `/auth/refresh` to 30. Every `/api` route allows 300 requests a minute per signed-in person (per address when not
  signed in), and exports, invoice PDFs and document uploads allow 20 a minute (`API_RATE_LIMIT_MAX` and
  `HEAVY_RATE_LIMIT_MAX` change them). Over the limit the API answers `429` with a message and a `Retry-After`
  header. In chat, each person can send 20 messages per 10 seconds (up to 500 characters each) and make 20 group
  changes a minute.
- **Behind a proxy.** Set `TRUST_PROXY` to the number of proxies in front of the server (usually `1`), otherwise every
  visitor looks like the proxy and the sign-in limit applies to everyone at once. Leave it empty for direct
  connections: trusting a forwarded address that no proxy set would let anyone fake their address.
- `npm test --prefix server` runs a few API tests against `DATABASE_URL`, so point it at a development database. They
  remove the rows they create. The suite is about 530 tests and takes a few minutes. The tests work to the hotel's business
  date, not the calendar, so they pass at any time of day; the seasonal-rate test reads its year from the seeded rates.
- Only administrators can create accounts through `/auth/register`, and uploaded guest documents need a signed-in user.
