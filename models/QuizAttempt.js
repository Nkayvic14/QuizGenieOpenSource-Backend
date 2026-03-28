import mongoose from "mongoose";

const quizAttemptSchema = new mongoose.Schema(
  {
    quiz: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Quiz",
      required: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
      sparse: true, // Allow null for anonymous attempts
    },
    // Anonymous attempt tracking
    isAnonymous: {
      type: Boolean,
      default: false,
    },
    anonymousId: {
      type: String,
      index: true,
      sparse: true,
    },
    // Attempt details
    attemptNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    status: {
      type: String,
      enum: ["in-progress", "completed", "abandoned", "timed-out"],
      default: "in-progress",
    },
    // Timing
    startedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    submittedAt: Date,
    timeSpent: {
      type: Number, // in seconds
      default: 0,
    },
    // Answers
    answers: [
      {
        question: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Question",
          required: true,
        },
        userAnswer: {
          type: String,
          required: false, // Not required at creation, only when answer is submitted
        },
        isCorrect: {
          type: Boolean,
          required: false, // Not required at creation, only when answer is submitted
        },
        timeTaken: {
          type: Number, // in seconds
          default: 0,
        },
        isFlagged: {
          type: Boolean,
          default: false,
        },
        order: Number, // Order in which question appeared (for shuffled quizzes)
        shuffledOptions: [String], // Store shuffled option order if applicable
      },
    ],
    // Scoring
    score: {
      type: Number,
      min: 0,
      max: 100,
      default: 0,
    },
    pointsEarned: {
      type: Number,
      default: 0,
    },
    totalPoints: {
      type: Number,
      required: true,
    },
    correctAnswers: {
      type: Number,
      default: 0,
    },
    incorrectAnswers: {
      type: Number,
      default: 0,
    },
    skippedAnswers: {
      type: Number,
      default: 0,
    },
    // Performance metrics
    percentile: {
      type: Number, // User's ranking compared to others (0-100)
      min: 0,
      max: 100,
    },
    isPassed: {
      type: Boolean,
      default: false,
    },
    // Question-level performance
    questionsFlagged: {
      type: Number,
      default: 0,
    },
    averageTimePerQuestion: {
      type: Number, // in seconds
      default: 0,
    },
    // Metadata
    ipAddress: String,
    userAgent: String,
    deviceType: {
      type: String,
      enum: ["desktop", "mobile", "tablet", null],
    },
    // Review tracking
    hasBeenReviewed: {
      type: Boolean,
      default: false,
    },
    reviewedAt: Date,
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// Indexes
quizAttemptSchema.index({ quiz: 1, user: 1, attemptNumber: 1 });
quizAttemptSchema.index({ quiz: 1, status: 1 });
quizAttemptSchema.index({ user: 1, createdAt: -1 });
quizAttemptSchema.index({ anonymousId: 1, quiz: 1 });
quizAttemptSchema.index({ score: -1 });
quizAttemptSchema.index({ submittedAt: -1 });

// Virtual for duration in readable format
quizAttemptSchema.virtual("durationFormatted").get(function () {
  if (!this.timeSpent) return "0m 0s";

  const minutes = Math.floor(this.timeSpent / 60);
  const seconds = this.timeSpent % 60;
  return `${minutes}m ${seconds}s`;
});

