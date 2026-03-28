import Analytics from "../models/Analytics.js";
import QuizAttempt from "../models/QuizAttempt.js";
import Quiz from "../models/Quiz.js";
import User from "../models/User.js";
import logger from "../utils/logger.js";

/**
 * @desc    Get user dashboard analytics
 * @route   GET /api/analytics/dashboard
 * @access  Private
 */
export const getDashboardAnalytics = async (req, res) => {
  try {
    const userId = req.user._id;

    // Get recent attempts
    const recentAttempts = await QuizAttempt.find({
      user: userId,
      status: "completed",
    })
      .populate("quiz", "title")
      .sort({ submittedAt: -1 })
      .limit(10)
      .select("quiz score submittedAt isPassed");

    // Get performance trends (last 30 days)
    const trends = await Analytics.getUserTrends(userId, 30);

    // Get subject performance
    const subjectPerformance = await getSubjectPerformance(userId);

    // Get recent quizzes created (for teachers)
    let createdQuizzes = [];
    if (req.user.role === "teacher" || req.user.role === "admin") {
      createdQuizzes = await Quiz.find({
        creator: userId,
        status: { $ne: "archived" },
      })
        .sort({ createdAt: -1 })
        .limit(5)
        .select("title totalQuestions stats status");
    }

    res.status(200).json({
      success: true,
      data: {
        user: {
          ...req.user.stats,
          role: req.user.role,
        },
        recentAttempts,
        trends,
        subjectPerformance,
        createdQuizzes,
      },
    });
  } catch (error) {
    logger.error("Get dashboard analytics error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching dashboard analytics",
    });
  }
};

/**
 * @desc    Get quiz analytics
 * @route   GET /api/analytics/quiz/:id
 * @access  Private (authenticated users with access code for private quizzes)
 */
export const getQuizAnalytics = async (req, res) => {
  try {
    const quiz = await Quiz.findById(req.params.id);

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // ✅ FIX: Check if user is creator or admin - they don't need access code
    const isCreator = quiz.creator.toString() === req.user._id.toString();
    const isAdmin = req.user.role === "admin";

    console.log("📊 Analytics access check:", {
      quizId: req.params.id,
      quizCreator: quiz.creator,
      userId: req.user._id,
      isCreator,
      isAdmin,
      quizVisibility: quiz.visibility,
    });

    // For private quizzes, check access code or creator/admin status
    if (quiz.visibility === "private" && !isCreator && !isAdmin) {
      const { accessCode } = req.query;

      // No access code provided
      if (!accessCode) {
        return res.status(403).json({
          success: false,
          message: "This quiz requires an access code to view analytics",
          requiresAccessCode: true,
        });
      }

      // Invalid access code
      if (accessCode.toUpperCase() !== quiz.accessCode) {
        return res.status(403).json({
          success: false,
          message: "Invalid access code",
        });
      }
    }

    console.log("✅ User authorized to view analytics");

    // All authenticated users get full analytics if they have access
    const stats = await QuizAttempt.getQuizStatistics(req.params.id);
    const questionPerformance = await getQuestionPerformance(req.params.id);
    const scoreDistribution = await getScoreDistribution(req.params.id);
    const completionTrend = await getCompletionTrend(req.params.id);

    // Get top performers
    const topPerformers = await QuizAttempt.find({
      quiz: req.params.id,
      status: "completed",
    })
      .populate("user", "firstName lastName")
      .sort({ score: -1 })
      .limit(10)
      .select("user score submittedAt");

    res.status(200).json({
      success: true,
      data: {
        overview: stats,
        questionPerformance,
        scoreDistribution,
        completionTrend,
        topPerformers,
      },
    });
  } catch (error) {
    console.error("Get quiz analytics error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching quiz analytics",
    });
  }
};

/**
 * @desc    Get leaderboard
 * @route   GET /api/analytics/leaderboard
 * @access  Public
 */
