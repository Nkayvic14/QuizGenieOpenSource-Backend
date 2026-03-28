import mongoose from "mongoose";
import logger from "../utils/logger.js";

const connectDB = async (retries = 5) => {
  console.log("ACTIVE MONGODB_URI =", process.env.MONGODB_URI);

  const options = {
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
  };

  for (let i = 0; i < retries; i++) {
    try {
      const conn = await mongoose.connect(process.env.MONGODB_URI, options);

      logger.info(`✅ MongoDB Connected: ${conn.connection.host}`);
      logger.info(`📊 Database: ${conn.connection.name}`);

      // Handle connection events
      mongoose.connection.on("error", (err) => {
        logger.error("MongoDB connection error:", err);
      });

      mongoose.connection.on("disconnected", () => {
        logger.warn("MongoDB disconnected. Attempting to reconnect...");
      });

      mongoose.connection.on("reconnected", () => {
        logger.info("MongoDB reconnected");
      });

      return; // Success - exit function
    } catch (error) {
      logger.error(
        `❌ MongoDB connection attempt ${i + 1}/${retries} failed:`,
        error.message,
      );

      if (
        error.message.includes("ECONNREFUSED") ||
        error.message.includes("querySrv")
      ) {
        logger.error("💡 DNS/Network issue detected. Please check:");
        logger.error("   1. Your internet connection");
        logger.error("   2. MongoDB Atlas Network Access (IP Whitelist)");
        logger.error("   3. Firewall/VPN settings");
        logger.error(
          "   4. DNS resolution: nslookup quizgenie.9yeqnj0.mongodb.net",
        );
      }

      if (i === retries - 1) {
        logger.error("Full error:", error);
        logger.error("❌ All connection attempts failed. Exiting...");
        process.exit(1);
      }

      // Wait before retry (exponential backoff)
      const waitTime = Math.min(1000 * Math.pow(2, i), 10000);
      logger.info(`⏳ Retrying in ${waitTime / 1000} seconds...`);
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
  }
};

export default connectDB;
