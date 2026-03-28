import mongoose from "mongoose";

const questionSchema = new mongoose.Schema(
  {
    quiz: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Quiz",
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: ["multipleChoice", "trueFalse", "shortAnswer"],
      required: true,
    },
    text: {
      type: String,
      required: [true, "Question text is required"],
      trim: true,
      maxlength: [1000, "Question text cannot exceed 1000 characters"],
    },
    options: [
      {
        text: {
          type: String,
          required: true,
          trim: true,
          maxlength: [500, "Option text cannot exceed 500 characters"],
        },
        isCorrect: {
          type: Boolean,
          default: false,
        },
      },
    ],
    correctAnswer: {
      type: String, // For short answer questions
      trim: true,
    },
    explanation: {
      type: String,
      maxlength: [1000, "Explanation cannot exceed 1000 characters"],
    },
    points: {
      type: Number,
      min: 1,
      default: 5,
    },
    difficulty: {
      type: String,
      enum: ["easy", "medium", "hard"],
      default: "medium",
    },
    // Source information
    sourceContext: {
      type: String, // The original text from which this question was generated
      maxlength: [2000, "Source context cannot exceed 2000 characters"],
    },
    topic: {
      type: String,
      trim: true,
    },
    // AI generation metadata
    aiGenerated: {
      type: Boolean,
      default: false,
    },
    aiMetadata: {
      confidence: {
        type: Number,
        min: 0,
        max: 1,
      },
      model: String,
      keywords: [String],
      semanticScore: Number,
    },
    // Statistics
    stats: {
      totalAttempts: {
        type: Number,
        default: 0,
      },
      correctAttempts: {
        type: Number,
        default: 0,
      },
      correctRate: {
        type: Number,
        default: 0,
      },
      averageTime: {
        type: Number, // in seconds
        default: 0,
      },
      flaggedCount: {
        type: Number,
        default: 0,
      },
    },
    // Moderation
    isFlagged: {
      type: Boolean,
      default: false,
    },
    flagReason: String,
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    reviewedAt: Date,
    // Position in quiz
    order: {
      type: Number,
      default: 0,
    },
    // Status
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// Indexes
questionSchema.index({ quiz: 1, order: 1 });
questionSchema.index({ type: 1, difficulty: 1 });
questionSchema.index({ isFlagged: 1 });
questionSchema.index({ "stats.correctRate": 1 });

// Validation: Ensure correct answer exists
// FIXED: Use async function instead of callback-style next()
questionSchema.pre("save", async function () {
  if (this.type === "multipleChoice" || this.type === "trueFalse") {
    const hasCorrectAnswer = this.options.some((opt) => opt.isCorrect);
    if (!hasCorrectAnswer) {
      throw new Error("At least one option must be marked as correct");
    }
  }

  if (this.type === "shortAnswer" && !this.correctAnswer) {
    throw new Error("Short answer questions must have a correct answer");
  }
});

// Method to check if an answer is correct
questionSchema.methods.checkAnswer = function (userAnswer) {
  if (this.type === "multipleChoice" || this.type === "trueFalse") {
    const correctOption = this.options.find((opt) => opt.isCorrect);
    return userAnswer === correctOption.text;
  }

  if (this.type === "shortAnswer") {
    // Case-insensitive comparison, trim whitespace
    return (
      this.correctAnswer.toLowerCase().trim() ===
      userAnswer.toLowerCase().trim()
    );
  }

  return false;
};

// Method to get correct answer
questionSchema.methods.getCorrectAnswer = function () {
  if (this.type === "multipleChoice" || this.type === "trueFalse") {
    return this.options.find((opt) => opt.isCorrect)?.text;
  }
  return this.correctAnswer;
};

// Update statistics
questionSchema.methods.updateStats = async function (isCorrect, timeTaken) {
  this.stats.totalAttempts += 1;
  if (isCorrect) {
    this.stats.correctAttempts += 1;
  }

  this.stats.correctRate = Math.round(
    (this.stats.correctAttempts / this.stats.totalAttempts) * 100,
  );

  // Update average time
  const totalTime =
    this.stats.averageTime * (this.stats.totalAttempts - 1) + timeTaken;
  this.stats.averageTime = Math.round(totalTime / this.stats.totalAttempts);

  await this.save();
};

// Remove sensitive data for students
questionSchema.methods.toStudentJSON = function () {
  const question = this.toObject();

  // Remove correct answer indicators
  if (question.options) {
    question.options = question.options.map((opt) => ({
      text: opt.text,
      _id: opt._id,
    }));
  }

  delete question.correctAnswer;
  delete question.explanation;
  delete question.sourceContext;
  delete question.aiMetadata;

  return question;
};

const Question = mongoose.model("Question", questionSchema);

export default Question;