export const getLeaderboard = async (req, res) => {
  try {
    const { period = "monthly", limit = 10 } = req.query;

    const leaderboard = await Analytics.getLeaderboard(period, parseInt(limit));

    res.status(200).json({
      success: true,
      period,
      data: leaderboard,
    });
  } catch (error) {
    logger.error("Get leaderboard error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching leaderboard",
    });
  }
};

/**
 * @desc    Get user performance report
 * @route   GET /api/analytics/user/:id/report
 * @access  Private (Self/Admin)
 */
export const getUserReport = async (req, res) => {
  try {
    const targetUserId = req.params.id;

    // Check authorization
    if (targetUserId !== req.user._id.toString() && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    const user = await User.findById(targetUserId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Get all completed attempts
    const attempts = await QuizAttempt.find({
      user: targetUserId,
      status: "completed",
    })
      .populate("quiz", "title topics")
      .sort({ submittedAt: -1 });

    // Calculate statistics
    const totalQuizzes = attempts.length;
    const averageScore =
      attempts.length > 0
        ? Math.round(
            attempts.reduce((sum, a) => sum + a.score, 0) / attempts.length,
          )
        : 0;
    const passedQuizzes = attempts.filter((a) => a.isPassed).length;
    const passRate =
      totalQuizzes > 0 ? Math.round((passedQuizzes / totalQuizzes) * 100) : 0;

    // Get topic performance
    const topicPerformance = {};
    for (const attempt of attempts) {
      const topicStats = await attempt.getTopicPerformance();

      for (const [topic, stats] of Object.entries(topicStats)) {
        if (!topicPerformance[topic]) {
          topicPerformance[topic] = {
            attempts: 0,
            totalCorrect: 0,
            totalQuestions: 0,
          };
        }
        topicPerformance[topic].attempts += 1;
        topicPerformance[topic].totalCorrect += stats.correct;
        topicPerformance[topic].totalQuestions += stats.total;
      }
    }

    // Calculate topic percentages
    Object.keys(topicPerformance).forEach((topic) => {
      const stats = topicPerformance[topic];
      stats.percentage = Math.round(
        (stats.totalCorrect / stats.totalQuestions) * 100,
      );
    });

    // Get strengths and weaknesses
    const sortedTopics = Object.entries(topicPerformance).sort(
      (a, b) => b[1].percentage - a[1].percentage,
    );

    const strengths = sortedTopics.slice(0, 3).map(([topic]) => topic);
    const weaknesses = sortedTopics
      .slice(-3)
      .reverse()
      .map(([topic]) => topic);

    res.status(200).json({
      success: true,
      data: {
        user: {
          name: `${user.firstName} ${user.lastName}`,
          email: user.email,
          role: user.role,
        },
        overview: {
          totalQuizzes,
          averageScore,
          passedQuizzes,
          passRate,
        },
        topicPerformance,
        strengths,
        weaknesses,
        recentAttempts: attempts.slice(0, 10),
      },
    });
  } catch (error) {
    logger.error("Get user report error:", error);
    res.status(500).json({
      success: false,
      message: "Error generating user report",
    });
  }
};

/**
 * @desc    Get system-wide analytics (Admin only)
 * @route   GET /api/analytics/system
 * @access  Private (Admin)
 */
export const getSystemAnalytics = async (req, res) => {
  try {
    // Total counts
    const totalUsers = await User.countDocuments({ isActive: true });
    const totalQuizzes = await Quiz.countDocuments({ status: "published" });
    const totalAttempts = await QuizAttempt.countDocuments({
      status: "completed",
    });

    // User breakdown
    const usersByRole = await User.aggregate([
      { $match: { isActive: true } },
      { $group: { _id: "$role", count: { $sum: 1 } } },
    ]);

    // Quiz breakdown
    const quizzesByDifficulty = await Quiz.aggregate([
      { $match: { status: "published" } },
      { $group: { _id: "$settings.difficulty", count: { $sum: 1 } } },
    ]);

    // Recent activity
    const recentUsers = await User.find({ isActive: true })
      .sort({ createdAt: -1 })
      .limit(10)
      .select("firstName lastName email role createdAt");

    const recentQuizzes = await Quiz.find({ status: "published" })
      .populate("creator", "firstName lastName")
      .sort({ publishedAt: -1 })
      .limit(10)
      .select("title totalQuestions stats publishedAt");

    res.status(200).json({
      success: true,
      data: {
        overview: {
          totalUsers,
          totalQuizzes,
          totalAttempts,
        },
        usersByRole,
        quizzesByDifficulty,
        recentUsers,
        recentQuizzes,
      },
    });
  } catch (error) {
    logger.error("Get system analytics error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching system analytics",
    });
  }
};

/**
 * @desc    Get creator dashboard analytics
 * @route   GET /api/analytics/creator/dashboard
 * @access  Private
 */
export const getCreatorDashboardAnalytics = async (req, res) => {
  try {
    const userId = req.user._id;

    // Get all quizzes created by user
    const userQuizzes = await Quiz.find({
      creator: userId,
      status: "published",
    }).select("_id title totalQuestions settings createdAt");

    const quizIds = userQuizzes.map((q) => q._id);

    // Get all attempts for user's quizzes
    const allAttempts = await QuizAttempt.find({
      quiz: { $in: quizIds },
      status: "completed",
    }).populate("user", "firstName lastName email");

    // Get unique students
    const uniqueStudents = [
      ...new Set(
        allAttempts.filter((a) => a.user).map((a) => a.user._id.toString()),
      ),
    ];

    // Calculate overall statistics
    const totalAttempts = allAttempts.length;
    const completedAttempts = allAttempts.filter(
      (a) => a.status === "completed",
    ).length;
    const averageScore =
      totalAttempts > 0
        ? Math.round(
            allAttempts.reduce((sum, a) => sum + a.score, 0) / totalAttempts,
          )
        : 0;
    const completionRate =
      totalAttempts > 0
        ? Math.round((completedAttempts / totalAttempts) * 100)
        : 0;

    // Get performance trends (last 6 weeks)
    const trends = [];
    for (let i = 5; i >= 0; i--) {
      const date = new Date();
      date.setDate(date.getDate() - i * 7);
      const weekStart = new Date(date.setDate(date.getDate() - date.getDay()));
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 6);

      const weekAttempts = allAttempts.filter(
        (a) => a.submittedAt >= weekStart && a.submittedAt <= weekEnd,
      );

      const weekAvgScore =
        weekAttempts.length > 0
          ? Math.round(
              weekAttempts.reduce((sum, a) => sum + a.score, 0) /
                weekAttempts.length,
            )
          : 0;

      trends.push({
        period: `Week ${i + 1}`,
        averageScore: weekAvgScore,
        totalAttempts: weekAttempts.length,
      });
    }

    // Get subject performance
    const subjectPerformance = await getCreatorSubjectPerformance(quizIds);

    // Get quiz-specific statistics
    const quizStats = [];
    for (const quiz of userQuizzes.slice(0, 4)) {
      const quizAttempts = allAttempts.filter(
        (a) => a.quiz.toString() === quiz._id.toString(),
      );
      const quizCompleted = quizAttempts.filter(
        (a) => a.status === "completed",
      ).length;

      quizStats.push({
        quizId: quiz._id,
        quizTitle: quiz.title,
        quizNumber: quizStats.length + 1,
        totalAttempts: quizAttempts.length,
        completedAttempts: quizCompleted,
        averageScore:
          quizAttempts.length > 0
            ? Math.round(
                quizAttempts.reduce((sum, a) => sum + a.score, 0) /
                  quizAttempts.length,
              )
            : 0,
        participationRate: Math.round(
          (quizAttempts.length / (uniqueStudents.length || 1)) * 100,
        ),
      });
    }

    // Get question performance
    const questionPerformance = await getCreatorQuestionPerformance(quizIds);

    // Get comparison with previous period (last 30 days vs previous 30 days)
    const now = new Date();
    const last30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const previous30Days = new Date(
      last30Days.getTime() - 30 * 24 * 60 * 60 * 1000,
    );

    const recentAttempts = allAttempts.filter(
      (a) => a.submittedAt >= last30Days,
    );
    const previousAttempts = allAttempts.filter(
      (a) => a.submittedAt >= previous30Days && a.submittedAt < last30Days,
    );

    const recentScore =
      recentAttempts.length > 0
        ? Math.round(
            recentAttempts.reduce((sum, a) => sum + a.score, 0) /
              recentAttempts.length,
          )
        : 0;
    const previousScore =
      previousAttempts.length > 0
        ? Math.round(
            previousAttempts.reduce((sum, a) => sum + a.score, 0) /
              previousAttempts.length,
          )
        : 0;
    const scoreChange =
      previousScore > 0
        ? Math.round(((recentScore - previousScore) / previousScore) * 100)
        : 0;

    const attemptsChange =
      previousAttempts.length > 0
        ? Math.round(
            ((recentAttempts.length - previousAttempts.length) /
              previousAttempts.length) *
              100,
          )
        : 0;

    const studentsChange = 0; // Calculate based on unique students

    res.status(200).json({
      success: true,
      data: {
        overview: {
          totalQuizzesCreated: userQuizzes.length,
          totalAttempts,
          uniqueStudents: uniqueStudents.length,
          averageScore,
          completionRate,
          attemptsChange,
          studentsChange,
          scoreChange,
          completionChange: 0,
        },
        performanceTrends: trends,
        subjectPerformance,
        quizStats,
        questionPerformance: questionPerformance.slice(0, 3),
      },
    });
  } catch (error) {
    logger.error("Get creator dashboard analytics error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching creator dashboard analytics",
    });
  }
};

