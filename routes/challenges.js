import express from "express";
import { protect } from "../middleware/auth.js";
import {
  createChallenge,
  getChallengeByToken,
  getChallengeResult,
} from "../controllers/challengeController.js";

const router = express.Router();

router.post("/create", protect, createChallenge);
router.get("/:token", protect, getChallengeByToken);
router.get("/:token/result/:attemptId", protect, getChallengeResult);

export default router;
