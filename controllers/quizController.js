import Quiz from "../models/Quiz.js";
import Question from "../models/Question.js";
import File from "../models/File.js";
import logger from "../utils/logger.js";
import axios from "axios";
import { questionGenerationQueue } from "../services/queue.js";

/**
 * @desc    Generate quiz from files
 * @route   POST /api/quizzes/generate
 * @access  Private (Teacher/Admin)
 */
export const generateQuiz = async (req, res) => {
  try {
    const {
      fileIds,
      title,
      numQuestions = 10,
      difficulty = "mixed",
      questionTypes = ["multipleChoice", "trueFalse"],
      topic,
      course,
    } = req.body;

    if (!fileIds || fileIds.length === 0) {
      return res.status(400).json({ success: false, message: "Please provide at least one file" });
    }

    const files = await File.find({
      _id: { $in: fileIds },
      uploadedBy: req.user._id,
      isDeleted: false,
    }).select("+extractedText");

    if (files.length === 0) {
      return res.status(404).json({ success: false, message: "No valid files found" });
    }

    const combinedText = files.map((f) => f.extractedText).filter(Boolean).join("nn");

    if (!combinedText) {
      return res.status(400).json({ success: false, message: "Files have not been processed yet. Please wait a moment and try again." });
    }

    // Create quiz record
    const quiz = await Quiz.create({
      title: title || "Generated Quiz",
      creator: req.user._id,
      sourceFiles: fileIds,
      status: "generating",
      course: course || {},
      settings: { difficulty, timeLimit: 45, passingScore: 70 },
      aiMetadata: { processingStatus: "processing", startedAt: new Date() },
    });

        logger.info(`Quiz ${quiz._id} created u2014 starting generation`);

    // Respond immediately with quizId so frontend can redirect
    res.status(202).json({
      success: true,
      message: "Quiz generation started",
      data: { quizId: quiz._id, status: "generating" },
    });

    // Generate questions in background (non-blocking)
    setImmediate(async () => {
      try {
        const aiResponse = await axios.post(
          `${process.env.PYTHON_AI_SERVICE_URL}/api/generate-questions`,
          {
            text: combinedText,
            num_questions: numQuestions,
            difficulty,
            question_types: questionTypes,
            topics: topic ? [topic] : null,
            context_aware: true,
          },
          { timeout: 300000 } // 5 min
        );

        const questions = aiResponse.data.questions;
        if (!questions || questions.length === 0) throw new Error("No questions generated");

        const questionDocs = await Question.insertMany(
          questions.map((q, index) => {
            let transformedOptions = undefined;
            if (q.type === "multipleChoice" || q.type === "trueFalse") {
              transformedOptions = (q.options || []).map((opt) =>
                typeof opt === "object" && opt.text
                  ? { text: opt.text, isCorrect: opt.isCorrect || false }
                  : { text: String(opt), isCorrect: String(opt) === q.correct_answer }
              );
            }
            return {
              quiz: quiz._id,
              type: q.type,
              text: q.text,
              options: transformedOptions,
              correctAnswer: q.type === "shortAnswer" ? q.correct_answer : undefined,
              explanation: q.explanation,
              points: q.points || 1,
              difficulty: q.difficulty || "medium",
              sourceContext: q.source_context || "",
              topic: q.topic,
              aiGenerated: true,
              isActive: true,
              aiMetadata: { confidence: q.confidence || 0.8, keywords: q.keywords || [] },
              order: index,
            };
          }).filter(Boolean)
        );

        quiz.questions = questionDocs.map((q) => q._id);
        quiz.status = "review";
        quiz.aiMetadata.processingStatus = "completed";
        quiz.aiMetadata.completedAt = new Date();
        if (typeof quiz.updateMetadata === "function") await quiz.updateMetadata();
        else await quiz.save();

        logger.info(`✅ Quiz ${quiz._id} — ${questionDocs.length} questions generated`);

        if (global.io) {
          global.io.to(`user:${quiz.creator}`).emit("quiz:generated", {
            quizId: quiz._id,
            questionsGenerated: questionDocs.length,
          });
        }
      } catch (err) {
        logger.error(`❌ Background generation failed for quiz ${quiz._id}: ${err.message}`);
        await Quiz.findByIdAndUpdate(quiz._id, {
          status: "failed",
          "aiMetadata.processingStatus": "failed",
          "aiMetadata.error": err.message,
        });
        if (global.io) {
          global.io.to(`user:${quiz.creator}`).emit("quiz:failed", {
            quizId: quiz._id,
            error: err.message,
          });
        }
      }
    });

  } catch (error) {
    logger.error("Generate quiz error:", error);
    res.status(500).json({
      success: false,
      message: "Error generating quiz",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};

// Add new endpoint to check generation status
export const getGenerationStatus = async (req, res) => {
  try {
    const { quizId } = req.params;

    const quiz = await Quiz.findById(quizId);
    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check if user owns the quiz
    if (
      quiz.creator.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    // Get queue information if job exists
    let queueInfo = null;
    if (quiz.aiMetadata?.jobId) {
      const job = await questionGenerationQueue.getJob(quiz.aiMetadata.jobId);

      if (job) {
        const state = await job.getState();
        queueInfo = {
          jobId: job.id,
          state: state,
          progress: job.progress(),
          failedReason: job.failedReason,
          timestamp: job.timestamp,
        };
      }
    }

    res.status(200).json({
      success: true,
      data: {
        quizId: quiz._id,
        status: quiz.status,
        aiMetadata: quiz.aiMetadata,
        queueInfo,
        canRetry: quiz.status === "failed",
        estimatedCompletion:
          quiz.status === "queued"
            ? "Processing in queue..."
            : quiz.status === "generating"
              ? "Generating questions..."
              : null,
      },
    });
  } catch (error) {
    logger.error("Get generation status error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching generation status",
    });
  }
};

// Add endpoint to retry failed generation
export const retryGeneration = async (req, res) => {
  try {
    const { quizId } = req.params;

    const quiz = await Quiz.findById(quizId);
    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check if user owns the quiz
    if (
      quiz.creator.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    // Only allow retry if quiz failed
    if (quiz.status !== "failed") {
      return res.status(400).json({
        success: false,
        message: `Cannot retry quiz in ${quiz.status} state`,
      });
    }

    // Get files and text again
    const files = await File.find({
      _id: { $in: quiz.sourceFiles },
      uploadedBy: req.user._id,
      isDeleted: false,
    }).select("+extractedText");

    const combinedText = files
      .map((f) => f.extractedText)
      .filter(Boolean)
      .join("nn");

    // Update quiz status
    quiz.status = "queued";
    quiz.aiMetadata = {
      processingStatus: "queued",
      retryCount: (quiz.aiMetadata?.retryCount || 0) + 1,
      previousError: quiz.aiMetadata?.error,
    };
    await quiz.save();

    // Add new job to queue
    const job = await questionGenerationQueue.add(
      {
        quizId: quiz._id,
        text: combinedText,
        options: {
          numQuestions: quiz.settings?.numQuestions || 10,
          difficulty: quiz.settings?.difficulty || "mixed",
          questionTypes: ["multipleChoice", "trueFalse"],
          topic: quiz.topic,
        },
      },
      {
        jobId: `quiz-retry-${quiz._id}-${Date.now()}`,
      },
    );

    quiz.aiMetadata.jobId = job.id;
    await quiz.save();

    res.status(200).json({
      success: true,
      message: "Quiz generation queued for retry",
      data: {
        quizId: quiz._id,
        jobId: job.id,
        status: "queued",
      },
    });
  } catch (error) {
    logger.error("Retry generation error:", error);
    res.status(500).json({
      success: false,
      message: "Error retrying quiz generation",
    });
  }
};

/**
 * @desc    Get all quizzes
 * @route   GET /api/quizzes
 * @access  Public
 */
export const getQuizzes = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      status,
      difficulty,
      visibility,
      search,
      sortBy = "createdAt",
      order = "desc",
    } = req.query;

    // Build query
    const query = {};

    // Filter by status
    if (status) {
      query.status = status;
    } else {
      // Default: show only published quizzes for non-creators
      if (!req.user || req.user.role === "student") {
        query.status = "published";
      }
    }

    // Filter by difficulty
    if (difficulty) {
      query["settings.difficulty"] = difficulty;
    }

    // Filter by visibility
    if (visibility) {
      query.visibility = visibility;
    } else if (!req.user || req.user.role === "student") {
      // Students can only see public or unlisted quizzes
      query.visibility = { $in: ["public", "unlisted"] };
    }

    // Search
    if (search) {
      query.$or = [
        { title: { $regex: search, $options: "i" } },
        { topics: { $regex: search, $options: "i" } },
      ];
    }

    // If authenticated, show user's own quizzes regardless of status
    if (req.user) {
      const userQuizzesQuery = { creator: req.user._id };
      if (query.$or) {
        query.$or.push(userQuizzesQuery);
      } else {
        delete query.status;
        delete query.visibility;
        query.$or = [
          {
            ...query,
            status: "published",
            visibility: { $in: ["public", "unlisted"] },
          },
          userQuizzesQuery,
        ];
      }
    }

    // Execute query
    const quizzes = await Quiz.find(query)
      .populate("creator", "firstName lastName email")
      .sort({ [sortBy]: order === "desc" ? -1 : 1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .select("-questions"); // Don't send full question list

    const count = await Quiz.countDocuments(query);

    res.status(200).json({
      success: true,
      count: quizzes.length,
      total: count,
      page: parseInt(page),
      pages: Math.ceil(count / limit),
      data: quizzes,
    });
  } catch (error) {
    logger.error("Get quizzes error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching quizzes",
    });
  }
};

/**
 * @desc    Get single quiz
 * @route   GET /api/quizzes/:id
 * @access  Public (with access code check for private)
 */
export const getQuiz = async (req, res) => {
  try {
    const quiz = await Quiz.findById(req.params.id)
      .populate("creator", "firstName lastName title profileImage email")
      .populate({
        path: "questions",
        match: { isActive: { $ne: false } }, // match true OR missing field (insertMany bypasses schema defaults)
        options: { sort: { order: 1 } },
      });

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check if user is creator or admin
    const isCreator =
      req.user && quiz.creator._id.toString() === req.user._id.toString();
    const isAdmin = req.user && req.user.role === "admin";

    // PRIVATE QUIZ ACCESS CONTROL
    if (quiz.visibility === "private" && !isCreator && !isAdmin) {
      const { accessCode } = req.query;

      // No access code provided
      if (!accessCode) {
        return res.status(403).json({
          success: false,
          message: "This quiz is private. Please provide an access code.",
          requiresAccessCode: true,
          quizInfo: {
            title: quiz.title,
            creator: `${quiz.creator.firstName} ${quiz.creator.lastName}`,
            totalQuestions: quiz.totalQuestions,
            timeLimit: quiz.settings.timeLimit,
          },
        });
      }

      // Invalid access code
      if (accessCode.toUpperCase() !== quiz.accessCode) {
        return res.status(403).json({
          success: false,
          message: "Invalid access code. Please check and try again.",
          requiresAccessCode: true,
        });
      }

      // Valid access code - log the access
      logger.info(
        `Private quiz ${quiz._id} accessed with valid code by ${req.user?._id || "anonymous"}`,
      );
    }

    // For students/non-creators, hide answers
    if (!isCreator && !isAdmin && quiz.questions) {
      quiz.questions = quiz.questions
        .filter(
          (q) => q && typeof q === "object" && typeof q.toObject === "function",
        ) // skip unpopulated IDs
        .map((q) => {
          const questionObj = q.toObject();

          // Remove sensitive data
          delete questionObj.correctAnswer;
          delete questionObj.explanation;
          delete questionObj.aiMetadata;
          delete questionObj.sourceContext;

          // Hide which option is correct
          if (questionObj.options) {
            questionObj.options = questionObj.options.map((opt) => ({
              text: opt.text,
              _id: opt._id,
            }));
          }

          return questionObj;
        });
    }

    res.status(200).json({
      success: true,
      data: quiz,
      accessGranted: quiz.visibility === "private" ? true : undefined,
    });
  } catch (error) {
    logger.error("Get quiz error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching quiz",
    });
  }
};

/**
 * @desc    Update quiz
 * @route   PUT /api/quizzes/:id
 * @access  Private (Owner/Admin)
 */
export const updateQuiz = async (req, res) => {
  try {
    let quiz = await Quiz.findById(req.params.id);

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check ownership
    if (
      quiz.creator.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to update this quiz",
      });
    }

    // Update fields
    const allowedFields = [
      "title",
      "description",
      "settings",
      "visibility",
      "course",
    ];
    const updates = {};

    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    });

    quiz = await Quiz.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true,
    });

    logger.info(`Quiz ${quiz._id} updated by user ${req.user._id}`);

    res.status(200).json({
      success: true,
      message: "Quiz updated successfully",
      data: quiz,
    });
  } catch (error) {
    logger.error("Update quiz error:", error);
    res.status(500).json({
      success: false,
      message: "Error updating quiz",
    });
  }
};

