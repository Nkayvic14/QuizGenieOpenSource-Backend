import QuizAttempt from "../models/QuizAttempt.js";
import Quiz from "../models/Quiz.js";
import Question from "../models/Question.js";
import logger from "../utils/logger.js";
import crypto from "crypto";

/**
 * @desc    Start quiz attempt with access code validation
 * @route   POST /api/attempts/start
 * @access  Public/Private
 */
export const startAttempt = async (req, res) => {
  try {
    console.log("🚀 Start attempt request received:", {
      body: req.body,
      user: req.user || "No user (anonymous/optionalAuth)",
      isAuthenticated: !!req.user,
      headers: req.headers,
    });

    const { quizId, accessCode } = req.body;

    if (!quizId) {
      return res.status(400).json({
        success: false,
        message: "Quiz ID is required",
      });
    }

    // Find quiz and populate creator
    const quiz = await Quiz.findById(quizId).populate(
      "creator",
      "firstName lastName",
    );

    if (!quiz) {
      console.log(`❌ Quiz not found: ${quizId}`);
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    console.log(`✅ Quiz found: ${quiz.title}, Visibility: ${quiz.visibility}`);

    // Check if quiz is private and requires access code
    if (quiz.visibility === "private") {
      console.log(`🔒 Private quiz detected, checking access code...`);

      if (!accessCode) {
        console.log(`❌ No access code provided for private quiz`);
        return res.status(403).json({
          success: false,
          message: "This quiz requires an access code",
          requiresAccessCode: true,
          quizInfo: {
            title: quiz.title,
            creator: `${quiz.creator?.firstName || ""} ${quiz.creator?.lastName || ""}`,
            totalQuestions: quiz.totalQuestions,
            timeLimit: quiz.settings?.timeLimit,
          },
        });
      }

      console.log(
        `📝 Access code provided: ${accessCode}, Expected: ${quiz.accessCode}`,
      );

      // Validate access code
      if (accessCode.toUpperCase() !== quiz.accessCode) {
        console.log(
          `❌ Invalid access code: ${accessCode} !== ${quiz.accessCode}`,
        );
        return res.status(403).json({
          success: false,
          message: "Invalid access code",
          requiresAccessCode: true,
        });
      }

      console.log(`✅ Access code verified successfully`);
    }

    // Handle both authenticated and anonymous users
    const userId = req.user ? req.user._id : null;
    const isAnonymous = !userId;

    console.log("👤 User info:", {
      userId,
      isAnonymous,
      userName: req.user
        ? `${req.user.firstName} ${req.user.lastName}`
        : "Anonymous",
    });

    // Get next attempt number
    const anonymousId = isAnonymous
      ? crypto.randomBytes(16).toString("hex")
      : null;
    const attemptNumber = await QuizAttempt.getNextAttemptNumber(
      quizId,
      userId,
      anonymousId,
    );

    console.log(
      `📊 Attempt number: ${attemptNumber}, Anonymous ID: ${anonymousId}`,
    );

    // Calculate total points
    const questions = await Question.find({ quiz: quizId });
    const totalPoints = questions.reduce((sum, q) => sum + (q.points || 1), 0);

    console.log(
      `📝 Found ${questions.length} questions, Total points: ${totalPoints}`,
    );

    // Create attempt data
    const attemptData = {
      quiz: quizId,
      status: "in-progress", // ✅ Must match schema enum
      startedAt: new Date(),
      answers: [],
      totalPoints: totalPoints,
      attemptNumber: attemptNumber,
      ...(userId && { user: userId }),
      ...(isAnonymous && {
        isAnonymous: true,
        anonymousId: anonymousId,
      }),
      // Add device info
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
      deviceType: getDeviceType(req.headers["user-agent"]),
    };

    console.log(
      "📦 Creating attempt with data:",
      JSON.stringify(attemptData, null, 2),
    );

    const attempt = await QuizAttempt.create(attemptData);

    console.log(`🎉 Attempt created successfully: ${attempt._id}`);
    console.log("Attempt details:", {
      _id: attempt._id,
      quiz: attempt.quiz,
      user: attempt.user,
      status: attempt.status,
      attemptNumber: attempt.attemptNumber,
    });

    res.status(201).json({
      success: true,
      message: "Attempt started successfully",
      data: {
        _id: attempt._id,
        quiz: attempt.quiz,
        user: attempt.user,
        status: attempt.status,
        startedAt: attempt.startedAt,
        attemptNumber: attempt.attemptNumber,
        isAnonymous: attempt.isAnonymous,
      },
    });
  } catch (error) {
    console.error("🔥 Start attempt error:", error);
    console.error("🔥 Error name:", error.name);
    console.error("🔥 Error message:", error.message);
    console.error("🔥 Error stack:", error.stack);

    // Provide more helpful error message
    let errorMessage = "Error starting attempt";
    let statusCode = 500;

    if (error.name === "ValidationError") {
      errorMessage = `Validation error: ${Object.values(error.errors)
        .map((e) => e.message)
        .join(", ")}`;
      statusCode = 400;
    } else if (error.name === "CastError") {
      errorMessage = `Invalid data format: ${error.message}`;
      statusCode = 400;
    } else if (error.code === 11000) {
      errorMessage = "Duplicate attempt detected";
      statusCode = 409;
    } else if (error.message && error.message.includes("not found")) {
      errorMessage = error.message;
      statusCode = 404;
    }

    console.error("🔥 Final error response:", { errorMessage, statusCode });

    res.status(statusCode).json({
      success: false,
      message: errorMessage,
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

// Helper function for device type
function getDeviceType(userAgent) {
  if (!userAgent) return null;

  if (/mobile/i.test(userAgent)) return "mobile";
  if (/tablet|ipad/i.test(userAgent)) return "tablet";
  return "desktop";
}

/**
 * @desc    Verify access code before starting quiz
 * @route   POST /api/attempts/verify-access
 * @access  Public
 */
export const verifyAccessCode = async (req, res) => {
  try {
    const { quizId, accessCode } = req.body;

    if (!quizId || !accessCode) {
      return res.status(400).json({
        success: false,
        message: "Quiz ID and access code are required",
      });
    }

    const quiz = await Quiz.findById(quizId)
      .select(
        "title visibility accessCode status settings totalQuestions creator",
      )
      .populate("creator", "firstName lastName");

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    if (quiz.status !== "published") {
      return res.status(400).json({
        success: false,
        message: "This quiz is not available",
      });
    }

    if (quiz.visibility !== "private") {
      return res.status(400).json({
        success: false,
        message: "This quiz does not require an access code",
      });
    }

    // Verify access code
    if (accessCode.toUpperCase() !== quiz.accessCode) {
      return res.status(403).json({
        success: false,
        message: "Invalid access code",
        attemptsRemaining: true,
      });
    }

    // Access code is valid
    res.status(200).json({
      success: true,
      message: "Access code verified successfully",
      data: {
        quizId: quiz._id,
        title: quiz.title,
        creator: `${quiz.creator.firstName} ${quiz.creator.lastName}`,
        totalQuestions: quiz.totalQuestions,
        timeLimit: quiz.settings.timeLimit,
        passingScore: quiz.settings.passingScore,
        canStart: true,
      },
    });
  } catch (error) {
    logger.error("Verify access code error:", error);
    res.status(500).json({
      success: false,
      message: "Error verifying access code",
    });
  }
};

/**
 * @desc    Submit answer for a question
 * @route   POST /api/attempts/:id/answer
 * @access  Public/Private
 */
export const submitAnswer = async (req, res) => {
  try {
    const { questionId, answer, timeTaken, isFlagged } = req.body;

    console.log("📝 Submit answer request:", {
      attemptId: req.params.id,
      questionId,
      answer,
      timeTaken,
      isFlagged,
    });

    const attempt = await QuizAttempt.findById(req.params.id);

    if (!attempt) {
      return res.status(404).json({
        success: false,
        message: "Attempt not found",
      });
    }

    // Verify ownership
    if (
      !attempt.isAnonymous &&
      (!req.user || attempt.user.toString() !== req.user._id.toString())
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    // Check if already submitted
    if (attempt.status === "completed") {
      return res.status(400).json({
        success: false,
        message: "Quiz already submitted",
      });
    }

    // Get question
    const question = await Question.findById(questionId);

    if (!question) {
      return res.status(404).json({
        success: false,
        message: "Question not found",
      });
    }

    // Check if answer is correct
    const isCorrect = question.checkAnswer(answer);
    console.log(`✅ Answer correct? ${isCorrect}`);

    // Update answer in attempt
    const answerIndex = attempt.answers.findIndex(
      (a) => a.question && a.question.toString() === questionId,
    );

    if (answerIndex !== -1) {
      // Update existing answer
      attempt.answers[answerIndex] = {
        ...attempt.answers[answerIndex].toObject(),
        userAnswer: answer,
        isCorrect,
        timeTaken: timeTaken || 0,
        isFlagged: isFlagged || false,
      };
      console.log(`📝 Updated existing answer at index ${answerIndex}`);
    } else {
      // Add new answer
      attempt.answers.push({
        question: questionId,
        userAnswer: answer,
        isCorrect,
        timeTaken: timeTaken || 0,
        isFlagged: isFlagged || false,
      });
      console.log(`➕ Added new answer for question ${questionId}`);
    }

    await attempt.save();
    console.log(`💾 Attempt saved with ${attempt.answers.length} answers`);

    res.status(200).json({
      success: true,
      message: "Answer submitted",
      data: {
        questionId,
        isCorrect,
        saved: true,
      },
    });
  } catch (error) {
    console.error("🔥 Submit answer error:", error);
    logger.error("Submit answer error:", error);
    res.status(500).json({
      success: false,
      message: "Error submitting answer",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

/**
 * @desc    Submit/Complete quiz attempt
 * @route   POST /api/attempts/:id/submit
 * @access  Public/Private
 */
export const submitAttempt = async (req, res) => {
  console.log("📤 === SUBMIT ATTEMPT DEBUG ===");
  console.log("Attempt ID:", req.params.id);
  console.log("Request body:", req.body);
  console.log("Answers received:", req.body.answers);
  console.log("Answers type:", typeof req.body.answers);
  console.log("Answers is array?", Array.isArray(req.body.answers));
  console.log("=== END DEBUG ===");

  try {
    const attempt = await QuizAttempt.findById(req.params.id);

    if (!attempt) {
      return res.status(404).json({
        success: false,
        message: "Attempt not found",
      });
    }

    // Verify ownership
    if (
      !attempt.isAnonymous &&
      (!req.user || attempt.user.toString() !== req.user._id.toString())
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    // Check if already submitted
    if (attempt.status === "completed") {
      return res.status(400).json({
        success: false,
        message: "Quiz already submitted",
      });
    }

    // ✅ FIX: Save answers from request body if provided
    if (req.body.answers && Array.isArray(req.body.answers)) {
      console.log(`📝 Saving ${req.body.answers.length} answers to attempt`);

      // Process each answer from the request
      for (const answerData of req.body.answers) {
        const { questionId, userAnswer, isFlagged } = answerData;

        // Find the question
        const question = await Question.findById(questionId);
        if (!question) {
          console.log(`⚠️ Question not found: ${questionId}`);
          continue;
        }

        // Check if answer is correct
        const isCorrect = question.checkAnswer(userAnswer);

        // Find existing answer or create new one
        const existingAnswerIndex = attempt.answers.findIndex(
          (a) => a.question && a.question.toString() === questionId,
        );

        if (existingAnswerIndex !== -1) {
          // Update existing answer
          attempt.answers[existingAnswerIndex] = {
            ...attempt.answers[existingAnswerIndex].toObject(),
            userAnswer,
            isCorrect,
            isFlagged: isFlagged || false,
            timeTaken: answerData.timeTaken || 0,
          };
        } else {
          // Add new answer
          attempt.answers.push({
            question: questionId,
            userAnswer,
            isCorrect,
            isFlagged: isFlagged || false,
            timeTaken: answerData.timeTaken || 0,
          });
        }
      }

      console.log(`✅ Updated attempt with ${attempt.answers.length} answers`);
    }

    // Mark as completed
    attempt.status = "completed";
    attempt.submittedAt = new Date();

    // Calculate total time
    const timeDiff = attempt.submittedAt - attempt.startedAt;
    attempt.timeSpent = Math.floor(timeDiff / 1000); // Convert to seconds

    // ✅ Also update time spent from request if provided
    if (req.body.timeSpent) {
      attempt.timeSpent = req.body.timeSpent;
      console.log(`⏱️ Using time spent from request: ${req.body.timeSpent}s`);
    }

    // Save the attempt with updated answers
    await attempt.save();
    console.log(`💾 Attempt saved with answers:`, attempt.answers);

    // Calculate score
    const score = await attempt.calculateScore();
    console.log(`📊 Score calculated: ${score}%`);

    // Calculate percentile
    await attempt.calculatePercentile();

    // Update quiz statistics
    const quiz = await Quiz.findById(attempt.quiz);
    await quiz.updateStats(score, attempt.timeSpent, true);

    // Update question statistics
    for (const answer of attempt.answers) {
      const question = await Question.findById(answer.question);
      if (question) {
        await question.updateStats(answer.isCorrect, answer.timeTaken);
      }
    }

    // Update user stats + streak if authenticated
    if (req.user) {
      req.user.stats.quizzesTaken += 1;
      const totalScore =
        req.user.stats.averageScore * (req.user.stats.quizzesTaken - 1) + score;
      req.user.stats.averageScore = Math.round(
        totalScore / req.user.stats.quizzesTaken,
      );

      // Update streak on quiz completion
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const lastActivity = req.user.streak?.lastActivityDate
        ? new Date(req.user.streak.lastActivityDate)
        : null;
      if (lastActivity) lastActivity.setHours(0, 0, 0, 0);

      if (!req.user.streak)
        req.user.streak = { current: 0, longest: 0, lastActivityDate: null };

      if (!lastActivity) {
        req.user.streak.current = 1;
      } else {
        const diffDays = Math.round(
          (today - lastActivity) / (1000 * 60 * 60 * 24),
        );
        if (diffDays === 1) req.user.streak.current += 1;
        else if (diffDays > 1) req.user.streak.current = 1;
      }
      req.user.streak.lastActivityDate = today;
      if (req.user.streak.current > (req.user.streak.longest || 0)) {
        req.user.streak.longest = req.user.streak.current;
      }

      await req.user.save();
    }

    logger.info(`Quiz attempt ${attempt._id} completed with score ${score}%`);

    // Emit socket event
    if (req.user && global.io) {
      global.io.to(`user:${req.user._id}`).emit("attempt:completed", {
        attemptId: attempt._id,
        score,
        isPassed: attempt.isPassed,
      });
    }

    // Get detailed results — include all fields needed for the results page
    await attempt.populate([
      { path: "quiz", select: "title settings" },
      {
        path: "answers.question",
        select: "text type options correctAnswer explanation difficulty points",
      },
    ]);

    res.status(200).json({
      success: true,
      message: "Quiz submitted successfully",
      data: attempt,
    });
  } catch (error) {
    console.error("🔥 Submit attempt error:", error);
    console.error("🔥 Error stack:", error.stack);
    logger.error("Submit attempt error:", error);
    res.status(500).json({
      success: false,
      message: "Error submitting quiz",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

/**
 * @desc    Get attempt details
 * @route   GET /api/attempts/:id
 * @access  Public/Private
 */
export const getAttempt = async (req, res) => {
  try {
    const attempt = await QuizAttempt.findById(req.params.id)
      .populate("quiz", "title settings")
      .populate({
        path: "answers.question",
        select: "text type options correctAnswer explanation difficulty points",
      });

    if (!attempt) {
      return res.status(404).json({
        success: false,
        message: "Attempt not found",
      });
    }

    // Verify ownership
    if (
      !attempt.isAnonymous &&
      (!req.user || attempt.user.toString() !== req.user._id.toString())
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    res.status(200).json({
      success: true,
      data: attempt,
    });
  } catch (error) {
    logger.error("Get attempt error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching attempt",
    });
  }
};

/**
 * @desc    Get quiz attempts for creator
 * @route   GET /api/attempts/quiz/:quizId
 * @access  Private (Creator/Admin)
 */
export const getQuizAttempts = async (req, res) => {
  try {
    const quiz = await Quiz.findById(req.params.quizId);

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check if user is creator or admin
    const isCreator = quiz.creator.toString() === req.user._id.toString();
    const isAdmin = req.user.role === "admin";

    if (!isCreator && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to view these attempts",
      });
    }

    const {
      page = 1,
      limit = 20,
      status = "completed",
      sortBy = "submittedAt",
      order = "desc",
    } = req.query;

    const query = {
      quiz: req.params.quizId,
    };

    if (status) {
      query.status = status;
    }

    const attempts = await QuizAttempt.find(query)
      .populate("user", "firstName lastName email")
      .sort({ [sortBy]: order === "desc" ? -1 : 1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await QuizAttempt.countDocuments(query);

    res.status(200).json({
      success: true,
      count: attempts.length,
      total,
      page: parseInt(page),
      pages: Math.ceil(total / limit),
      data: attempts,
    });
  } catch (error) {
    logger.error("Get quiz attempts error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching attempts",
    });
  }
};

/**
 * @desc    Get user's attempts
 * @route   GET /api/attempts/my-attempts
 * @access  Private
 */
export const getMyAttempts = async (req, res) => {
  try {
    const attempts = await QuizAttempt.find({
      user: req.user._id,
      status: "completed",
    })
      .populate("quiz", "title totalQuestions")
      .sort({ submittedAt: -1 })
      .limit(50);

    res.status(200).json({
      success: true,
      count: attempts.length,
      data: attempts,
    });
  } catch (error) {
    logger.error("Get my attempts error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching attempts",
    });
  }
};

export const updateAttempt = async (req, res) => {
  try {
    const { answers, flaggedQuestions, currentQuestion, timeRemaining } =
      req.body;

    console.log("📝 Update attempt request:", {
      attemptId: req.params.id,
      answersCount: answers?.length || 0,
      flaggedQuestionsCount: flaggedQuestions?.length || 0,
    });

    const attempt = await QuizAttempt.findById(req.params.id);

    if (!attempt) {
      return res.status(404).json({
        success: false,
        message: "Attempt not found",
      });
    }

    // Verify ownership
    if (
      !attempt.isAnonymous &&
      (!req.user || attempt.user.toString() !== req.user._id.toString())
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    // Check if already submitted
    if (attempt.status === "completed") {
      return res.status(400).json({
        success: false,
        message: "Quiz already submitted",
      });
    }

    // Update answers if provided
    if (answers && Array.isArray(answers)) {
      console.log(`📝 Processing ${answers.length} answers for update`);

      for (const answerData of answers) {
        const { questionId, userAnswer, isFlagged } = answerData;

        // Find existing answer
        const existingAnswerIndex = attempt.answers.findIndex(
          (a) => a.question && a.question.toString() === questionId,
        );

        if (existingAnswerIndex !== -1) {
          // Update existing answer
          attempt.answers[existingAnswerIndex].userAnswer = userAnswer;
          attempt.answers[existingAnswerIndex].isFlagged = isFlagged || false;
        } else {
          // Add new answer (without checking correctness for now)
          attempt.answers.push({
            question: questionId,
            userAnswer,
            isFlagged: isFlagged || false,
          });
        }
      }
    }

    await attempt.save();

    res.status(200).json({
      success: true,
      message: "Attempt progress saved",
      data: {
        answersCount: attempt.answers.length,
        savedAt: new Date(),
      },
    });
  } catch (error) {
    console.error("Update attempt error:", error);
    res.status(500).json({
      success: false,
      message: "Error saving progress",
    });
  }
};

// Helper functions
function shuffleArray(array) {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// Export all functions
export default {
  startAttempt,
  verifyAccessCode,
  submitAnswer,
  submitAttempt,
  getAttempt,
  getQuizAttempts,
  getMyAttempts,
  updateAttempt,
};

/**
 * @desc    Get AI explanation for a wrong answer
 * @route   POST /api/attempts/:id/explain
 * @access  Private
 */
export const explainAnswer = async (req, res) => {
  try {
    const { questionId } = req.body;
    const attempt = await QuizAttempt.findById(req.params.id).populate({
      path: "answers.question",
      select: "text type options correctAnswer explanation",
    });

    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    // Find the specific answer
    const answerEntry = attempt.answers.find(
      (a) => a.question?._id?.toString() === questionId,
    );

    if (!answerEntry) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found in attempt" });
    }

    const question = answerEntry.question;
    const userAnswer =
      answerEntry.userAnswer ||
      answerEntry.selectedAnswer ||
      answerEntry.textAnswer ||
      "No answer given";
    const correctAnswer = question.correctAnswer;

    // Build a prompt for explanation
    const prompt = `A student answered a quiz question incorrectly. Explain clearly and helpfully why their answer was wrong and why the correct answer is right.

Question: ${question.text}
Student's Answer: ${userAnswer}
Correct Answer: ${correctAnswer}
${question.explanation ? `Official Explanation: ${question.explanation}` : ""}

Provide a concise, encouraging explanation (2-4 sentences) that helps the student understand the concept. Be supportive, not critical.`;

    // Use the AI service if available, otherwise fall back to a structured response
    let explanation = "";
    try {
      const axios = (await import("axios")).default;
      const AI_URL =
        process.env.PYTHON_AI_SERVICE_URL || "http://localhost:8000";
      const aiResponse = await axios.post(`${AI_URL}/api/explain`, { prompt });
      explanation = aiResponse.data?.explanation || aiResponse.data?.text || "";
    } catch {
      // Fallback: Use official explanation or construct one
      explanation =
        question.explanation ||
        `The correct answer is "${correctAnswer}". Review this topic in your study materials for a deeper understanding.`;
    }

    res.status(200).json({
      success: true,
      data: {
        questionText: question.text,
        userAnswer,
        correctAnswer,
        explanation,
      },
    });
  } catch (error) {
    logger.error("Explain answer error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error generating explanation" });
  }
};
