import mongoose from "mongoose";

const analyticsSchema = new mongoose.Schema(
  {
    // Entity being tracked
    entityType: {
      type: String,
      enum: ["user", "quiz", "question", "system"],
      required: true,
      index: true,
    },
    entityId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    // Time period
    period: {
      type: String,
      enum: ["daily", "weekly", "monthly", "yearly"],
      required: true,
    },
    date: {
      type: Date,
      required: true,
      index: true,
    },
    // Performance metrics
    metrics: {
      // Quiz metrics
      quizzesCreated: {
        type: Number,
        default: 0,
      },
      quizzesTaken: {
        type: Number,
        default: 0,
      },
      quizzesCompleted: {
        type: Number,
        default: 0,
      },
      averageScore: {
        type: Number,
        default: 0,
      },
      averageTime: {
        type: Number,
        default: 0,
      },
      passRate: {
        type: Number,
        default: 0,
      },
      // User engagement
      activeUsers: {
        type: Number,
        default: 0,
      },
      newUsers: {
        type: Number,
        default: 0,
      },
      totalSessions: {
        type: Number,
        default: 0,
      },
      averageSessionDuration: {
        type: Number,
        default: 0,
      },
      // File metrics
      filesUploaded: {
        type: Number,
        default: 0,
      },
      totalStorage: {
        type: Number,
        default: 0,
      },
      // Question metrics
      questionsGenerated: {
        type: Number,
        default: 0,
      },
      questionsFlagged: {
        type: Number,
        default: 0,
      },
      averageQuestionDifficulty: {
        type: Number,
        default: 0,
      },
    },
    // Breakdown by category
    breakdown: {
      byDifficulty: {
        easy: {
          type: Number,
          default: 0,
        },
        medium: {
          type: Number,
          default: 0,
        },
        hard: {
          type: Number,
          default: 0,
        },
      },
      bySubject: [
        {
          subject: String,
          count: Number,
          averageScore: Number,
        },
      ],
      byQuestionType: {
        multipleChoice: {
          type: Number,
          default: 0,
        },
        trueFalse: {
          type: Number,
          default: 0,
        },
        shortAnswer: {
          type: Number,
          default: 0,
        },
      },
    },
    // Trends
    trends: {
      scoreImprovement: {
        type: Number,
        default: 0,
      },
      engagementChange: {
        type: Number,
        default: 0,
      },
      completionRateChange: {
        type: Number,
        default: 0,
      },
    },
  },
  {
    timestamps: true,
  },
);

// Indexes
analyticsSchema.index({ entityType: 1, entityId: 1, period: 1, date: -1 });
analyticsSchema.index({ period: 1, date: -1 });

// Static method to record daily user activity
analyticsSchema.statics.recordUserActivity = async function (userId, metrics) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  await this.findOneAndUpdate(
    {
      entityType: "user",
      entityId: userId,
      period: "daily",
      date: today,
    },
    {
      $inc: {
        "metrics.quizzesCreated": metrics.quizzesCreated || 0,
        "metrics.quizzesTaken": metrics.quizzesTaken || 0,
        "metrics.quizzesCompleted": metrics.quizzesCompleted || 0,
        "metrics.filesUploaded": metrics.filesUploaded || 0,
        "metrics.totalSessions": 1,
      },
      $set: {
        "metrics.averageScore": metrics.averageScore,
        "metrics.averageTime": metrics.averageTime,
      },
    },
    {
      upsert: true,
      new: true,
    },
  );
};

// Static method to get user performance trends
analyticsSchema.statics.getUserTrends = async function (userId, days = 30) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
  startDate.setHours(0, 0, 0, 0);

  const trends = await this.find({
    entityType: "user",
    entityId: userId,
    period: "daily",
    date: { $gte: startDate },
  })
    .sort({ date: 1 })
    .select("date metrics.averageScore metrics.quizzesCompleted");

  return trends.map((t) => ({
    date: t.date,
    score: t.metrics.averageScore,
    completed: t.metrics.quizzesCompleted,
  }));
};

// Static method to get quiz performance analytics
analyticsSchema.statics.getQuizAnalytics = async function (quizId) {
  const analytics = await this.findOne({
    entityType: "quiz",
    entityId: quizId,
    period: "monthly",
    date: {
      $gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    },
  });

  return (
    analytics || {
      metrics: {
        quizzesTaken: 0,
        quizzesCompleted: 0,
        averageScore: 0,
        averageTime: 0,
        passRate: 0,
      },
      breakdown: {
        byDifficulty: { easy: 0, medium: 0, hard: 0 },
      },
    }
  );
};

// Static method to generate leaderboard
analyticsSchema.statics.getLeaderboard = async function (
  period = "monthly",
  limit = 10,
) {
  const startDate = new Date();

  if (period === "daily") {
    startDate.setHours(0, 0, 0, 0);
  } else if (period === "weekly") {
    startDate.setDate(startDate.getDate() - 7);
  } else if (period === "monthly") {
    startDate.setDate(1);
  }

  const leaderboard = await this.aggregate([
    {
      $match: {
        entityType: "user",
        period: period,
        date: { $gte: startDate },
      },
    },
    {
      $group: {
        _id: "$entityId",
        totalQuizzes: { $sum: "$metrics.quizzesCompleted" },
        averageScore: { $avg: "$metrics.averageScore" },
        totalTime: { $sum: "$metrics.averageTime" },
      },
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user",
      },
    },
    {
      $unwind: "$user",
    },
    {
      $project: {
        userId: "$_id",
        name: { $concat: ["$user.firstName", " ", "$user.lastName"] },
        avatar: "$user.profileImage",
        totalQuizzes: 1,
        averageScore: { $round: ["$averageScore", 1] },
        totalTime: 1,
      },
    },
    {
      $sort: { averageScore: -1, totalQuizzes: -1 },
    },
    {
      $limit: limit,
    },
  ]);

  return leaderboard;
};

// Static method to aggregate weekly/monthly stats from daily
analyticsSchema.statics.aggregateStats = async function (
  entityType,
  entityId,
  targetPeriod,
) {
  const now = new Date();
  let startDate;

  if (targetPeriod === "weekly") {
    startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (targetPeriod === "monthly") {
    startDate = new Date(now.getFullYear(), now.getMonth(), 1);
  }

  const dailyStats = await this.find({
    entityType,
    entityId,
    period: "daily",
    date: { $gte: startDate },
  });

  if (dailyStats.length === 0) return null;

  // Aggregate metrics
  const aggregated = {
    entityType,
    entityId,
    period: targetPeriod,
    date: startDate,
    metrics: {
      quizzesCreated: 0,
      quizzesTaken: 0,
      quizzesCompleted: 0,
      averageScore: 0,
      filesUploaded: 0,
      totalSessions: 0,
    },
  };

  let scoreSum = 0;
  let scoreCount = 0;

  dailyStats.forEach((stat) => {
    Object.keys(aggregated.metrics).forEach((key) => {
      if (key === "averageScore") {
        if (stat.metrics.averageScore > 0) {
          scoreSum += stat.metrics.averageScore;
          scoreCount++;
        }
      } else {
        aggregated.metrics[key] += stat.metrics[key] || 0;
      }
    });
  });

  if (scoreCount > 0) {
    aggregated.metrics.averageScore = Math.round(scoreSum / scoreCount);
  }

  return await this.findOneAndUpdate(
    {
      entityType,
      entityId,
      period: targetPeriod,
      date: startDate,
    },
    aggregated,
    { upsert: true, new: true },
  );
};

const Analytics = mongoose.model("Analytics", analyticsSchema);

export default Analytics;
