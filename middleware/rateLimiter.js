import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import jwt from "jsonwebtoken";
import logger from "../utils/logger.js";

const isDevelopment = process.env.NODE_ENV === "development";

/**
 * Key generator: authenticated users → userId, anonymous → IPv6-safe IP
 */
const userOrIpKey = (req) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      if (decoded?.id) return `user:${decoded.id}`;
    }
    if (req.cookies?.token) {
      const decoded = jwt.verify(req.cookies.token, process.env.JWT_SECRET);
      if (decoded?.id) return `user:${decoded.id}`;
    }
  } catch {
    // Invalid/expired token — fall through to IP
  }
  // Use the official helper so IPv6 addresses are handled correctly
  return ipKeyGenerator(req);
};

const generalLimiter = rateLimit({
  skip: () => isDevelopment,
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 200,
  keyGenerator: userOrIpKey,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    const key = userOrIpKey(req);
    logger.warn(`Rate limit exceeded for ${key}`);
    res.status(429).json({
      success: false,
      message: "Too many requests, please try again later.",
      retryAfter: req.rateLimit.resetTime,
    });
  },
});

// Auth limiter — IP-based only (brute force protection)
export const authLimiter = rateLimit({
  skip: () => isDevelopment,
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => ipKeyGenerator(req),
  skipSuccessfulRequests: true,
  message: {
    success: false,
    message: "Too many login attempts, please try again after 15 minutes.",
  },
});

// Upload limiter — per user
export const uploadLimiter = rateLimit({
  skip: () => isDevelopment,
  windowMs: 60 * 60 * 1000,
  max: 30,
  keyGenerator: userOrIpKey,
  message: {
    success: false,
    message: "Upload limit reached. Please try again later.",
  },
});

// Quiz generation limiter — per user
export const quizGenerationLimiter = rateLimit({
  skip: () => isDevelopment,
  windowMs: 60 * 60 * 1000,
  max: 15,
  keyGenerator: userOrIpKey,
  message: {
    success: false,
    message: "Quiz generation limit reached. Please try again later.",
  },
});

// AI explanation limiter — per user
export const explanationLimiter = rateLimit({
  skip: () => isDevelopment,
  windowMs: 60 * 60 * 1000,
  max: 50,
  keyGenerator: userOrIpKey,
  message: {
    success: false,
    message: "Explanation limit reached. Please try again later.",
  },
});

export default generalLimiter;
