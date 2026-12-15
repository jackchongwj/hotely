import jwt from "jsonwebtoken";
import { validationResult } from "express-validator";
import { eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { users } from "../db/schema.js";
import { errorHandler } from "../helpers/error.handler.js";
import { verifyAccessToken, validateAndRefreshToken, setAccessTokenCookie } from '../services/auth.service.js';

const db = getDb();

const findAndValidateUser = async (id, email) => {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    if (!user || user.email !== email) {
        throw new Error('User no longer exists or token does not match.');
    }
    return user;
};

export const requireAuth = async (req, res, next) => {
    const { accessToken, refreshToken } = req.cookies;
    const isProduction = process.env.NODE_ENV === "production";

    if (accessToken) {
        try {
            const decodedToken = verifyAccessToken(accessToken);
            const user = await findAndValidateUser(decodedToken.id, decodedToken.email);
            req.user = { id: user.id, email: user.email, role: user.role };
            return next();
        } catch (error) {
            if (!refreshToken) {
                res.clearCookie('accessToken');
                res.clearCookie('refreshToken');
                return res.status(401).json({ error: "Authentication required, please log in." });
            }
        }
    }

    if (refreshToken) {
        try {
            const { newAccessToken, user } = await validateAndRefreshToken(refreshToken, isProduction);
            setAccessTokenCookie(res, newAccessToken, isProduction);
            req.user = { id: user.id, email: user.email, role: user.role };
            return next();
        } catch (error) {
            res.clearCookie('accessToken');
            res.clearCookie('refreshToken');
            return res.status(401).json({ error: error.message });
        }
    } else {
        return res.status(401).json({ error: "Authentication required, please log in." });
    }
};

export const requireAdminAuth = async (req, res, next) => {
    await requireAuth(req, res, async () => {
        console.log(req.user.role)
        if (req.user && req.user.role === 'Administrator') {
            return next();
        } else {
            return res.status(403).json({ error: "Admin access required." });
        }
    });
};

export const validateRegister = async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { email } = req.body;
  const [existingUser] = await db.select().from(users).where(eq(users.email, email));

  if (existingUser) {
    const error = errorHandler(422, "User with this email already exists");
    return res.status(422).json({ error });
  }

  next();
};
