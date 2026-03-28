import QuizAttempt from "../models/QuizAttempt.js";
import Quiz from "../models/Quiz.js";
import logger from "../utils/logger.js";

/**
 * @desc    Global leaderboard (top scorers across all quizzes)
 * @route   GET /api/leaderboard/global
 * @access  Private
 */
export const getGlobalLeaderboard = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 20;

    const leaderboard = await QuizAttempt.aggregate([
      { $match: { status: "completed", user: { $exists: true, $ne: null } } },
      {
        $group: {
          _id: "$user",
          averageScore: { $avg: "$score" },
          totalQuizzes: { $sum: 1 },
          totalPassed: { $sum: { $cond: ["$isPassed", 1, 0] } },
          bestScore: { $max: "$score" },
        },
      },
      { $match: { totalQuizzes: { $gte: 1 } } },
      { $sort: { averageScore: -1, totalQuizzes: -1 } },
      { $limit: limit },
      {
        $lookup: {
          from: "users",
          localField: "_id",
          foreignField: "_id",
          as: "user",
        },
      },
      { $unwind: "$user" },
      {
        $project: {
          userId: "$_id",
          firstName: "$user.firstName",
          lastName: "$user.lastName",
          profileImage: "$user.profileImage",
          averageScore: { $round: ["$averageScore", 1] },
          totalQuizzes: 1,
          totalPassed: 1,
          bestScore: { $round: ["$bestScore", 1] },
          streak: "$user.streak",
        },
      },
    ]);

    // Add rank
    const ranked = leaderboard.map((entry, i) => ({ ...entry, rank: i + 1 }));

    // Find current user's position if authenticated
    let currentUserRank = null;
    if (req.user) {
      const userEntry = ranked.find(
        (e) => e.userId.toString() === req.user._id.toString(),
      );
      if (!userEntry) {
        // User not in top N — calculate their actual rank
        const userStats = await QuizAttempt.aggregate([
          { $match: { status: "completed", user: req.user._id } },
          {
            $group: {
              _id: "$user",
              averageScore: { $avg: "$score" },
              totalQuizzes: { $sum: 1 },
            },
          },
        ]);
        if (userStats.length > 0) {
          const userAvg = userStats[0].averageScore;
          const higherCount = await QuizAttempt.aggregate([
            {
              $match: {
                status: "completed",
                user: { $exists: true, $ne: null },
              },
            },
            { $group: { _id: "$user", avg: { $avg: "$score" } } },
            { $match: { avg: { $gt: userAvg } } },
            { $count: "count" },
          ]);
          currentUserRank = {
            rank: (higherCount[0]?.count || 0) + 1,
            averageScore: Math.round(userAvg * 10) / 10,
            totalQuizzes: userStats[0].totalQuizzes,
          };
        }
      } else {
        currentUserRank = userEntry;
      }
    }

    res.status(200).json({
      success: true,
      data: { leaderboard: ranked, currentUser: currentUserRank },
    });
  } catch (error) {
    logger.error("Global leaderboard error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error fetching leaderboard" });
  }
};

/**
 * @desc    Per-quiz leaderboard
 * @route   GET /api/leaderboard/quiz/:quizId
 * @access  Private
 */
