import Flashcard from "../models/Flashcard.js";
import File from "../models/File.js";
import logger from "../utils/logger.js";
import axios from "axios";

/**
 * @desc    Generate flashcards from uploaded files
 * @route   POST /api/flashcards/generate
 * @access  Private
 */
export const generateFlashcards = async (req, res) => {
  try {
    const { fileIds, title, numCards = 15, linkedQuiz } = req.body;

    if (!fileIds || !fileIds.length) {
      return res
        .status(400)
        .json({ success: false, message: "File IDs are required" });
    }

    // Fetch file content
    const files = await File.find({
      _id: { $in: fileIds },
      uploadedBy: req.user._id,
    }).select("originalName extractedText fileType");

    if (!files.length) {
      return res
        .status(404)
        .json({ success: false, message: "No files found" });
    }

    // Create flashcard set with generating status
    const flashcard = await Flashcard.create({
      creator: req.user._id,
      title: title || `Flashcards - ${files[0].originalName}`,
      sourceFiles: fileIds,
      linkedQuiz: linkedQuiz || null,
      status: "generating",
      cards: [],
    });

    res.status(201).json({
      success: true,
      message: "Flashcard generation started",
      data: { flashcardId: flashcard._id },
    });

    // Generate asynchronously
    setImmediate(async () => {
      try {
        const combinedText = files
          .map((f) => f.extractedText || "")
          .filter(Boolean)
          .join("\n\n");

        if (!combinedText.trim()) {
          await Flashcard.findByIdAndUpdate(flashcard._id, {
            status: "failed",
          });
          return;
        }

        const prompt = `Generate exactly ${numCards} high-quality study flashcards from the following content.

Return ONLY a JSON array with this exact structure:
[
  {
    "front": "Question or concept on the front of the card",
    "back": "Clear, concise answer or explanation",
    "hint": "Optional short hint (can be empty string)",
    "difficulty": "easy|medium|hard"
  }
]

Make the flashcards varied — mix definitions, concepts, examples, and application questions. Do not include any text outside the JSON array.

Content:
${combinedText.substring(0, 8000)}`;

        const AI_URL =
          process.env.PYTHON_AI_SERVICE_URL || "http://localhost:8000";
        const aiResponse = await axios.post(
          `${AI_URL}/api/generate-flashcards`,
          { prompt, num_cards: numCards },
        );
        let cards = [];

        try {
          const rawText =
            aiResponse.data?.cards || aiResponse.data?.text || aiResponse.data;
          if (typeof rawText === "string") {
            const cleaned = rawText.replace(/```json|```/g, "").trim();
            cards = JSON.parse(cleaned);
          } else if (Array.isArray(rawText)) {
            cards = rawText;
          }
        } catch {
          // If AI endpoint fails, generate basic cards from text
          cards = generateBasicCards(combinedText, numCards);
        }

        await Flashcard.findByIdAndUpdate(flashcard._id, {
          status: "ready",
          cards: cards.slice(0, numCards),
          totalCards: Math.min(cards.length, numCards),
        });

        // Emit socket event
        if (global.io) {
          global.io.to(`user:${req.user._id}`).emit("flashcards:ready", {
            flashcardId: flashcard._id,
            totalCards: Math.min(cards.length, numCards),
          });
        }
      } catch (err) {
        logger.error("Flashcard generation error:", err);
        await Flashcard.findByIdAndUpdate(flashcard._id, { status: "failed" });
      }
    });
  } catch (error) {
    logger.error("Generate flashcards error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error generating flashcards" });
  }
};

/**
 * @desc    Get all flashcard sets for current user
 * @route   GET /api/flashcards
 * @access  Private
 */
export const getMyFlashcards = async (req, res) => {
  try {
    const flashcards = await Flashcard.find({ creator: req.user._id })
      .select("title subject status totalCards createdAt linkedQuiz")
      .sort({ createdAt: -1 });

    res.status(200).json({ success: true, data: flashcards });
  } catch (error) {
    logger.error("Get flashcards error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error fetching flashcards" });
  }
};

/**
 * @desc    Get a single flashcard set
 * @route   GET /api/flashcards/:id
 * @access  Private
 */
export const getFlashcardById = async (req, res) => {
  try {
    const flashcard = await Flashcard.findById(req.params.id);

    if (!flashcard) {
      return res
        .status(404)
        .json({ success: false, message: "Flashcard set not found" });
    }

    if (
      flashcard.creator.toString() !== req.user._id.toString() &&
      flashcard.visibility !== "public"
    ) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    res.status(200).json({ success: true, data: flashcard });
  } catch (error) {
    logger.error("Get flashcard by ID error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error fetching flashcard set" });
  }
};

/**
 * @desc    Delete a flashcard set
 * @route   DELETE /api/flashcards/:id
 * @access  Private
 */
export const deleteFlashcardSet = async (req, res) => {
  try {
    const flashcard = await Flashcard.findById(req.params.id);

    if (!flashcard) {
      return res
        .status(404)
        .json({ success: false, message: "Flashcard set not found" });
    }

    if (flashcard.creator.toString() !== req.user._id.toString()) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    await flashcard.deleteOne();
    res.status(200).json({ success: true, message: "Flashcard set deleted" });
  } catch (error) {
    logger.error("Delete flashcard error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error deleting flashcard set" });
  }
};

// Helper: generate basic flashcards if AI fails
function generateBasicCards(text, num) {
  const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 20);
  return sentences.slice(0, num).map((sentence, i) => ({
    front: `What does this concept describe? (Card ${i + 1})`,
    back: sentence.trim(),
    hint: "",
    difficulty: "medium",
  }));
}
