import mongoose from "mongoose";

const quizSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Quiz title is required"],
      trim: true,
      maxlength: [200, "Title cannot exceed 200 characters"],
    },
    description: {
      type: String,
      maxlength: [1000, "Description cannot exceed 1000 characters"],
    },
    creator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    course: {
      code: String,
      name: String,
      department: String,
    },
    // Quiz settings
    settings: {
      difficulty: {
        type: String,
        enum: ["easy", "medium", "hard", "mixed"],
        default: "mixed",
      },
      timeLimit: {
        type: Number, // in minutes
        min: 0,
        default: 45,
      },
      passingScore: {
        type: Number,
        min: 0,
        max: 100,
        default: 70,
      },
      shuffleQuestions: {
        type: Boolean,
        default: true,
      },
      shuffleOptions: {
        type: Boolean,
        default: true,
      },
      showResults: {
        type: Boolean,
        default: true,
      },
      showCorrectAnswers: {
        type: Boolean,
        default: true,
      },
      allowReview: {
        type: Boolean,
        default: true,
      },
      maxAttempts: {
        type: Number,
        min: 1,
        default: null, // null means unlimited
      },
    },
    // Privacy settings
    visibility: {
      type: String,
      enum: ["public", "private", "unlisted"],
      default: "private",
    },
    accessCode: {
      type: String,
      sparse: true,
      uppercase: true,
      match: [
        /^[A-Z0-9]{6,12}$/,
        "Access code must be 6-12 alphanumeric characters",
      ],
    },
    allowAnonymous: {
      type: Boolean,
      default: false,
    },
    // Questions
    questions: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Question",
      },
    ],
    totalQuestions: {
      type: Number,
      default: 0,
    },
    totalPoints: {
      type: Number,
      default: 0,
    },
    // Source files
    sourceFiles: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "File",
      },
    ],
    // Topics covered
    topics: [
      {
        type: String,
        trim: true,
      },
    ],
    // Question type breakdown
    questionTypes: {
      multipleChoice: {
        type: Number,
        default: 0,
      },
      trueFalse: {
        type: Number,
        default: 0,
      },
      shortAnswer: {
        type: Number,
        default: 0,
      },
    },
    // Status - ADDED "queued" and "failed"
    status: {
      type: String,
      enum: [
        "draft",
        "queued",
        "generating",
        "review",
        "published",
        "archived",
        "failed",
      ],
      default: "draft",
    },
    publishedAt: Date,
    archivedAt: Date,
    // Challenge links
    challengeToken: { type: String, unique: true, sparse: true },
    challengeCreatedAt: Date,
    // Statistics
    stats: {
      totalAttempts: {
        type: Number,
        default: 0,
      },
      completedAttempts: {
        type: Number,
        default: 0,
      },
      averageScore: {
        type: Number,
        default: 0,
      },
      averageTime: {
        type: Number, // in seconds
        default: 0,
      },
      passRate: {
        type: Number, // percentage
        default: 0,
      },
    },
    // AI generation metadata
    aiMetadata: {
      model: String,
      generationTime: Number, // in seconds
      confidence: Number,
      processingStatus: {
        type: String,
        enum: ["pending", "queued", "processing", "completed", "failed"], // ADDED "queued"
        default: "pending",
      },
      // Add job tracking for queue system
      jobId: String,
      startedAt: Date,
      completedAt: Date,
      failedAt: Date,
      error: String,
      errorCode: String,
      retryCount: {
        type: Number,
        default: 0,
      },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// Indexes
quizSchema.index({ creator: 1, status: 1 });
quizSchema.index({ visibility: 1, status: 1 });
quizSchema.index({ createdAt: -1 });
quizSchema.index({ "stats.totalAttempts": -1 });
quizSchema.index({ topics: 1 });

// Virtual for quiz duration category
quizSchema.virtual("durationCategory").get(function () {
  if (this.settings.timeLimit <= 15) return "short";
  if (this.settings.timeLimit <= 45) return "medium";
  return "long";
});

// Update question count and total points
quizSchema.methods.updateMetadata = async function () {
  await this.populate("questions");
  this.totalQuestions = this.questions.length;
  this.totalPoints = this.questions.reduce((sum, q) => sum + q.points, 0);

  // Update question type breakdown
  this.questionTypes = {
    multipleChoice: this.questions.filter((q) => q.type === "multipleChoice")
      .length,
    trueFalse: this.questions.filter((q) => q.type === "trueFalse").length,
    shortAnswer: this.questions.filter((q) => q.type === "shortAnswer").length,
  };

  await this.save();
};

// Generate unique access code
quizSchema.statics.generateAccessCode = async function () {
  const characters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code;
  let exists = true;

  while (exists) {
    code = "";
    for (let i = 0; i < 8; i++) {
      code += characters.charAt(Math.floor(Math.random() * characters.length));
    }
    exists = await this.findOne({ accessCode: code });
  }

  return code;
};

// Update statistics after quiz attempt
quizSchema.methods.updateStats = async function (score, timeTaken, completed) {
  this.stats.totalAttempts += 1;
  if (completed) {
    this.stats.completedAttempts += 1;

    // Update average score
    const totalScore =
      this.stats.averageScore * (this.stats.completedAttempts - 1) + score;
    this.stats.averageScore = Math.round(
      totalScore / this.stats.completedAttempts,
    );

    // Update average time
    const totalTime =
      this.stats.averageTime * (this.stats.completedAttempts - 1) + timeTaken;
    this.stats.averageTime = Math.round(
      totalTime / this.stats.completedAttempts,
    );

    // Update pass rate
    const passed = score >= this.settings.passingScore ? 1 : 0;
    const totalPassed =
      Math.round(
        (this.stats.passRate / 100) * (this.stats.completedAttempts - 1),
      ) + passed;
    this.stats.passRate = Math.round(
      (totalPassed / this.stats.completedAttempts) * 100,
    );
  }

  await this.save();
};

const Quiz = mongoose.model("Quiz", quizSchema);

export default Quiz;