export const getQuizLeaderboard = async (req, res) => {
  try {
    const { quizId } = req.params;
    const limit = parseInt(req.query.limit) || 20;

    const quiz = await Quiz.findById(quizId).select("title creator");
    if (!quiz) {
      return res
        .status(404)
        .json({ success: false, message: "Quiz not found" });
    }

    // Best attempt per user for this quiz
    const leaderboard = await QuizAttempt.aggregate([
      {
        $match: {
          quiz: quiz._id,
          status: "completed",
          user: { $exists: true, $ne: null },
        },
      },
      { $sort: { score: -1, timeSpent: 1 } }, // Best score, fastest time
      {
        $group: {
          _id: "$user",
          bestScore: { $first: "$score" },
          timeSpent: { $first: "$timeSpent" },
          attempts: { $sum: 1 },
          isPassed: { $first: "$isPassed" },
          completedAt: { $first: "$submittedAt" },
        },
      },
      { $sort: { bestScore: -1, timeSpent: 1 } },
      { $limit: limit },
      {
        $lookup: {
          from: "users",
          localField: "_id",
          foreignField: "_id",
          as: "user",
        },
      },
      { $unwind: "$user" },
      {
        $project: {
          userId: "$_id",
          firstName: "$user.firstName",
          lastName: "$user.lastName",
          profileImage: "$user.profileImage",
          bestScore: { $round: ["$bestScore", 1] },
          timeSpent: 1,
          attempts: 1,
          isPassed: 1,
          completedAt: 1,
        },
      },
    ]);

    const ranked = leaderboard.map((entry, i) => ({ ...entry, rank: i + 1 }));

    // Current user rank
    let currentUserRank = null;
    if (req.user) {
      const userEntry = ranked.find(
        (e) => e.userId.toString() === req.user._id.toString(),
      );
      if (userEntry) {
        currentUserRank = userEntry;
      } else {
        const userBest = await QuizAttempt.findOne({
          quiz: quiz._id,
          user: req.user._id,
          status: "completed",
        }).sort({ score: -1 });

        if (userBest) {
          const betterCount = await QuizAttempt.aggregate([
            {
              $match: {
                quiz: quiz._id,
                status: "completed",
                user: { $exists: true, $ne: null },
              },
            },
            { $sort: { score: -1, timeSpent: 1 } },
            { $group: { _id: "$user", bestScore: { $first: "$score" } } },
            { $match: { bestScore: { $gt: userBest.score } } },
            { $count: "count" },
          ]);
          currentUserRank = {
            rank: (betterCount[0]?.count || 0) + 1,
            bestScore: userBest.score,
            userId: req.user._id,
            firstName: req.user.firstName,
            lastName: req.user.lastName,
          };
        }
      }
    }

    res.status(200).json({
      success: true,
      data: {
        quiz: { id: quiz._id, title: quiz.title },
        leaderboard: ranked,
        currentUser: currentUserRank,
      },
    });
  } catch (error) {
    logger.error("Quiz leaderboard error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error fetching quiz leaderboard" });
  }
};

/**
 * @desc    Subject leaderboard
 * @route   GET /api/leaderboard/subject/:subject
 * @access  Private
 */
export const getSubjectLeaderboard = async (req, res) => {
  try {
    const { subject } = req.params;
    const limit = parseInt(req.query.limit) || 20;

    const leaderboard = await QuizAttempt.aggregate([
      { $match: { status: "completed", user: { $exists: true, $ne: null } } },
      {
        $lookup: {
          from: "quizzes",
          localField: "quiz",
          foreignField: "_id",
          as: "quizData",
        },
      },
      { $unwind: "$quizData" },
      {
        $match: {
          $or: [
            { "quizData.course.name": { $regex: subject, $options: "i" } },
            { "quizData.title": { $regex: subject, $options: "i" } },
          ],
        },
      },
      {
        $group: {
          _id: "$user",
          averageScore: { $avg: "$score" },
          totalQuizzes: { $sum: 1 },
          bestScore: { $max: "$score" },
        },
      },
      { $sort: { averageScore: -1 } },
      { $limit: limit },
      {
        $lookup: {
          from: "users",
          localField: "_id",
          foreignField: "_id",
          as: "user",
        },
      },
      { $unwind: "$user" },
      {
        $project: {
          userId: "$_id",
          firstName: "$user.firstName",
          lastName: "$user.lastName",
          profileImage: "$user.profileImage",
          averageScore: { $round: ["$averageScore", 1] },
          totalQuizzes: 1,
          bestScore: { $round: ["$bestScore", 1] },
        },
      },
    ]);

    const ranked = leaderboard.map((entry, i) => ({ ...entry, rank: i + 1 }));

    res
      .status(200)
      .json({ success: true, data: { subject, leaderboard: ranked } });
  } catch (error) {
    logger.error("Subject leaderboard error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error fetching subject leaderboard" });
  }
};
