import express from "express";
import multer from "multer";
import { protect } from "../middleware/auth.js";
import {
  uploadFiles,
  getFiles,
  getFile,
  deleteFile,
  getStorageStats,
  extractText,
} from "../controllers/fileController.js";
import File from "../models/File.js";

const router = express.Router();

// Configure multer
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE) || 50 * 1024 * 1024,
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "text/plain",
    ];

    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only PDF, DOC, DOCX, and TXT allowed."));
    }
  },
});

// ✅ NEW: Batch fetch files endpoint - MUST come before /:id route
router.get("/batch", protect, async (req, res) => {
  try {
    const { ids } = req.query;

    if (!ids) {
      return res.status(400).json({
        success: false,
        message: "File IDs are required",
      });
    }

    // Parse comma-separated IDs
    const fileIds = ids
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);

    if (fileIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid file IDs provided",
      });
    }

    // Fetch files from database
    const files = await File.find({
      _id: { $in: fileIds },
      uploadedBy: req.user._id,
      isDeleted: false,
    }).select("-extractedText"); // Don't send extracted text in batch response

    // Check if user has access to all requested files
    if (files.length !== fileIds.length) {
      const foundIds = files.map((f) => f._id.toString());
      const missingIds = fileIds.filter((id) => !foundIds.includes(id));

      console.warn(
        `User ${req.user._id} requested files they don't have access to:`,
        missingIds,
      );
    }

    res.status(200).json({
      success: true,
      count: files.length,
      data: files,
    });
  } catch (error) {
    console.error("Batch file fetch error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching files",
      error: process.env.NODE_ENV === "development" ? error.message : undefined,
    });
  }
});

// ALL authenticated users can upload files (no role restriction)
router.post("/upload", protect, upload.array("files", 10), uploadFiles);
router.get("/", protect, getFiles);
router.get("/my-files", protect, getFiles);
router.get("/stats/storage", protect, getStorageStats);

// Parameterized routes MUST come after specific routes like /batch
router.get("/:id", protect, getFile);
router.delete("/:id", protect, deleteFile);
router.post("/:id/extract", protect, extractText);

export default router;
