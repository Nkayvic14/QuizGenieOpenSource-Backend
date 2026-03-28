import express from "express";
import { protect } from "../middleware/auth.js";
import {
  getDashboardAnalytics,
  getQuizAnalytics,
  getLeaderboard,
  getUserReport,
  getSystemAnalytics,
  getCreatorDashboardAnalytics,
  getCreatorLeaderboard,
} from "../controllers/analyticsController.js";

const router = express.Router();

// All routes just need authentication (protect), no role checks
router.get("/dashboard", protect, getDashboardAnalytics);
router.get("/creator/dashboard", protect, getCreatorDashboardAnalytics);
router.get("/creator/leaderboard", protect, getCreatorLeaderboard);
router.get("/quiz/:id", protect, getQuizAnalytics);
router.get("/leaderboard", getLeaderboard);
router.get("/user/:id/report", protect, getUserReport);
router.get("/system", protect, getSystemAnalytics);

export default router;