/**
 * @desc    Get creator leaderboard
 * @route   GET /api/analytics/creator/leaderboard
 * @access  Private
 */
export const getCreatorLeaderboard = async (req, res) => {
  try {
    const userId = req.user._id;

    // Get all quizzes created by user
    const userQuizzes = await Quiz.find({
      creator: userId,
      status: "published",
    }).select("_id");

    const quizIds = userQuizzes.map((q) => q._id);

    if (quizIds.length === 0) {
      return res.status(200).json({
        success: true,
        data: [],
      });
    }

    // Aggregate student performance on user's quizzes
    const studentPerformance = await QuizAttempt.aggregate([
      {
        $match: {
          quiz: { $in: quizIds },
          status: "completed",
          user: { $ne: null },
        },
      },
      {
        $group: {
          _id: "$user",
          totalQuizzes: { $sum: 1 },
          averageScore: { $avg: "$score" },
          lastActivity: { $max: "$submittedAt" },
          scores: { $push: "$score" },
        },
      },
      {
        $lookup: {
          from: "users",
          localField: "_id",
          foreignField: "_id",
          as: "userInfo",
        },
      },
      {
        $unwind: "$userInfo",
      },
      {
        $project: {
          _id: 0,
          userId: "$_id",
          firstName: "$userInfo.firstName",
          lastName: "$userInfo.lastName",
          email: "$userInfo.email",
          course: "$userInfo.course",
          totalQuizzes: 1,
          averageScore: { $round: ["$averageScore", 1] },
          lastActivity: 1,
          scores: 1,
        },
      },
      {
        $sort: { averageScore: -1, totalQuizzes: -1 },
      },
      {
        $limit: 20,
      },
    ]);

    // Calculate improvement trend for each student
    const leaderboardWithTrends = await Promise.all(
      studentPerformance.map(async (student) => {
        // Get performance from previous period (last 30 days vs previous 30 days)
        const now = new Date();
        const last30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const previous30Days = new Date(
          last30Days.getTime() - 30 * 24 * 60 * 60 * 1000,
        );

        const recentAttempts = await QuizAttempt.find({
          user: student.userId,
          quiz: { $in: quizIds },
          status: "completed",
          submittedAt: { $gte: last30Days },
        });

        const previousAttempts = await QuizAttempt.find({
          user: student.userId,
          quiz: { $in: quizIds },
          status: "completed",
          submittedAt: { $gte: previous30Days, $lt: last30Days },
        });

        const recentScore =
          recentAttempts.length > 0
            ? Math.round(
                recentAttempts.reduce((sum, a) => sum + a.score, 0) /
                  recentAttempts.length,
              )
            : student.averageScore;
        const previousScore =
          previousAttempts.length > 0
            ? Math.round(
                previousAttempts.reduce((sum, a) => sum + a.score, 0) /
                  previousAttempts.length,
              )
            : student.averageScore;

        return {
          ...student,
          quizzesTaken: student.totalQuizzes,
          score: student.averageScore,
          previousScore: previousScore || 0,
          lastActivity: student.lastActivity,
        };
      }),
    );

    res.status(200).json({
      success: true,
      data: leaderboardWithTrends,
    });
  } catch (error) {
    logger.error("Get creator leaderboard error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching creator leaderboard",
    });
  }
};

