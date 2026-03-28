import express from "express";
import { protect } from "../middleware/auth.js";
import {
  generateFlashcards,
  getMyFlashcards,
  getFlashcardById,
  deleteFlashcardSet,
} from "../controllers/flashcardController.js";

const router = express.Router();

router.post("/generate", protect, generateFlashcards);
router.get("/", protect, getMyFlashcards);
router.get("/:id", protect, getFlashcardById);
router.delete("/:id", protect, deleteFlashcardSet);

export default router;
