import express from "express";
import { optionalAuth, protect } from "../middleware/auth.js";
import {
  startAttempt,
  submitAnswer,
  submitAttempt,
  getAttempt,
  getQuizAttempts,
  getMyAttempts,
  updateAttempt,
  explainAnswer,
} from "../controllers/attemptController.js";
import {
  validate,
  startAttemptValidation,
  submitAnswerValidation,
} from "../utils/validators.js";

const router = express.Router();

// MUST be before GET /:id
router.get("/my-attempts", protect, getMyAttempts);

// Quiz creators can see all attempts for their quiz
// MUST be before GET /:id
router.get("/quiz/:quizId", protect, getQuizAttempts);

// ALL users (including anonymous) can take quizzes
router.post(
  "/start",
  optionalAuth,
  validate(startAttemptValidation),
  startAttempt,
);

// Parameterized routes - these should come AFTER specific routes
router.post(
  "/:id/answer",
  optionalAuth,
  validate(submitAnswerValidation),
  submitAnswer,
);
router.post("/:id/submit", optionalAuth, submitAttempt);
router.get("/:id", optionalAuth, getAttempt);
router.put("/:id", optionalAuth, updateAttempt);
router.post("/:id/explain", protect, explainAnswer);
export default router;