// Helper function for creator subject performance
async function getCreatorSubjectPerformance(quizIds) {
  try {
    const quizzes = await Quiz.find({ _id: { $in: quizIds } })
      .populate("course", "name")
      .select("course totalQuestions");

    const subjectStats = {};

    // Get attempts for these quizzes
    const attempts = await QuizAttempt.find({
      quiz: { $in: quizIds },
      status: "completed",
    });

    for (const quiz of quizzes) {
      const subject = quiz.course?.name || "General";
      const quizAttempts = attempts.filter(
        (a) => a.quiz.toString() === quiz._id.toString(),
      );

      if (!subjectStats[subject]) {
        subjectStats[subject] = {
          totalAttempts: 0,
          totalScore: 0,
          quizCount: 0,
        };
      }

      subjectStats[subject].totalAttempts += quizAttempts.length;
      subjectStats[subject].totalScore += quizAttempts.reduce(
        (sum, a) => sum + a.score,
        0,
      );
      subjectStats[subject].quizCount += 1;
    }

    // Calculate averages
    return Object.entries(subjectStats).map(([subject, stats]) => ({
      subject,
      averageScore:
        stats.totalAttempts > 0
          ? Math.round(stats.totalScore / stats.totalAttempts)
          : 0,
      totalAttempts: stats.totalAttempts,
      quizCount: stats.quizCount,
    }));
  } catch (error) {
    logger.error("Get creator subject performance error:", error);
    return [];
  }
}

