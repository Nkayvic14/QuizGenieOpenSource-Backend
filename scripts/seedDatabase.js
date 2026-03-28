import mongoose from "mongoose";
import dotenv from "dotenv";
import User from "../models/User.js";
import logger from "../utils/logger.js";

dotenv.config();

/**
 * Seed initial data into database
 */
const seedDatabase = async () => {
  try {
    // Connect to MongoDB
    await mongoose.connect(process.env.MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    logger.info("📊 Connected to MongoDB for seeding");

    // Check if admin already exists
    const existingAdmin = await User.findOne({ role: "admin" });

    if (existingAdmin) {
      logger.warn("⚠️  Admin user already exists. Skipping admin creation.");
    } else {
      // Create admin user
      const admin = await User.create({
        firstName: "Admin",
        lastName: "User",
        email: process.env.ADMIN_EMAIL || "admin@quizgenie.com",
        password: process.env.ADMIN_PASSWORD || "Admin123!",
        role: "admin",
        isVerified: true,
        isActive: true,
      });

      logger.info(`✅ Admin user created: ${admin.email}`);
    }

    // Create sample teacher
    const existingTeacher = await User.findOne({
      email: "teacher@quizgenie.com",
    });

    if (!existingTeacher) {
      const teacher = await User.create({
        firstName: "John",
        lastName: "Lecturer",
        email: "teacher@quizgenie.com",
        password: "Teacher123!",
        role: "teacher",
        title: "Dr.",
        department: "Computer Science",
        institution: "QuizGenie University",
        isVerified: true,
        isActive: true,
      });

      logger.info(`✅ Sample teacher created: ${teacher.email}`);
    }

    // Create sample student
    const existingStudent = await User.findOne({
      email: "student@quizgenie.com",
    });

    if (!existingStudent) {
      const student = await User.create({
        firstName: "Jane",
        lastName: "Student",
        email: "student@quizgenie.com",
        password: "Student123!",
        role: "student",
        department: "Engineering",
        institution: "QuizGenie University",
        isVerified: true,
        isActive: true,
      });

      logger.info(`✅ Sample student created: ${student.email}`);
    }

    logger.info("🎉 Database seeding completed successfully!");
    logger.info("\n📝 Default Credentials:");
    logger.info("Admin: admin@quizgenie.com / Admin123!");
    logger.info("Teacher: teacher@quizgenie.com / Teacher123!");
    logger.info("Student: student@quizgenie.com / Student123!");

    process.exit(0);
  } catch (error) {
    logger.error("❌ Error seeding database:", error);
    process.exit(1);
  }
};

/**
 * Clear all data from database (use with caution!)
 */
const clearDatabase = async () => {
  try {
    await mongoose.connect(process.env.MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    logger.warn("⚠️  Clearing database...");

    // Clear all collections
    await User.deleteMany({});

    // Import other models dynamically
    const Quiz = (await import("../models/Quiz.js")).default;
    const Question = (await import("../models/Question.js")).default;
    const QuizAttempt = (await import("../models/QuizAttempt.js")).default;
    const File = (await import("../models/File.js")).default;
    const Analytics = (await import("../models/Analytics.js")).default;
    const Notification = (await import("../models/Notification.js")).default;

    await Quiz.deleteMany({});
    await Question.deleteMany({});
    await QuizAttempt.deleteMany({});
    await File.deleteMany({});
    await Analytics.deleteMany({});
    await Notification.deleteMany({});

    logger.info("✅ Database cleared successfully!");
    process.exit(0);
  } catch (error) {
    logger.error("❌ Error clearing database:", error);
    process.exit(1);
  }
};

// Check command line arguments
const args = process.argv.slice(2);

if (args.includes("--clear")) {
  clearDatabase();
} else {
  seedDatabase();
}

export { seedDatabase, clearDatabase };
