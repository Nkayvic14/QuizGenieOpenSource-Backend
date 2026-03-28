import dotenv from "dotenv";
dotenv.config();

import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { createServer } from "http";
import { Server } from "socket.io";
import connectDB from "./config/database.js";
import logger from "./utils/logger.js";
import errorHandler from "./middleware/errorHandler.js";
import rateLimiter from "./middleware/rateLimiter.js";
import { initSocketService } from "./services/socketService.js";
import KeepAliveScheduler from "./utils/keepAlive.js"; // 🔴 ADD THIS IMPORT

// Import queue services
import { questionGenerationQueue } from "./services/queue.js";
import "./services/questionWorker.js"; // Start the worker

// Import routes
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/users.js";
import fileRoutes from "./routes/files.js";
import quizRoutes from "./routes/quizzes.js";
import questionRoutes from "./routes/questions.js";
import attemptRoutes from "./routes/attempts.js";
import analyticsRoutes from "./routes/analytics.js";
import chatRoomRoutes from "./routes/chatRooms.js";
import leaderboardRoutes from "./routes/leaderboard.js";
import flashcardRoutes from "./routes/flashcards.js";
import challengeRoutes from "./routes/challenges.js";

// Import Bull Board for queue monitoring (optional)
import { createBullBoard } from "@bull-board/api";
import { BullAdapter } from "@bull-board/api/bullAdapter";
import { ExpressAdapter } from "@bull-board/express";

const app = express();
const httpServer = createServer(app);

// Socket.IO setup
const io = new Server(httpServer, {
  cors: {
    origin: process.env.ALLOWED_ORIGINS?.split(",") || "http://localhost:5173",
    credentials: true,
  },
});

// Connect to MongoDB
connectDB();

// Initialize Bull Board for queue monitoring (optional)
let serverAdapter;
if (process.env.NODE_ENV === "development") {
  serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath("/admin/queues");

  createBullBoard({
    queues: [new BullAdapter(questionGenerationQueue)],
    serverAdapter,
  });
}

// Middleware
app.use(helmet()); // Security headers
app.use(
  cors({
    origin: process.env.ALLOWED_ORIGINS?.split(",") || "http://localhost:5173",
    credentials: true,
  }),
);
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use(cookieParser());

// Rate limiting
app.use("/api/", rateLimiter);

// Health check - enhanced with queue status
app.get("/health", async (req, res) => {
  try {
    // Check queue health
    const queueCounts = await questionGenerationQueue.getJobCounts();

    res.status(200).json({
      status: "ok",
      timestamp: new Date().toISOString(),
      environment: process.env.NODE_ENV,
      queue: {
        status: "active",
        waiting: queueCounts.waiting,
        active: queueCounts.active,
        completed: queueCounts.completed,
        failed: queueCounts.failed,
        delayed: queueCounts.delayed,
      },
      redis: {
        host: process.env.REDIS_HOST || "localhost",
        port: process.env.REDIS_PORT || 6379,
      },
    });
  } catch (error) {
    res.status(500).json({
      status: "error",
      timestamp: new Date().toISOString(),
      error: "Queue health check failed",
      details: error.message,
    });
  }
});

// Queue monitoring endpoint
app.get("/api/queue/stats", async (req, res) => {
  try {
    const counts = await questionGenerationQueue.getJobCounts();
    const waitingJobs = await questionGenerationQueue.getWaiting(0, 10);

    res.status(200).json({
      success: true,
      data: {
        counts,
        waitingJobs: waitingJobs.map((job) => ({
          id: job.id,
          data: {
            quizId: job.data.quizId,
            timestamp: new Date(job.timestamp).toISOString(),
          },
        })),
        workers: questionGenerationQueue.getWorkers() || [],
      },
    });
  } catch (error) {
    logger.error("Queue stats error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching queue stats",
    });
  }
});

