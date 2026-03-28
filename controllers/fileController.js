import { createRequire } from "module";
const require = createRequire(import.meta.url);
import File from "../models/File.js";
import {
  uploadToCloudinary,
  deleteFromCloudinary,
} from "../config/cloudinary.js";
import logger from "../utils/logger.js";
import axios from "axios";
import crypto from "crypto";
import path from "path";
import mammoth from "mammoth";

let pdfParse;
try {
  pdfParse = require("pdf-parse");
  console.log("✓ pdf-parse loaded:", typeof pdfParse);
} catch (err) {
  console.error("✗ pdf-parse require failed:", err.message);
}

/**
 * Extract text from file buffer based on file type
 */
const extractTextFromBuffer = async (buffer, mimeType, originalName) => {
  try {
    const extension = path.extname(originalName).toLowerCase();
    logger.info(
      `Extracting text from ${originalName} (${mimeType}, ${extension})`,
    );

    let extractedText = "";

    if (mimeType === "application/pdf" || extension === ".pdf") {
      // Extract from PDF - use dynamic import
      logger.info("Using pdf-parse for PDF extraction...");

      try {
        // Dynamic import of pdf-parse
        const data = await pdfParse(buffer);
        extractedText = data.text;
        logger.info(
          `✓ Extracted ${extractedText.length} characters from PDF (${data.numpages} pages)`,
        );
      } catch (pdfError) {
        logger.error("PDF parsing failed:", pdfError);
        throw new Error(`PDF parsing failed: ${pdfError.message}`);
      }
    } else if (
      mimeType ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      extension === ".docx"
    ) {
      // Extract from DOCX
      logger.info("Using mammoth for DOCX extraction...");

      try {
        const result = await mammoth.extractRawText({ buffer });
        extractedText = result.value;
        logger.info(`✓ Extracted ${extractedText.length} characters from DOCX`);
      } catch (docxError) {
        logger.error("DOCX parsing failed:", docxError);
        throw new Error(`DOCX parsing failed: ${docxError.message}`);
      }
    } else if (mimeType === "text/plain" || extension === ".txt") {
      // Extract from TXT
      logger.info("Reading plain text file...");
      extractedText = buffer.toString("utf-8");
      logger.info(`✓ Extracted ${extractedText.length} characters from TXT`);
    } else if (mimeType === "application/msword" || extension === ".doc") {
      throw new Error(
        "Legacy .doc files are not supported. Please convert to .docx format.",
      );
    } else {
      throw new Error(`Unsupported file type: ${mimeType} (${extension})`);
    }

    // Validate extraction
    if (!extractedText || extractedText.trim().length === 0) {
      throw new Error("No text content could be extracted from the file");
    }

    // Clean up the text
    extractedText = extractedText.trim();

    logger.info(`✓ Successfully extracted ${extractedText.length} characters`);
    return extractedText;
  } catch (error) {
    logger.error("Text extraction error:", error);
    throw error;
  }
};

/**
 * @desc    Upload file(s)
 * @route   POST /api/files/upload
 * @access  Private
 */