/**
 * @desc    Delete quiz
 * @route   DELETE /api/quizzes/:id
 * @access  Private (Owner/Admin)
 */
export const deleteQuiz = async (req, res) => {
  try {
    const quiz = await Quiz.findById(req.params.id);

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check ownership
    if (
      quiz.creator.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to delete this quiz",
      });
    }

    // Archive instead of delete
    quiz.status = "archived";
    quiz.archivedAt = new Date();
    await quiz.save();

    logger.info(`Quiz ${quiz._id} archived by user ${req.user._id}`);

    res.status(200).json({
      success: true,
      message: "Quiz deleted successfully",
      data: {},
    });
  } catch (error) {
    logger.error("Delete quiz error:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting quiz",
    });
  }
};

/**
 * @desc    Publish quiz
 * @route   POST /api/quizzes/:id/publish
 * @access  Private (Owner/Admin)
 */
export const publishQuiz = async (req, res) => {
  try {
    const quiz = await Quiz.findById(req.params.id).populate("questions");

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check ownership
    if (
      quiz.creator.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to publish this quiz",
      });
    }

    // Validate quiz has questions
    if (!quiz.questions || quiz.questions.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot publish quiz without questions",
      });
    }

    // Get visibility from request or default to public
    const visibility = req.body.visibility || quiz.visibility || "public";

    // Generate access code for private quizzes
    if (visibility === "private") {
      if (!quiz.accessCode) {
        quiz.accessCode = await Quiz.generateAccessCode();
      }
    } else {
      // Clear access code for non-private quizzes
      quiz.accessCode = undefined;
    }

    quiz.visibility = visibility;
    quiz.status = "published";
    quiz.publishedAt = new Date();
    await quiz.save();

    // Update user stats
    if (!req.user.stats.quizzesCreated) {
      req.user.stats.quizzesCreated = 0;
    }
    req.user.stats.quizzesCreated += 1;
    await req.user.save();

    logger.info(
      `Quiz ${quiz._id} published as ${visibility} by user ${req.user._id}`,
    );

    res.status(200).json({
      success: true,
      message: `Quiz published successfully as ${visibility}`,
      data: {
        quizId: quiz._id,
        visibility: quiz.visibility,
        accessCode: visibility === "private" ? quiz.accessCode : undefined,
        status: quiz.status,
        shareUrl: `${process.env.CLIENT_URL}/quiz/${quiz._id}`,
        accessUrl:
          visibility === "private"
            ? `${process.env.CLIENT_URL}/quiz/${quiz._id}?accessCode=${quiz.accessCode}`
            : undefined,
      },
    });
  } catch (error) {
    logger.error("Publish quiz error:", error);
    res.status(500).json({
      success: false,
      message: "Error publishing quiz",
    });
  }
};

