import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    type: {
      type: String,
      enum: [
        "quiz_generated",
        "quiz_completed",
        "quiz_shared",
        "achievement_unlocked",
        "file_processed",
        "quiz_reminder",
        "new_feedback",
        "system_announcement",
      ],
      required: true,
    },
    title: {
      type: String,
      required: true,
      maxlength: 200,
    },
    message: {
      type: String,
      required: true,
      maxlength: 1000,
    },
    // Related entities
    relatedQuiz: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Quiz",
    },
    relatedAttempt: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "QuizAttempt",
    },
    relatedFile: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "File",
    },
    // Action link
    actionUrl: String,
    actionText: String,
    // Status
    isRead: {
      type: Boolean,
      default: false,
      index: true,
    },
    readAt: Date,
    // Priority
    priority: {
      type: String,
      enum: ["low", "normal", "high"],
      default: "normal",
    },
    // Metadata
    metadata: mongoose.Schema.Types.Mixed,
    // Expiration
    expiresAt: Date,
  },
  {
    timestamps: true,
  },
);

// Indexes
notificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });
notificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

// Mark notification as read
notificationSchema.methods.markAsRead = async function () {
  if (!this.isRead) {
    this.isRead = true;
    this.readAt = new Date();
    await this.save();
  }
};

// Static method to create notification
notificationSchema.statics.createNotification = async function (data) {
  const notification = await this.create(data);

  // Emit socket event (will be handled by socketService)
  global.io?.to(`user:${data.recipient}`).emit("notification", {
    id: notification._id,
    type: notification.type,
    title: notification.title,
    message: notification.message,
    actionUrl: notification.actionUrl,
    createdAt: notification.createdAt,
  });

  return notification;
};

// Static method to get unread count
notificationSchema.statics.getUnreadCount = async function (userId) {
  return await this.countDocuments({
    recipient: userId,
    isRead: false,
  });
};

// Static method to mark all as read for user
notificationSchema.statics.markAllAsRead = async function (userId) {
  return await this.updateMany(
    { recipient: userId, isRead: false },
    { isRead: true, readAt: new Date() },
  );
};

const Notification = mongoose.model("Notification", notificationSchema);

export default Notification;
