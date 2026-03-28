import express from "express";
import { protect, optionalAuth } from "../middleware/auth.js";
import { canManageQuiz } from "../middleware/roleCheck.js";
import {
  generateQuiz,
  getQuizzes,
  getQuiz,
  getMyQuizzes,
  updateQuiz,
  deleteQuiz,
  publishQuiz,
  getQuizByAccessCode,
  getGenerationStatus, // Add this
  retryGeneration, // Add this
} from "../controllers/quizController.js";
import { validate, createQuizValidation } from "../utils/validators.js";
import questionRoutes from "./questions.js";

const router = express.Router();

// Mount question routes
router.use(
  "/:quizId/questions",
  (req, res, next) => {
    req.quizId = req.params.quizId;
    next();
  },
  questionRoutes,
);

// Queue-related routes
router.get("/:quizId/generation-status", protect, getGenerationStatus);
router.post("/:quizId/retry-generation", protect, retryGeneration);

// Other routes
router.post("/generate", protect, validate(createQuizValidation), generateQuiz);
router.post("/access-code", getQuizByAccessCode);
router.get("/", optionalAuth, getQuizzes);
router.get("/public", getQuizzes);
router.get("/my-quizzes", protect, getMyQuizzes);
router.get("/:id", optionalAuth, getQuiz);
router.put("/:id", protect, canManageQuiz, updateQuiz);
router.delete("/:id", protect, canManageQuiz, deleteQuiz);
router.post("/:id/publish", protect, canManageQuiz, publishQuiz);

export default router;
