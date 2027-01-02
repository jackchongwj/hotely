import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import cron from 'node-cron';
import connectDB, { isConnected } from './config/db.js';
import { initSocket } from './socket.js';
import { setIO } from './services/socket.service.js';
import { getDb, closeDb } from './db/client.js';
import { refreshTokens } from './db/schema.js';
import { reminderHours, sendDueReminders } from './services/paymentLinks.service.js';
import { backfillNights } from './db/backfillNights.js';

import authRoutes from './routes/auth.routes.js';
import clientRoutes from './routes/client.routes.js';
import { requireAuth } from './middleware/auth.middleware.js';
import { auditTrail } from './middleware/audit.middleware.js';
import { apiLimiter, parseTrustProxy } from './middleware/rateLimit.middleware.js';
import { runDueAudits, auditCutoff } from './services/nightAudit.service.js';
import { extendSeasonalRates } from './db/seasonalRates.js';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
// Behind a reverse proxy or load balancer every request seems to come from the proxy. Set TRUST_PROXY to the
// number of proxies in front of the server (usually 1) so rate limits and logs see the real client address.
// Leave it unset when clients connect directly: trusting a forwarded address that nothing set lets anyone fake one.
app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
// The raw bytes are kept because Stripe signs the exact body it sends.
app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(helmet());
app.use(morgan('common'));
app.use(auditTrail);
const ALLOWED_ORIGINS = ['http://localhost:3000', 'http://localhost:5173', 'http://localhost:5174'];

app.use(cors({ origin: ALLOWED_ORIGINS, credentials: true }));

// Health check — no auth required, used by load balancers and uptime monitors
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    uptime:  Math.floor(process.uptime()),
    db:      isConnected() ? 'connected' : 'disconnected',
    timestamp: new Date().toISOString(),
  });
});

app.use('/auth', authRoutes);
app.use('/api', apiLimiter, clientRoutes);
app.use('/uploads', requireAuth, express.static(path.join(__dirname, 'uploads')));

app.use((req, res, next) => {
  console.log(`Incoming request: ${req.method} ${req.path}`);
  next();
});

const PORT = process.env.PORT || 9000;

connectDB().then(() => {
  const server = app.listen(PORT, () => console.log(`Server started on port ${PORT}`));

  // Bookings made before nightly rates were stored get them once; after that this finds nothing to do.
  backfillNights(getDb())
    .then((r) => { if (r.reservations) console.log(`Nightly rates filled in for ${r.reservations} existing bookings (${r.nights} nights)`); })
    .catch((err) => console.error('Could not fill in nightly rates (has `npm run db:push` been run?):', err.message));

  const io = new Server(server, {
    pingTimeout: 60000,
    cors: {
      origin: ALLOWED_ORIGINS,
      credentials: true,
    },
  });

  setIO(io);
  initSocket(io);

  // Graceful shutdown — drain in-flight requests, then close DB
  const shutdown = (signal) => {
    console.log(`[${signal}] Graceful shutdown…`);
    server.close(async () => {
      await closeDb();
      console.log('DB connection closed. Exiting.');
      process.exit(0);
    });
    // Force exit if shutdown takes > 10s
    setTimeout(() => { console.error('Forced exit after timeout'); process.exit(1); }, 10000);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));

  // Pay link reminders: hourly, for links about to expire (PAY_LINK_REMINDER_HOURS, default 24; 0 turns it off)
  if (reminderHours() > 0) {
    cron.schedule('15 * * * *', async () => {
      try {
        const { sent } = await sendDueReminders();
        if (sent) console.log(`[cron] Pay link reminders sent: ${sent}`);
      } catch (err) {
        console.error('[cron] Pay link reminders failed:', err);
      }
    });
  }

  // Seasonal prices are laid out a year at a time; this keeps them ahead of the calendar (at start-up, then daily).
  // It adds only years that have no rates yet, so it never changes a price someone has set.
  if (process.env.SEASONS_AUTO !== 'off') {
    const extendSeasons = async () => {
      try {
        const { added } = await extendSeasonalRates(getDb());
        if (added) console.log(`[cron] Seasonal rates extended: ${added} rows`);
      } catch (err) {
        console.error('[cron] Extending seasonal rates failed:', err);
      }
    };
    cron.schedule('30 1 * * *', extendSeasons, { timezone: process.env.HOTEL_TIMEZONE || 'Asia/Kuala_Lumpur' });
    extendSeasons();
  }

  // Night audit: closes the business date once the cut-off (NIGHT_AUDIT_TIME, default 03:00 hotel time) has passed.
  // It checks at that minute every hour, so a failure is retried an hour later, and once at start-up for a server that was off overnight.
  // NIGHT_AUDIT_AUTO=off leaves it to the administrator's manual run.
  if (process.env.NIGHT_AUDIT_AUTO !== 'off') {
    const sweep = async () => {
      try {
        const closed = await runDueAudits();
        if (closed.length) console.log(`[cron] Night audit closed: ${closed.join(', ')}`);
      } catch (err) {
        console.error('[cron] Night audit failed:', err);
      }
    };
    cron.schedule(`${auditCutoff().minute} * * * *`, sweep, { timezone: process.env.HOTEL_TIMEZONE || 'Asia/Kuala_Lumpur' });
    sweep();
  }

  // Midnight session sweep — force all users to re-authenticate each day
  cron.schedule('0 0 * * *', async () => {
    try {
      const result = await getDb().delete(refreshTokens).returning();
      console.log(`[cron] Midnight session sweep: ${result.length} session(s) cleared.`);
    } catch (err) {
      console.error('[cron] Session sweep failed:', err);
    }
  }, { timezone: process.env.TZ || 'Asia/Kuala_Lumpur' });

}).catch(error => {
  console.error('Failed to start the server:', error);
});
