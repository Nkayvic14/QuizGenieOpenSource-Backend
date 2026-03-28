import Redis from "ioredis";
import logger from "../utils/logger.js";

const REDIS_ENABLED = process.env.REDIS_ENABLED !== "false";
const MAX_RETRIES = 5; // Stop after 5 attempts instead of retrying forever

const redisConfig = {
  host: process.env.REDIS_HOST || "localhost",
  port: process.env.REDIS_PORT || 6379,
  password: process.env.REDIS_PASSWORD || undefined,
  tls: process.env.REDIS_TLS === "true" ? {} : undefined,
  retryStrategy: (times) => {
    if (times >= MAX_RETRIES) {
      logger.warn(`⚠️ Redis unavailable after ${MAX_RETRIES} attempts. Running without Redis.`);
      return null; // null = stop retrying
    }
    const delay = Math.min(times * 50, 2000);
    logger.warn(`Redis connection attempt ${times}, retrying in ${delay}ms`);
    return delay;
  },
  maxRetriesPerRequest: null, // Don't throw on individual commands
  lazyConnect: true, // Don't connect immediately on import
};

// Create a mock redis object for when Redis is disabled/unavailable
const mockRedis = {
  get: async () => null,
  set: async () => "OK",
  setex: async () => "OK",
  del: async () => 0,
  exists: async () => 0,
  ping: async () => "PONG",
  on: () => {},
};

let redis = mockRedis;
let isRedisConnected = false;

if (REDIS_ENABLED) {
  const redisClient = new Redis(redisConfig);

  redisClient.on("connect", () => {
    isRedisConnected = true;
    redis = redisClient;
    logger.info("✅ Redis connected successfully");
  });

  redisClient.on("error", (error) => {
    logger.error("❌ Redis connection error:", error.message);
  });

  redisClient.on("close", () => {
    logger.warn("🔌 Redis connection closed");
  });

  redisClient.on("reconnecting", () => {
    logger.info("🔄 Redis reconnecting...");
  });

  // Try to connect
  redisClient.connect().catch(() => {
    logger.warn("⚠️ Redis not available — caching disabled for this session.");
  });
} else {
  logger.info("⏭️ Redis disabled via REDIS_ENABLED=false — using mock client.");
}

const testConnection = async () => {
  try {
    await redis.ping();
    logger.info("✅ Redis connection test passed");
    return true;
  } catch (error) {
    logger.warn("⚠️ Redis not available:", error.message);
    return false;
  }
};

export { redis, testConnection, isRedisConnected };
