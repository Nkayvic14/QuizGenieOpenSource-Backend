import express from "express";
import { protect } from "../middleware/auth.js";
import {
  getGlobalLeaderboard,
  getQuizLeaderboard,
  getSubjectLeaderboard,
} from "../controllers/leaderboardController.js";

const router = express.Router();

router.get("/global", protect, getGlobalLeaderboard);
router.get("/quiz/:quizId", protect, getQuizLeaderboard);
router.get("/subject/:subject", protect, getSubjectLeaderboard);

export default router;
