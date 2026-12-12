import jwt from "jsonwebtoken";
import crypto from "crypto";
import { eq, gt, and } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { refreshTokens, users } from "../db/schema.js";

const db = getDb();

export const verifyAccessToken = (accessToken) => {
    try {
        return jwt.verify(accessToken, process.env.JWT_SECRET);
    } catch (error) {
        throw new Error('Access Token is invalid');
    }
};

export const validateAndRefreshToken = async (refreshToken, isProduction) => {
    const [row] = await db.select({
        id: refreshTokens.id, expires: refreshTokens.expires,
        userId: users.id, userEmail: users.email, userRole: users.role,
    }).from(refreshTokens)
      .leftJoin(users, eq(refreshTokens.userId, users.id))
      .where(and(eq(refreshTokens.token, refreshToken), gt(refreshTokens.expires, new Date())));

    if (!row || !row.userId) {
        throw new Error('Invalid refresh token or no associated user.');
    }

    // Extend refresh token expiration
    await db.update(refreshTokens).set({ expires: new Date(Date.now() + 8 * 60 * 60 * 1000) }).where(eq(refreshTokens.id, row.id));

    const newAccessToken = jwt.sign({
        id: row.userId,
        email: row.userEmail
    }, process.env.JWT_SECRET, { expiresIn: "30m" });

    return { newAccessToken, user: { id: row.userId, email: row.userEmail, role: row.userRole } };
};

export const setAccessTokenCookie = (res, accessToken, isProduction) => {
    res.cookie('accessToken', accessToken, {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "strict" : "lax"
    });
};

export const setTokenCookies = (res, accessToken, refreshToken) => {
    const isProduction = process.env.NODE_ENV === "production";

    let cookieOptions = {
      httpOnly: true, // Prevents client-side JS from reading the cookie
      secure: isProduction, // Ensures cookie is sent over HTTPS
      sameSite: isProduction ? "strict" : "lax", // Adjust based on environment
    };

    if (!isProduction) {
      cookieOptions = { ...cookieOptions, secure: false, sameSite: "lax" };
    }

    res.cookie("accessToken", accessToken, { ...cookieOptions, maxAge: 30 * 60 * 1000 }); // 30 minutes
    res.cookie("refreshToken", refreshToken, { ...cookieOptions, maxAge: 8 * 60 * 60 * 1000 }); // 8 hours
  };

export const generateTokens = async (user) => {
    const accessToken = jwt.sign(
        { id: user.id, email: user.email },
        process.env.JWT_SECRET,
        { expiresIn: "30m" }
    );

    const refreshToken = crypto.randomBytes(64).toString('hex');
    const expiresIn = new Date(Date.now() + 8 * 60 * 60 * 1000); // Refresh token expiry 8 hours from now

    // Save or update the refresh token in the database
    const [existing] = await db.select().from(refreshTokens).where(eq(refreshTokens.userId, user.id));
    if (existing) {
        await db.update(refreshTokens).set({ token: refreshToken, expires: expiresIn }).where(eq(refreshTokens.id, existing.id));
    } else {
        await db.insert(refreshTokens).values({ userId: user.id, token: refreshToken, expires: expiresIn });
    }

    return { accessToken, refreshToken };
};
