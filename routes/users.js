import express from "express";
import { protect } from "../middleware/auth.js";
import { authorize } from "../middleware/roleCheck.js";
import User from "../models/User.js";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";

const router = express.Router();

// Configure multer for file upload (in-memory storage)
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed"), false);
    }
  },
});

// Configure Cloudinary (optional - if you want cloud storage)
// For development, you can store locally or use a service

// Get user profile
router.get("/profile", protect, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    res.json({ success: true, data: user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Update user profile
router.put("/profile", protect, async (req, res) => {
  try {
    const allowedFields = [
      "firstName",
      "lastName",
      "title",
      "phone",
      "bio",
      "department",
      "institution",
      "preferences",
    ];

    const updates = {};
    allowedFields.forEach((field) => {
      if (req.body[field] !== undefined) {
        // For title, send null if empty string
        if (field === "title" && req.body[field] === "") {
          updates[field] = null;
        } else {
          updates[field] = req.body[field];
        }
      }
    });

    const user = await User.findByIdAndUpdate(req.user._id, updates, {
      new: true,
      runValidators: true,
    });

    res.json({ success: true, data: user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Upload profile image
router.put(
  "/profile/image",
  protect,
  upload.single("profileImage"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "No image file provided",
        });
      }

      // For now, we'll store a base64 encoded image in the database
      // In production, you should use cloud storage like Cloudinary, AWS S3, etc.
      const base64Image = req.file.buffer.toString("base64");
      const dataUri = `data:${req.file.mimetype};base64,${base64Image}`;

      const user = await User.findByIdAndUpdate(
        req.user._id,
        { profileImage: dataUri },
        { new: true },
      );

      res.json({
        success: true,
        message: "Profile image updated",
        data: user,
      });
    } catch (error) {
      console.error("Error uploading profile image:", error);
      res.status(500).json({
        success: false,
        message: error.message || "Error uploading image",
      });
    }
  },
);

// Remove profile image
router.delete("/profile/image", protect, async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.user._id,
      { profileImage: null },
      { new: true },
    );

    res.json({
      success: true,
      message: "Profile image removed",
      data: user,
    });
  } catch (error) {
    console.error("Error removing profile image:", error);
    res.status(500).json({
      success: false,
      message: error.message || "Error removing image",
    });
  }
});

// Get user by ID (Admin only)
router.get("/:id", protect, authorize("admin"), async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }
    res.json({ success: true, data: user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Get all users (Admin only)
router.get("/", protect, authorize("admin"), async (req, res) => {
  try {
    const users = await User.find({ isActive: true })
      .select("-password -refreshTokens")
      .sort({ createdAt: -1 });

    res.json({ success: true, count: users.length, data: users });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

export default router;