/**
 * @desc    Get quiz by access code
 * @route   POST /api/quizzes/access-code
 * @access  Public
 */
export const getQuizByAccessCode = async (req, res) => {
  try {
    const { accessCode } = req.body;

    if (!accessCode) {
      return res.status(400).json({
        success: false,
        message: "Access code is required",
      });
    }

    const quiz = await Quiz.findOne({
      accessCode: accessCode.toUpperCase(),
      status: "published",
      visibility: "private",
    })
      .populate("creator", "firstName lastName title profileImage")
      .populate({
        path: "questions",
        match: { isActive: { $ne: false } }, // match true OR missing field
        options: { sort: { order: 1 } },
      });

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message:
          "No quiz found with this access code. Please check and try again.",
      });
    }

    // Hide answers from questions
    quiz.questions = quiz.questions
      .filter(
        (q) => q && typeof q === "object" && typeof q.toObject === "function",
      )
      .map((q) => {
        const questionObj = q.toObject();
        delete questionObj.correctAnswer;
        delete questionObj.explanation;
        delete questionObj.aiMetadata;
        delete questionObj.sourceContext;

        if (questionObj.options) {
          questionObj.options = questionObj.options.map((opt) => ({
            text: opt.text,
            _id: opt._id,
          }));
        }

        return questionObj;
      });

    logger.info(`Quiz ${quiz._id} accessed via access code: ${accessCode}`);

    res.status(200).json({
      success: true,
      message: "Quiz found successfully",
      data: quiz,
    });
  } catch (error) {
    logger.error("Get quiz by access code error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching quiz",
    });
  }
};

