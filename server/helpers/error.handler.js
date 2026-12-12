import { getDb } from '../db/client.js';
import { errorLogs } from '../db/schema.js';

const db = getDb();

export class ErrorHandler extends Error {
  constructor(statusCode = 500, message = "Internal Server Error") {
    super();
    this.statusCode = statusCode;
    this.message = message;
  }
}

const logErrorToDatabase = async (err, req) => {
  try {
    // NOTE: the original code also tried to persist `path`/`user`, but
    // those were never in the Mongoose ErrorLog schema either, so Mongoose
    // silently dropped them (strict mode). Same 3 fields ported here.
    await db.insert(errorLogs).values({
      statusCode: err.statusCode || 500,
      message: err.message || "Internal Server Error",
    });
  } catch (dbError) {
    console.error("Failed to log error to database:", dbError);
    // Optionally handle this situation, e.g., logging to an alternative storage
  }
};

export const errorHandler = async (res, err, req) => {
  try {
    await logErrorToDatabase(err, req);
    // Proceed to respond to the client as before
    res.status(err.statusCode || 500).json({
      error: {
        status: err.statusCode || 500,
        message: err.message || "Internal Server Error",
      },
    });
  } catch (error) {
    console.error("Error handling failure:", error);
    // Handle failed error handling, e.g., send a generic error response
    res.status(500).json({ error: { status: 500, message: "Internal Server Error" }});
  }
};
