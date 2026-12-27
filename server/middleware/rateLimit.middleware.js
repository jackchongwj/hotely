import jwt from 'jsonwebtoken';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

// Signed-in people are counted individually, so one busy desk cannot lock out the rest of the hotel.
// Anything we cannot verify (no cookie, expired or forged token) falls back to the caller's address.
const keyForRequest = (req) => {
  const token = req.cookies?.accessToken;
  if (token) {
    try {
      const { id } = jwt.verify(token, process.env.JWT_SECRET);
      if (id) return `user:${id}`;
    } catch { /* fall through to the address */ }
  }
  return ipKeyGenerator(req.ip);
};

// Limits are read when a request arrives, not when this file loads, because the environment file
// is applied after imports run.
const fromEnv = (name, fallback) => () => Number(process.env[name]) || fallback;

const limiter = (limit, windowMs = 60_000) => rateLimit({
  windowMs,
  limit,
  keyGenerator: keyForRequest,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many requests, please slow down and try again in a moment.' },
});

/** Everything under /api: 300 requests a minute per person (API_RATE_LIMIT_MAX). */
export const apiLimiter = limiter(fromEnv('API_RATE_LIMIT_MAX', 300));

/** The guest pay page and its checkout calls need no sign-in, so they are limited per address: 30 a minute. */
export const publicLimiter = limiter(fromEnv('PUBLIC_RATE_LIMIT_MAX', 30));

/** Exports, invoice PDFs and file uploads are expensive: 20 a minute per person (HEAVY_RATE_LIMIT_MAX). */
export const heavyLimiter = limiter(fromEnv('HEAVY_RATE_LIMIT_MAX', 20));

/** `TRUST_PROXY` as Express expects it: a hop count, a list of addresses, or off. */
export const parseTrustProxy = (value) => {
  const text = String(value ?? '').trim();
  if (!text || text === 'false') return false;
  if (text === 'true') return true;
  if (/^\d+$/.test(text)) return Number(text);
  return text;
};