// Method to calculate score
quizAttemptSchema.methods.calculateScore = async function () {
  await this.populate("answers.question");

  let correctCount = 0;
  let pointsEarned = 0;
  let totalPoints = 0;
  let totalTime = 0;

  for (const answer of this.answers) {
    if (!answer.question) continue; // Skip if question doesn't exist

    totalPoints += answer.question.points;
    totalTime += answer.timeTaken || 0;

    if (answer.isCorrect) {
      correctCount++;
      pointsEarned += answer.question.points;
    }
  }

  this.correctAnswers = correctCount;
  this.incorrectAnswers = this.answers.filter(
    (a) => a.userAnswer && !a.isCorrect,
  ).length;
  this.skippedAnswers = this.answers.filter((a) => !a.userAnswer).length;
  this.pointsEarned = pointsEarned;
  this.totalPoints = totalPoints;
  this.score =
    totalPoints > 0 ? Math.round((pointsEarned / totalPoints) * 100) : 0;
  this.timeSpent = totalTime;
  this.averageTimePerQuestion =
    this.answers.length > 0 ? Math.round(totalTime / this.answers.length) : 0;
  this.questionsFlagged = this.answers.filter((a) => a.isFlagged).length;

  // Check if passed
  const quiz = await mongoose.model("Quiz").findById(this.quiz);
  this.isPassed = this.score >= quiz.settings.passingScore;

  await this.save();
  return this.score;
};

// Method to calculate percentile
quizAttemptSchema.methods.calculatePercentile = async function () {
  const totalAttempts = await this.constructor.countDocuments({
    quiz: this.quiz,
    status: "completed",
  });

  if (totalAttempts <= 1) {
    this.percentile = 100;
  } else {
    const betterAttempts = await this.constructor.countDocuments({
      quiz: this.quiz,
      status: "completed",
      score: { $gt: this.score },
    });

    this.percentile = Math.round(
      ((totalAttempts - betterAttempts) / totalAttempts) * 100,
    );
  }

  await this.save();
  return this.percentile;
};

// Static method to get user's attempt number for a quiz
quizAttemptSchema.statics.getNextAttemptNumber = async function (
  quizId,
  userId,
  anonymousId = null,
) {
  const query = { quiz: quizId };

  if (userId) {
    query.user = userId;
  } else if (anonymousId) {
    query.anonymousId = anonymousId;
  }

  const lastAttempt = await this.findOne(query)
    .sort({ attemptNumber: -1 })
    .select("attemptNumber");

  return lastAttempt ? lastAttempt.attemptNumber + 1 : 1;
};

// Static method to get quiz statistics
quizAttemptSchema.statics.getQuizStatistics = async function (quizId) {
  const stats = await this.aggregate([
    {
      $match: {
        quiz: new mongoose.Types.ObjectId(quizId),
        status: "completed",
      },
    },
    {
      $group: {
        _id: null,
        totalAttempts: { $sum: 1 },
        averageScore: { $avg: "$score" },
        highestScore: { $max: "$score" },
        lowestScore: { $min: "$score" },
        averageTime: { $avg: "$timeSpent" },
        passRate: {
          $avg: {
            $cond: ["$isPassed", 1, 0],
          },
        },
      },
    },
  ]);

  return (
    stats[0] || {
      totalAttempts: 0,
      averageScore: 0,
      highestScore: 0,
      lowestScore: 0,
      averageTime: 0,
      passRate: 0,
    }
  );
};

// Method to get performance by topic
quizAttemptSchema.methods.getTopicPerformance = async function () {
  await this.populate({
    path: "answers.question",
    select: "topic points",
  });

  const topicStats = {};

  for (const answer of this.answers) {
    if (!answer.question) continue;

    const topic = answer.question.topic || "General";

    if (!topicStats[topic]) {
      topicStats[topic] = {
        total: 0,
        correct: 0,
        points: 0,
        earnedPoints: 0,
      };
    }

    topicStats[topic].total++;
    topicStats[topic].points += answer.question.points;

    if (answer.isCorrect) {
      topicStats[topic].correct++;
      topicStats[topic].earnedPoints += answer.question.points;
    }
  }

  // Calculate percentages
  Object.keys(topicStats).forEach((topic) => {
    const stats = topicStats[topic];
    stats.correctRate = Math.round((stats.correct / stats.total) * 100);
    stats.scoreRate = Math.round((stats.earnedPoints / stats.points) * 100);
  });

  return topicStats;
};

const QuizAttempt = mongoose.model("QuizAttempt", quizAttemptSchema);

export default QuizAttempt;