export const uploadFiles = async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Please upload at least one file",
      });
    }

    const uploadedFiles = [];
    const errors = [];

    for (const file of req.files) {
      try {
        logger.info(`\n=== Processing file: ${file.originalname} ===`);
        logger.info(`Size: ${file.size} bytes, Type: ${file.mimetype}`);

        // Step 1: Extract text from the file buffer
        let extractedText = "";
        try {
          extractedText = await extractTextFromBuffer(
            file.buffer,
            file.mimetype,
            file.originalname,
          );

          if (!extractedText || extractedText.length === 0) {
            throw new Error("Extracted text is empty");
          }

          logger.info(
            `✓ Text extraction successful: ${extractedText.length} characters`,
          );
        } catch (extractError) {
          logger.error(
            `✗ Text extraction failed for ${file.originalname}:`,
            extractError,
          );
          errors.push({
            filename: file.originalname,
            error: `Text extraction failed: ${extractError.message}`,
          });
          continue; // Skip this file if extraction fails
        }

        // Step 2: Upload to Cloudinary
        logger.info("Uploading to Cloudinary...");
        const uploadResult = await uploadToCloudinary(
          file,
          "quizgenie/uploads",
        );
        logger.info(`✓ Cloudinary upload successful`);

        // Step 3: Calculate checksum
        const checksum = crypto
          .createHash("md5")
          .update(file.buffer)
          .digest("hex");

        // Step 4: Calculate metadata
        const words = extractedText.split(/\s+/).filter((w) => w.length > 0);
        const wordCount = words.length;
        const characterCount = extractedText.length;
        const estimatedPages = Math.ceil(characterCount / 3000);

        logger.info(
          `Metadata - Words: ${wordCount}, Characters: ${characterCount}, Pages: ~${estimatedPages}`,
        );

        // Step 5: Create file record WITH extracted text
        const fileRecord = await File.create({
          originalName: file.originalname,
          fileName: uploadResult.publicId,
          fileType:
            uploadResult.format ||
            path.extname(file.originalname).substring(1).toLowerCase(),
          mimeType: file.mimetype,
          size: file.size,
          uploadedBy: req.user._id,
          storageProvider: "cloudinary",
          storagePath: uploadResult.publicId,
          publicUrl: uploadResult.publicUrl,
          checksum,
          cloudinaryMetadata: {
            format: uploadResult.format,
            resourceType: uploadResult.resourceType,
            bytes: uploadResult.bytes,
          },
          subject: req.body.subject,
          course: req.body.course,
          tags: req.body.tags
            ? req.body.tags.split(",").map((t) => t.trim())
            : [],
          // CRITICAL: Store the extracted text
          extractedText: extractedText,
          processingStatus: "completed",
          extractedMetadata: {
            wordCount: wordCount,
            characterCount: characterCount,
            pageCount: estimatedPages,
          },
        });

        logger.info(`✓ Database record created with ID: ${fileRecord._id}`);
        logger.info(`=== File processing complete ===\n`);

        // Step 6: Queue async NLP analysis (optional enhancement)
        processFileAsync(fileRecord._id).catch((err) => {
          logger.warn(
            `NLP analysis failed for ${fileRecord._id}:`,
            err.message,
          );
        });

        uploadedFiles.push(fileRecord.getSummary());
      } catch (error) {
        logger.error(`✗ Error processing file ${file.originalname}:`, error);
        errors.push({
          filename: file.originalname,
          error: error.message,
        });
      }
    }

    // Check if any files were successfully uploaded
    if (uploadedFiles.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No files were successfully uploaded and processed",
        errors,
        tip: "Make sure you have installed: npm install pdf-parse mammoth",
      });
    }

    // Update user stats
    req.user.stats.totalFilesUploaded += uploadedFiles.length;
    await req.user.save();

    res.status(201).json({
      success: true,
      message: `${uploadedFiles.length} file(s) uploaded and processed successfully`,
      data: uploadedFiles,
      errors: errors.length > 0 ? errors : undefined,
    });
  } catch (error) {
    logger.error("Upload files error:", error);
    res.status(500).json({
      success: false,
      message: "Error uploading files",
      error: error.message,
    });
  }
};

/**
 * Process file asynchronously for NLP analysis
 */
const processFileAsync = async (fileId) => {
  try {
    const file = await File.findById(fileId).select("+extractedText");
    if (!file || !file.extractedText) {
      logger.warn(`File ${fileId} has no extracted text for NLP analysis`);
      return;
    }

    logger.info(`Starting NLP analysis for file ${fileId}...`);

    // Call Python AI service to analyze text
    const response = await axios.post(
      `${process.env.PYTHON_AI_SERVICE_URL}/api/analyze-text`,
      {
        text: file.extractedText,
        analyze_sentiment: true,
        extract_entities: true,
        identify_topics: true,
      },
      { timeout: 8000 },
    );

    if (response.data) {
      // Update file with NLP analysis
      file.nlpAnalysis = {
        topics: response.data.topics || [],
        keyPhrases: response.data.key_phrases || [],
        entities: response.data.entities || [],
        readabilityScore: response.data.readability_score || 0,
        complexity: response.data.complexity || "medium",
      };

      // Update metadata with accurate counts from AI
      if (response.data.word_count) {
        file.extractedMetadata.wordCount = response.data.word_count;
      }
      if (response.data.character_count) {
        file.extractedMetadata.characterCount = response.data.character_count;
      }
      if (response.data.language) {
        file.extractedMetadata.language = response.data.language;
      }

      await file.save();

      logger.info(`✓ NLP analysis completed for file: ${file.fileName}`);
    }
  } catch (error) {
    logger.error(`NLP analysis error for file ${fileId}:`, error.message);
    // Don't throw - NLP is optional
  }
};

/**
 * @desc    Get all files for user
 * @route   GET /api/files
 * @access  Private
 */