// Bull Board admin interface (development only)
if (serverAdapter) {
  app.use("/admin/queues", serverAdapter.getRouter());
}

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/files", fileRoutes);
app.use("/api/quizzes", quizRoutes);
app.use("/api/questions", questionRoutes);
app.use("/api/attempts", attemptRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/chat/rooms", chatRoomRoutes);
app.use("/api/leaderboard", leaderboardRoutes);
app.use("/api/flashcards", flashcardRoutes);
app.use("/api/challenges", challengeRoutes);

// 404 handler
app.use((req, res, next) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// Error handling middleware (must be last)
app.use(errorHandler);

// Initialize Socket.IO service
initSocketService(io);

// Store io instance globally for use in workers
global.io = io;

// 🔴 ADD THIS: Keep-alive scheduler variable (declare it here)
let keepAliveScheduler = null;

// Start server
const PORT = process.env.PORT || 5000;

// Function to check Redis connection
const checkRedisConnection = async () => {
  try {
    // Wait a moment for Redis connection
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const client = questionGenerationQueue.client;
    const ping = await client.ping();

    if (ping === "PONG") {
      logger.info("✅ Redis connection established");

      // Log initial queue state
      const counts = await questionGenerationQueue.getJobCounts();
      logger.info(`📊 Queue initialized: ${JSON.stringify(counts)}`);
    } else {
      logger.error("❌ Redis ping failed");
    }
  } catch (error) {
    logger.error("❌ Redis connection failed:", error.message);
    logger.warn("⚠️  Queue system may not work properly without Redis");
  }
};

httpServer.listen(PORT, async () => {
  logger.info(
    `🚀 Server running on port ${PORT} in ${process.env.NODE_ENV} mode`,
  );
  logger.info(`📡 Socket.IO server initialized`);
  logger.info(`🔗 Client URL: ${process.env.CLIENT_URL}`);

  // Check Redis connection
  await checkRedisConnection();

  // 🔴 ADD THIS: Initialize and start keep-alive scheduler in production
  if (process.env.NODE_ENV === 'production') {
    // Get the Render URL from environment variable
    const appUrl = process.env.RENDER_EXTERNAL_URL || 
                   process.env.BACKEND_URL || 
                   `https://your-app-name.onrender.com`; // Replace with your actual Render URL
    
    keepAliveScheduler = new KeepAliveScheduler(appUrl, {
      interval: '*/14 * * * *', // Every 14 minutes
      endpoints: ['/health', '/api/health', '/api/quizzes'], // Try these endpoints in order
      maxFailures: 3
    });
    
    keepAliveScheduler.start();
    
    logger.info(`⏰ Keep-alive scheduler initialized for URL: ${appUrl}`);
  } else {
    logger.info('⏰ Keep-alive scheduler disabled (development mode)');
  }

  // Log available routes
  if (process.env.NODE_ENV === "development") {
    logger.info("📋 Available Admin Routes:");
    logger.info(`   - Health: http://localhost:${PORT}/health`);
    logger.info(`   - Queue Stats: http://localhost:${PORT}/api/queue/stats`);
    logger.info(`   - Bull Board: http://localhost:${PORT}/admin/queues`);
  }
});

// Graceful shutdown with queue cleanup
const gracefulShutdown = async () => {
  logger.info("🛑 Received shutdown signal, closing gracefully...");

  try {
    // 🔴 ADD THIS: Stop keep-alive scheduler
    if (keepAliveScheduler) {
      keepAliveScheduler.stop();
      logger.info("✅ Keep-alive scheduler stopped");
    }
    
    // Close queue (will pause processing)
    await questionGenerationQueue.close();
    logger.info("✅ Queue closed");

    // Close HTTP server
    httpServer.close(() => {
      logger.info("✅ HTTP server closed");
      process.exit(0);
    });

    // Force exit after 10 seconds if cleanup takes too long
    setTimeout(() => {
      logger.error("⏰ Graceful shutdown timeout, forcing exit");
      process.exit(1);
    }, 10000);
  } catch (error) {
    logger.error("❌ Error during shutdown:", error);
    process.exit(1);
  }
};

// Handle shutdown signals
process.on("SIGTERM", gracefulShutdown);
process.on("SIGINT", gracefulShutdown);

// Handle unhandled rejections
process.on("unhandledRejection", (err) => {
  logger.error("💥 Unhandled Promise Rejection:", err);

  // Don't exit immediately for queue-related errors
  if (err.message && err.message.includes("Redis")) {
    logger.warn("⚠️  Redis error detected, continuing operation...");
  } else {
    httpServer.close(() => process.exit(1));
  }
});

// Handle uncaught exceptions
process.on("uncaughtException", (err) => {
  logger.error("💥 Uncaught Exception:", err);
  gracefulShutdown();
});

export { io };
export default app;