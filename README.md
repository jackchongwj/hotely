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
- New bookings and walk-ins, with duplicate-guest detection and extend, edit, cancel and no-show actions
- Check-in and check-out with room assignment, early check-in and late check-out flags, and QR codes for reservations

**Rooms and operations**
- Room assignment board, room types and pricing, and room inventory
- Housekeeping task board and maintenance tickets with priorities, categories and assignees
- Shift schedule, staff announcements and an activity log

**Guests and money**
- Guest records with ID documents, reservation history and CSV export
- In-stay charges on a folio, invoices with payments and PDF export, and email delivery
- Reports: revenue, occupancy, RevPAR, average daily rate, booking channels and monthly summaries

**Platform**
- Administrator and staff roles, user management and hotel settings
- Real-time notifications and chat over Socket.IO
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
- Changes stay in memory and reset on reload. Chat replies are canned, and invoice PDFs and emails are not available.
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
   [`server/drizzle.config.js`](server/drizzle.config.js). For example, from `server/`: `npx drizzle-kit push`.
2. **Load sample data.** `npm run seed --prefix server` empties every table, then adds two users, 15 rooms in
   four types, ten guests and a spread of reservations, housekeeping tasks and inventory. It refuses to run with
   `NODE_ENV=production` unless you pass `--force`.
3. **Start both apps.** `npm run dev` runs the API on port 5001 and the client on <http://localhost:5173>.
   The client proxies `/api`, `/auth` and `/socket.io` to the API.

Sign in with the seeded accounts:

| Role | Email | Password |
| --- | --- | --- |
| Administrator | `admin@hotely.com` | `Admin@123` |
| Staff | `jack@hotely.com` | `Staff@123` |

These are sample credentials for local use. Change the seed before pointing the app at real data.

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
    ├── scripts/            One-off data migration from the original MongoDB version
    └── seed.js             Sample data
```

## Notes

- Hotely began as a MongoDB and Mongoose app and now runs on Postgres. `server/scripts/migrate-from-mongo.js`
  copies data across; it needs `MONGO_URL` in `server/.env`.
- Every `/api` route needs a signed-in user. Administrators alone can manage users, room types, shifts and hotel
  settings, void invoices and delete maintenance tickets. Signing in is limited to 10 attempts per 15 minutes,
  and all refresh tokens are cleared at midnight.
- There is no automated test suite yet.