export const getFiles = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      fileType,
      processingStatus,
      sortBy = "createdAt",
      order = "desc",
    } = req.query;

    const query = {
      uploadedBy: req.user._id,
      isDeleted: false,
    };

    if (fileType) {
      query.fileType = fileType;
    }

    if (processingStatus) {
      query.processingStatus = processingStatus;
    }

    const files = await File.find(query)
      .sort({ [sortBy]: order === "desc" ? -1 : 1 })
      .limit(limit * 1)
      .skip((page - 1) * limit)
      .select("-extractedText");

    const count = await File.countDocuments(query);

    res.status(200).json({
      success: true,
      count: files.length,
      total: count,
      page: parseInt(page),
      pages: Math.ceil(count / limit),
      data: files,
    });
  } catch (error) {
    logger.error("Get files error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching files",
    });
  }
};

/**
 * @desc    Get single file
 * @route   GET /api/files/:id
 * @access  Private
 */
export const getFile = async (req, res) => {
  try {
    const file = await File.findById(req.params.id);

    if (!file) {
      return res.status(404).json({
        success: false,
        message: "File not found",
      });
    }

    if (
      file.uploadedBy.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to access this file",
      });
    }

    await file.recordAccess();

    res.status(200).json({
      success: true,
      data: file,
    });
  } catch (error) {
    logger.error("Get file error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching file",
    });
  }
};

/**
 * @desc    Get file with extracted text
 * @route   GET /api/files/:id/text
 * @access  Private
 */
export const getFileText = async (req, res) => {
  try {
    const file = await File.findById(req.params.id).select("+extractedText");

    if (!file) {
      return res.status(404).json({
        success: false,
        message: "File not found",
      });
    }

    if (
      file.uploadedBy.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    res.status(200).json({
      success: true,
      data: {
        fileId: file._id,
        fileName: file.originalName,
        text: file.extractedText,
        metadata: file.extractedMetadata,
        hasText: !!(file.extractedText && file.extractedText.length > 0),
      },
    });
  } catch (error) {
    logger.error("Get file text error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching file text",
    });
  }
};

/**
 * @desc    Delete file
 * @route   DELETE /api/files/:id
 * @access  Private
 */
export const deleteFile = async (req, res) => {
  try {
    const file = await File.findById(req.params.id);

    if (!file) {
      return res.status(404).json({
        success: false,
        message: "File not found",
      });
    }

    if (
      file.uploadedBy.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to delete this file",
      });
    }

    await file.softDelete();

    logger.info(`File deleted: ${file.fileName} by user ${req.user._id}`);

    res.status(200).json({
      success: true,
      message: "File deleted successfully",
      data: {},
    });
  } catch (error) {
    logger.error("Delete file error:", error);
    res.status(500).json({
      success: false,
      message: "Error deleting file",
    });
  }
};

/**
 * @desc    Get storage usage statistics
 * @route   GET /api/files/stats/storage
 * @access  Private
 */
export const getStorageStats = async (req, res) => {
  try {
    const stats = await File.getUserStorageUsage(req.user._id);

    res.status(200).json({
      success: true,
      data: stats,
    });
  } catch (error) {
    logger.error("Get storage stats error:", error);
    res.status(500).json({
      success: false,
      message: "Error fetching storage statistics",
    });
  }
};

/**
 * @desc    Re-extract text from file (for troubleshooting)
 * @route   POST /api/files/:id/extract
 * @access  Private
 */
export const extractText = async (req, res) => {
  try {
    const file = await File.findById(req.params.id).select("+extractedText");

    if (!file) {
      return res.status(404).json({
        success: false,
        message: "File not found",
      });
    }

    if (
      file.uploadedBy.toString() !== req.user._id.toString() &&
      req.user.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Not authorized",
      });
    }

    if (file.extractedText && file.extractedText.length > 0) {
      return res.status(200).json({
        success: true,
        message: "Text already extracted",
        data: {
          text: file.extractedText,
          metadata: file.extractedMetadata,
          preview: file.extractedText.substring(0, 500) + "...",
        },
      });
    }

    return res.status(400).json({
      success: false,
      message:
        "No extracted text available. Please re-upload the file with the updated controller.",
    });
  } catch (error) {
    logger.error("Extract text error:", error);
    res.status(500).json({
      success: false,
      message: "Error extracting text",
    });
  }
};

export default {
  uploadFiles,
  getFiles,
  getFile,
  getFileText,
  deleteFile,
  getStorageStats,
  extractText,
};