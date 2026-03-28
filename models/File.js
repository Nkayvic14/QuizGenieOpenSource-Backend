import mongoose from "mongoose";

const fileSchema = new mongoose.Schema(
  {
    originalName: {
      type: String,
      required: true,
      trim: true,
    },
    fileName: {
      type: String,
      required: true,
      unique: true,
    },
    fileType: {
      type: String,
      required: true,
      enum: ["pdf", "doc", "docx", "txt"],
      lowercase: true,
    },
    mimeType: {
      type: String,
      required: true,
    },
    size: {
      type: Number,
      required: true,
      min: 0,
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // Storage location
    storageProvider: {
      type: String,
      enum: ["cloudinary", "local"],
      default: "cloudinary",
    },
    storagePath: {
      type: String,
      required: true,
    },
    publicUrl: String,
    // Cloudinary metadata
    cloudinaryMetadata: {
      publicId: String,
      format: String,
      resourceType: String,
      bytes: Number,
    },
    // Processing status
    processingStatus: {
      type: String,
      enum: ["pending", "processing", "completed", "failed"],
      default: "pending",
    },
    processingError: String,
    // Extracted content
    extractedText: {
      type: String,
      select: false, // Don't return by default (can be large)
    },
    extractedMetadata: {
      pageCount: Number,
      wordCount: Number,
      characterCount: Number,
      language: String,
      encoding: String,
    },
    // NLP Analysis
    nlpAnalysis: {
      topics: [
        {
          name: String,
          confidence: Number,
          keywords: [String],
        },
      ],
      keyPhrases: [String],
      entities: [
        {
          text: String,
          type: String, // PERSON, ORGANIZATION, LOCATION, etc.
          confidence: Number,
        },
      ],
      readabilityScore: Number,
      sentimentScore: Number,
      complexity: {
        type: String,
        enum: ["easy", "medium", "hard"],
      },
    },
    // Associated quizzes
    quizzes: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Quiz",
      },
    ],
    // File metadata
    checksum: String, // MD5 or SHA256 hash
    isPublic: {
      type: Boolean,
      default: false,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: Date,
    // Tags and categorization
    tags: [
      {
        type: String,
        trim: true,
        lowercase: true,
      },
    ],
    subject: {
      type: String,
      trim: true,
    },
    course: {
      type: String,
      trim: true,
    },
    // Access tracking
    accessCount: {
      type: Number,
      default: 0,
    },
    lastAccessedAt: Date,
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// Indexes
fileSchema.index({ uploadedBy: 1, createdAt: -1 });
fileSchema.index({ fileType: 1, processingStatus: 1 });
fileSchema.index({ isDeleted: 1 });
fileSchema.index({ tags: 1 });
fileSchema.index({ checksum: 1 });

// Virtual for file size in readable format
fileSchema.virtual("sizeFormatted").get(function () {
  const sizes = ["Bytes", "KB", "MB", "GB"];
  if (this.size === 0) return "0 Bytes";

  const i = Math.floor(Math.log(this.size) / Math.log(1024));
  return (
    Math.round((this.size / Math.pow(1024, i)) * 100) / 100 + " " + sizes[i]
  );
});

// Virtual for processing status display
fileSchema.virtual("statusDisplay").get(function () {
  const statusMap = {
    pending: "Pending",
    processing: "Processing",
    completed: "Ready",
    failed: "Failed",
  };
  return statusMap[this.processingStatus] || "Unknown";
});

// Method to mark as deleted (soft delete)
fileSchema.methods.softDelete = async function () {
  this.isDeleted = true;
  this.deletedAt = new Date();
  await this.save();
};

// Method to increment access count
fileSchema.methods.recordAccess = async function () {
  this.accessCount += 1;
  this.lastAccessedAt = new Date();
  await this.save();
};

// Method to update processing status
fileSchema.methods.updateProcessingStatus = async function (
  status,
  error = null,
) {
  this.processingStatus = status;
  if (error) {
    this.processingError = error;
  }
  await this.save();
};

// Method to get summary without large fields
fileSchema.methods.getSummary = function () {
  const file = this.toObject();
  delete file.extractedText;
  return file;
};

// Static method to get user's storage usage
fileSchema.statics.getUserStorageUsage = async function (userId) {
  const result = await this.aggregate([
    {
      $match: {
        uploadedBy: mongoose.Types.ObjectId(userId),
        isDeleted: false,
      },
    },
    {
      $group: {
        _id: null,
        totalFiles: { $sum: 1 },
        totalSize: { $sum: "$size" },
        byType: {
          $push: {
            type: "$fileType",
            size: "$size",
          },
        },
      },
    },
  ]);

  if (result.length === 0) {
    return {
      totalFiles: 0,
      totalSize: 0,
      totalSizeFormatted: "0 Bytes",
      byType: {},
    };
  }

  const stats = result[0];

  // Group by type
  const byType = {};
  stats.byType.forEach((item) => {
    if (!byType[item.type]) {
      byType[item.type] = { count: 0, size: 0 };
    }
    byType[item.type].count += 1;
    byType[item.type].size += item.size;
  });

  // Format total size
  const formatSize = (bytes) => {
    const sizes = ["Bytes", "KB", "MB", "GB"];
    if (bytes === 0) return "0 Bytes";
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return Math.round((bytes / Math.pow(1024, i)) * 100) / 100 + " " + sizes[i];
  };

  return {
    totalFiles: stats.totalFiles,
    totalSize: stats.totalSize,
    totalSizeFormatted: formatSize(stats.totalSize),
    byType: Object.keys(byType).reduce((acc, type) => {
      acc[type] = {
        count: byType[type].count,
        size: byType[type].size,
        sizeFormatted: formatSize(byType[type].size),
      };
      return acc;
    }, {}),
  };
};

// Static method to clean up old deleted files
fileSchema.statics.cleanupDeletedFiles = async function (daysOld = 30) {
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - daysOld);

  const deletedFiles = await this.find({
    isDeleted: true,
    deletedAt: { $lt: cutoffDate },
  });

  return deletedFiles;
};

const File = mongoose.model("File", fileSchema);

export default File;
