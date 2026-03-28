import mongoose from "mongoose";

const memberSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  role: {
    type: String,
    enum: ["admin", "moderator", "member"],
    default: "member",
  },
  joinedAt: { type: Date, default: Date.now },
});

const joinRequestSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  requestedAt: { type: Date, default: Date.now },
  status: {
    type: String,
    enum: ["pending", "approved", "rejected"],
    default: "pending",
  },
});

const chatRoomSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 200, default: "" },
    icon: { type: String, default: "🔒" },
    creator: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    accessType: {
      type: String,
      enum: ["open", "code", "approval"],
      default: "code",
    },
    accessCode: {
      type: String,
      select: false, // never returned in queries by default
    },
    maxMembers: { type: Number, default: 50, min: 2, max: 500 },
    members: [memberSchema],
    joinRequests: [joinRequestSchema],
    lastActivity: { type: Date, default: Date.now },
    isArchived: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// Index for fast member lookup
chatRoomSchema.index({ "members.user": 1 });
chatRoomSchema.index({ creator: 1 });
chatRoomSchema.index({ accessType: 1 });

// Virtual: member count
chatRoomSchema.virtual("memberCount").get(function () {
  return this.members.length;
});

chatRoomSchema.set("toJSON", { virtuals: true });

export default mongoose.model("ChatRoom", chatRoomSchema);
