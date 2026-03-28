import mongoose from "mongoose";

const flashcardSchema = new mongoose.Schema(
  {
    creator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    title: { type: String, required: true, trim: true },
    subject: { type: String, trim: true },
    sourceFiles: [{ type: mongoose.Schema.Types.ObjectId, ref: "File" }],
    // Optional link to a quiz generated from the same files
    linkedQuiz: { type: mongoose.Schema.Types.ObjectId, ref: "Quiz" },
    cards: [
      {
        front: { type: String, required: true },
        back: { type: String, required: true },
        hint: { type: String },
        tags: [String],
        difficulty: {
          type: String,
          enum: ["easy", "medium", "hard"],
          default: "medium",
        },
      },
    ],
    status: {
      type: String,
      enum: ["generating", "ready", "failed"],
      default: "generating",
    },
    totalCards: { type: Number, default: 0 },
    visibility: {
      type: String,
      enum: ["private", "public"],
      default: "private",
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

flashcardSchema.index({ creator: 1, createdAt: -1 });
flashcardSchema.index({ status: 1 });

const Flashcard = mongoose.model("Flashcard", flashcardSchema);
export default Flashcard;