// Helper function for creator question performance
async function getCreatorQuestionPerformance(quizIds) {
  try {
    // Get all questions from user's quizzes
    const quizzes = await Quiz.find({ _id: { $in: quizIds } })
      .populate("questions")
      .select("questions");

    const allQuestions = [];
    quizzes.forEach((quiz) => {
      allQuestions.push(...quiz.questions);
    });

    // Get attempts for these quizzes
    const attempts = await QuizAttempt.find({
      quiz: { $in: quizIds },
      status: "completed",
    }).populate("answers.question");

    const questionStats = {};

    // Analyze each question
    for (const question of allQuestions) {
      const qId = question._id.toString();

      if (!questionStats[qId]) {
        questionStats[qId] = {
          questionText: question.text,
          difficulty: question.difficulty,
          totalAttempts: 0,
          correctAttempts: 0,
        };
      }

      // Count attempts and correct answers for this question
      for (const attempt of attempts) {
        const answer = attempt.answers.find(
          (a) => a.question && a.question._id.toString() === qId,
        );

        if (answer) {
          questionStats[qId].totalAttempts += 1;
          if (answer.isCorrect) {
            questionStats[qId].correctAttempts += 1;
          }
        }
      }
    }

    // Calculate correct rates
    return Object.values(questionStats)
      .map((stats) => ({
        ...stats,
        correctRate:
          stats.totalAttempts > 0
            ? Math.round((stats.correctAttempts / stats.totalAttempts) * 100)
            : 0,
      }))
      .sort((a, b) => a.correctRate - b.correctRate) // Sort by difficulty (lowest correct rate first)
      .slice(0, 10); // Get top 10 most challenging questions
  } catch (error) {
    logger.error("Get creator question performance error:", error);
    return [];
  }
}