/**
 * @desc    Update quiz visibility and access code
 * @route   PUT /api/quizzes/:id/visibility
 * @access  Private (Owner/Admin)
 */
export const updateQuizVisibility = async (req, res) => {
  try {
    const { visibility, regenerateCode } = req.body;

    if (!["public", "private", "unlisted"].includes(visibility)) {
      return res.status(400).json({
        success: false,
        message: "Invalid visibility option",
      });
    }

    const quiz = await Quiz.findById(req.params.id);

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check ownership
    if (
      quiz.creator.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    quiz.visibility = visibility;

    // Generate or regenerate access code for private quizzes
    if (visibility === "private") {
      if (!quiz.accessCode || regenerateCode) {
        quiz.accessCode = await Quiz.generateAccessCode();
      }
    } else {
      // Clear access code for non-private quizzes
      quiz.accessCode = undefined;
    }

    await quiz.save();

    logger.info(`Quiz ${quiz._id} visibility changed to ${visibility}`);

    res.status(200).json({
      success: true,
      message: "Quiz visibility updated",
      data: {
        quizId: quiz._id,
        visibility: quiz.visibility,
        accessCode: visibility === "private" ? quiz.accessCode : undefined,
      },
    });
  } catch (error) {
    logger.error("Update quiz visibility error:", error);
    res.status(500).json({
      success: false,
      message: "Error updating quiz visibility",
    });
  }
};

/**
 * @desc    Get current user's quizzes
 * @route   GET /api/quizzes/my-quizzes
 * @access  Private
 */
export const getMyQuizzes = async (req, res) => {
  try {
    logger.info(`Fetching quizzes for user: ${req.user._id}`);

    const {
      page = 1,
      limit = 20,
      status,
      sortBy = "createdAt",
      sortOrder = "desc",
      search,
    } = req.query;

    // Build query - only user's own quizzes
    const query = { creator: req.user._id };

    // Optional filters
    if (
      status &&
      ["draft", "published", "archived", "generating"].includes(status)
    ) {
      query.status = status;
    }

    // Search filter
    if (search) {
      query.$or = [
        { title: { $regex: search, $options: "i" } },
        { description: { $regex: search, $options: "i" } },
        { topics: { $regex: search, $options: "i" } },
      ];
    }

    // Build sort
    const sort = {};
    sort[sortBy] = sortOrder === "desc" ? -1 : 1;

    // Pagination
    const pageNum = parseInt(page);
    const limitNum = parseInt(limit);
    const skip = (pageNum - 1) * limitNum;

    // Execute query
    const quizzes = await Quiz.find(query)
      .populate("creator", "firstName lastName email")
      .sort(sort)
      .skip(skip)
      .limit(limitNum)
      .lean();

    // Get total count
    const total = await Quiz.countDocuments(query);

    // Calculate totals by status
    const statusCounts = await Quiz.aggregate([
      { $match: { creator: req.user._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);

    const stats = {};
    statusCounts.forEach((stat) => {
      stats[stat._id] = stat.count;
    });

    logger.info(`Found ${quizzes.length} quizzes for user ${req.user._id}`);

    res.status(200).json({
      success: true,
      count: quizzes.length,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      stats,
      data: quizzes,
    });
  } catch (error) {
    logger.error("Get my quizzes error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching user quizzes",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
};
export default {
  generateQuiz,
  getQuizzes,
  getMyQuizzes,
  getQuiz,
  updateQuiz,
  deleteQuiz,
  publishQuiz,
  getQuizByAccessCode,
  updateQuizVisibility,
};