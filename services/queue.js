import Queue from "bull";
import logger from "../utils/logger.js";
import { redis } from "../config/redis.js";

// Create queue for question generation
const questionGenerationQueue = new Queue("question-generation", {
  redis: {
    host: process.env.REDIS_HOST || "localhost",
    port: process.env.REDIS_PORT || 6379,
    password: process.env.REDIS_PASSWORD || undefined,
    tls: process.env.REDIS_TLS === "true" ? {} : undefined,
  },
  defaultJobOptions: {
    attempts: 3, // Retry 3 times on failure
    backoff: {
      type: "exponential",
      delay: 5000, // 5 seconds initial delay
    },
    timeout: 600000, // 5 minutes timeout per job
    removeOnComplete: 100, // Keep last 100 completed jobs
    removeOnFail: 500, // Keep last 500 failed jobs
  },
  settings: {
    maxStalledCount: 2, // Mark as stalled after 2 failures
    retryProcessDelay: 5000, // Delay before retrying failed jobs
  },
});

// Queue event handlers
questionGenerationQueue.on("completed", (job, result) => {
  logger.info(
    `✅ Job ${job.id} completed: Quiz ${job.data.quizId} generated successfully`,
  );
});

questionGenerationQueue.on("failed", (job, error) => {
  logger.error(`❌ Job ${job.id} failed: ${error.message}`, {
    quizId: job?.data?.quizId,
    error: error.message,
    stack: process.env.NODE_ENV === "development" ? error.stack : undefined,
  });
});

questionGenerationQueue.on("stalled", (job) => {
  logger.warn(`⚠️ Job ${job.id} stalled - retrying`);
});

questionGenerationQueue.on("progress", (job, progress) => {
  logger.info(`📊 Job ${job.id} progress: ${progress}%`);
});

questionGenerationQueue.on("waiting", (jobId) => {
  logger.info(`⏳ Job ${jobId} added to queue`);
});

questionGenerationQueue.on("active", (job) => {
  logger.info(`▶️ Job ${job.id} started processing`);
});

// Get queue statistics
questionGenerationQueue.getStats = async () => {
  const counts = await questionGenerationQueue.getJobCounts();
  const workers = questionGenerationQueue.getWorkers() || [];

  return {
    counts,
    workers: workers.length,
    isPaused: await questionGenerationQueue.isPaused(),
    isReady: questionGenerationQueue.client.status === "ready",
  };
};

// Clean old jobs (run periodically)
const cleanOldJobs = async () => {
  try {
    // Keep jobs for 7 days
    const maxAge = 7 * 24 * 60 * 60 * 1000; // 7 days in milliseconds

    // Clean completed jobs older than maxAge
    const completedJobs = await questionGenerationQueue.getJobs(
      ["completed"],
      0,
      -1,
    );
    const oldCompletedJobs = completedJobs.filter(
      (job) => Date.now() - job.finishedOn > maxAge,
    );

    for (const job of oldCompletedJobs) {
      await job.remove();
    }

    if (oldCompletedJobs.length > 0) {
      logger.info(`🧹 Cleaned ${oldCompletedJobs.length} old completed jobs`);
    }
  } catch (error) {
    logger.error("Error cleaning old jobs:", error);
  }
};

// Run cleanup every hour
setInterval(cleanOldJobs, 60 * 60 * 1000);

export { questionGenerationQueue };