// Helper functions
async function getSubjectPerformance(userId) {
  try {
    const attempts = await QuizAttempt.find({
      user: userId,
      status: "completed",
    }).populate("quiz", "course");

    const subjectStats = {};

    for (const attempt of attempts) {
      const subject = attempt.quiz?.course?.name || "General";

      if (!subjectStats[subject]) {
        subjectStats[subject] = {
          attempts: 0,
          totalScore: 0,
          averageScore: 0,
        };
      }

      subjectStats[subject].attempts += 1;
      subjectStats[subject].totalScore += attempt.score;
    }

    // Calculate averages
    Object.keys(subjectStats).forEach((subject) => {
      const stats = subjectStats[subject];
      stats.averageScore = Math.round(stats.totalScore / stats.attempts);
      delete stats.totalScore;
    });

    return Object.entries(subjectStats).map(([subject, stats]) => ({
      subject,
      ...stats,
    }));
  } catch (error) {
    logger.error("Get subject performance error:", error);
    return [];
  }
}

async function getQuestionPerformance(quizId) {
  try {
    const attempts = await QuizAttempt.find({
      quiz: quizId,
      status: "completed",
    }).populate("answers.question", "text type difficulty");

    const questionStats = {};

    for (const attempt of attempts) {
      for (const answer of attempt.answers) {
        const qId = answer.question._id.toString();

        if (!questionStats[qId]) {
          questionStats[qId] = {
            questionText: answer.question.text,
            type: answer.question.type,
            difficulty: answer.question.difficulty,
            totalAttempts: 0,
            correctAttempts: 0,
            correctRate: 0,
          };
        }

        questionStats[qId].totalAttempts += 1;
        if (answer.isCorrect) {
          questionStats[qId].correctAttempts += 1;
        }
      }
    }

    // Calculate rates
    Object.values(questionStats).forEach((stats) => {
      stats.correctRate = Math.round(
        (stats.correctAttempts / stats.totalAttempts) * 100,
      );
    });

    return Object.values(questionStats).sort(
      (a, b) => a.correctRate - b.correctRate,
    );
  } catch (error) {
    logger.error("Get question performance error:", error);
    return [];
  }
}

async function getScoreDistribution(quizId) {
  const distribution = await QuizAttempt.aggregate([
    {
      $match: {
        quiz: quizId,
        status: "completed",
      },
    },
    {
      $bucket: {
        groupBy: "$score",
        boundaries: [0, 20, 40, 60, 80, 100],
        default: "Other",
        output: {
          count: { $sum: 1 },
        },
      },
    },
  ]);

  return distribution;
}

async function getCompletionTrend(quizId) {
  const trend = await QuizAttempt.aggregate([
    {
      $match: {
        quiz: quizId,
        status: "completed",
      },
    },
    {
      $group: {
        _id: {
          $dateToString: { format: "%Y-%m-%d", date: "$submittedAt" },
        },
        count: { $sum: 1 },
        avgScore: { $avg: "$score" },
      },
    },
    {
      $sort: { _id: 1 },
    },
  ]);

  return trend;
}

export default {
  getDashboardAnalytics,
  getQuizAnalytics,
  getLeaderboard,
  getUserReport,
  getSystemAnalytics,
  getCreatorSubjectPerformance,
  getCreatorQuestionPerformance,
};
