import Quiz from "../models/Quiz.js";
import QuizAttempt from "../models/QuizAttempt.js";
import User from "../models/User.js";
import crypto from "crypto";
import logger from "../utils/logger.js";

/**
 * @desc    Generate a challenge link for a quiz attempt
 * @route   POST /api/challenges/create
 * @access  Private
 */
export const createChallenge = async (req, res) => {
  try {
    const { quizId, attemptId } = req.body;

    const quiz = await Quiz.findById(quizId);
    if (!quiz) {
      return res
        .status(404)
        .json({ success: false, message: "Quiz not found" });
    }

    // Get challenger's score
    let challengerScore = null;
    if (attemptId) {
      const attempt = await QuizAttempt.findById(attemptId);
      if (attempt && attempt.user?.toString() === req.user._id.toString()) {
        challengerScore = attempt.score;
      }
    }

    // Generate unique token
    const challengeToken = crypto.randomBytes(16).toString("hex");

    // Save to quiz
    quiz.challengeToken = challengeToken;
    quiz.challengeCreatedAt = new Date();
    await quiz.save();

    // Track challenge issued
    await User.findByIdAndUpdate(req.user._id, {
      $inc: { challengesIssued: 1 },
    });

    const challengeLink = `${process.env.FRONTEND_URL || "http://localhost:5173"}/challenge/${challengeToken}`;

    res.status(200).json({
      success: true,
      data: {
        challengeToken,
        challengeLink,
        quizTitle: quiz.title,
        challengerScore,
      },
    });
  } catch (error) {
    logger.error("Create challenge error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error creating challenge" });
  }
};

/**
 * @desc    Get challenge info from token
 * @route   GET /api/challenges/:token
 * @access  Private
 */
export const getChallengeByToken = async (req, res) => {
  try {
    const { token } = req.params;

    const quiz = await Quiz.findOne({ challengeToken: token })
      .select(
        "title course settings totalQuestions stats challengeCreatedAt creator challengeToken",
      )
      .populate("creator", "firstName lastName");

    if (!quiz) {
      return res
        .status(404)
        .json({ success: false, message: "Challenge not found or expired" });
    }

    // Get the challenger's best score (quiz creator's score)
    const challengerAttempt = await QuizAttempt.findOne({
      quiz: quiz._id,
      user: quiz.creator._id,
      status: "completed",
    })
      .sort({ score: -1 })
      .select("score isPassed timeSpent submittedAt");

    // Check if current user has already attempted
    let myBestAttempt = null;
    if (req.user) {
      myBestAttempt = await QuizAttempt.findOne({
        quiz: quiz._id,
        user: req.user._id,
        status: "completed",
      })
        .sort({ score: -1 })
        .select("score isPassed timeSpent");
    }

    res.status(200).json({
      success: true,
      data: {
        quiz: {
          id: quiz._id,
          title: quiz.title,
          totalQuestions: quiz.totalQuestions,
          timeLimit: quiz.settings?.timeLimit,
          passingScore: quiz.settings?.passingScore,
        },
        challenger: {
          name: `${quiz.creator.firstName} ${quiz.creator.lastName}`,
          score: challengerAttempt?.score || null,
          isPassed: challengerAttempt?.isPassed || false,
          timeSpent: challengerAttempt?.timeSpent || null,
        },
        myBestAttempt,
        issuedAt: quiz.challengeCreatedAt,
      },
    });
  } catch (error) {
    logger.error("Get challenge error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error fetching challenge" });
  }
};

/**
 * @desc    Get challenge results comparison (after completing)
 * @route   GET /api/challenges/:token/result/:attemptId
 * @access  Private
 */
export const getChallengeResult = async (req, res) => {
  try {
    const { token, attemptId } = req.params;

    const quiz = await Quiz.findOne({ challengeToken: token }).populate(
      "creator",
      "firstName lastName",
    );

    if (!quiz) {
      return res
        .status(404)
        .json({ success: false, message: "Challenge not found" });
    }

    // Challenger's best score
    const challengerAttempt = await QuizAttempt.findOne({
      quiz: quiz._id,
      user: quiz.creator._id,
      status: "completed",
    }).sort({ score: -1 });

    // Accepter's attempt
    const myAttempt = await QuizAttempt.findById(attemptId);
    if (!myAttempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const challengerScore = challengerAttempt?.score || 0;
    const myScore = myAttempt.score;
    const iWon = myScore > challengerScore;

    // If won, update user's challengesWon count
    if (iWon && req.user) {
      await User.findByIdAndUpdate(req.user._id, {
        $inc: { challengesWon: 1 },
      });
    }

    res.status(200).json({
      success: true,
      data: {
        quizTitle: quiz.title,
        challenger: {
          name: `${quiz.creator.firstName} ${quiz.creator.lastName}`,
          score: challengerScore,
        },
        me: {
          score: myScore,
          isPassed: myAttempt.isPassed,
          timeSpent: myAttempt.timeSpent,
        },
        iWon,
        scoreDiff: Math.abs(myScore - challengerScore),
      },
    });
  } catch (error) {
    logger.error("Get challenge result error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error fetching challenge result" });
  }
};
