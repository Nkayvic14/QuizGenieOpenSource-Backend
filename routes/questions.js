import express from "express";
import { protect } from "../middleware/auth.js";
import { authorize } from "../middleware/roleCheck.js";
import Question from "../models/Question.js";
import Quiz from "../models/Quiz.js";

const router = express.Router();

// Get questions for a quiz
router.get("/:quizId", async (req, res) => {
  try {
    const questions = await Question.find({
      quiz: req.params.quizId,
      isActive: true,
    }).sort({ order: 1 });

    res.json({ success: true, data: questions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Update a question - REMOVED authorize middleware, keeping only ownership check
router.put("/:id", protect, async (req, res) => {
  // REMOVED: authorize("teacher", "admin")
  try {
    const question = await Question.findById(req.params.id);

    if (!question) {
      return res.status(404).json({
        success: false,
        message: "Question not found",
      });
    }

    // Check if user owns the quiz this question belongs to
    const quiz = await Quiz.findById(question.quiz);
    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Check ownership - ANY authenticated user who owns the quiz can update
    if (
      quiz.creator.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to update this question",
      });
    }

    // Update question fields
    const {
      text,
      type,
      points,
      difficulty,
      explanation,
      correctAnswer,
      options,
    } = req.body;

    const updateData = {};
    if (text !== undefined) updateData.text = text;
    if (type !== undefined) updateData.type = type;
    if (points !== undefined) updateData.points = points;
    if (difficulty !== undefined) updateData.difficulty = difficulty;
    if (explanation !== undefined) updateData.explanation = explanation;

    // For multiple choice questions
    if (options !== undefined) {
      updateData.options = options.map((opt) => ({
        text: opt.text,
        isCorrect: opt.isCorrect || false,
      }));

      // Set correct answer from options
      const correctOption = options.find((opt) => opt.isCorrect);
      if (correctOption) {
        updateData.correctAnswer = correctOption.text;
      }
    } else if (correctAnswer !== undefined) {
      // For short answer questions
      updateData.correctAnswer = correctAnswer;
    }

    const updatedQuestion = await Question.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true },
    );

    // Update quiz metadata
    await quiz.updateMetadata();

    res.status(200).json({
      success: true,
      message: "Question updated successfully",
      data: updatedQuestion,
    });
  } catch (error) {
    console.error("Update question error:", error);
    res.status(500).json({
      success: false,
      message: "Error updating question",
    });
  }
});

// Delete a question - REMOVED authorize middleware, keeping only ownership check
router.delete(
  "/:id",
  protect, // REMOVED: authorize("teacher", "admin")
  async (req, res) => {
    try {
      const question = await Question.findById(req.params.id);

      if (!question) {
        return res.status(404).json({
          success: false,
          message: "Question not found",
        });
      }

      // Check if user owns the quiz
      const quiz = await Quiz.findById(question.quiz);
      if (!quiz) {
        return res.status(404).json({
          success: false,
          message: "Quiz not found",
        });
      }

      if (
        quiz.creator.toString() !== req.user._id.toString() &&
        req.user.role !== "admin"
      ) {
        return res.status(403).json({
          success: false,
          message: "Not authorized to delete this question",
        });
      }

      // Soft delete the question
      question.isActive = false;
      await question.save();

      // Remove question from quiz's questions array
      await Quiz.findByIdAndUpdate(question.quiz, {
        $pull: { questions: question._id },
      });

      // Update quiz metadata
      await quiz.updateMetadata();

      res.status(200).json({
        success: true,
        message: "Question deleted successfully",
      });
    } catch (error) {
      console.error("Delete question error:", error);
      res.status(500).json({
        success: false,
        message: "Error deleting question",
      });
    }
  },
);

// Flag question (Students)
router.post("/:id/flag", protect, async (req, res) => {
  try {
    const question = await Question.findById(req.params.id);

    if (!question) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    }

    question.isFlagged = true;
    question.flagReason = req.body.reason;
    question.stats.flaggedCount += 1;
    await question.save();

    res.json({ success: true, message: "Question flagged for review" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
