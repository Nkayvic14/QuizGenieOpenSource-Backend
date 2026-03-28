import { v2 as cloudinary } from "cloudinary";
import logger from "../utils/logger.js";

// Configure Cloudinary
let isConfigured = false;

// Lazy initialization - called only when needed
function ensureConfigured() {
  if (!isConfigured) {
    try {
      if (
        process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
      ) {
        cloudinary.config({
          cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
          api_key: process.env.CLOUDINARY_API_KEY,
          api_secret: process.env.CLOUDINARY_API_SECRET,
          secure: true,
        });

        isConfigured = true;
        logger.info("✅ Cloudinary configured successfully");
      } else {
        logger.warn(
          "⚠️  Cloudinary credentials not found in environment variables",
        );
      }
    } catch (error) {
      logger.error("Failed to configure Cloudinary:", error);
    }
  }
}

/**
 * Upload file to Cloudinary
 * @param {Object} file - Multer file object
 * @param {String} folder - Cloudinary folder name
 * @returns {Promise<Object>} - Upload result
 */
export const uploadToCloudinary = async (file, folder = "quizgenie") => {
  try {
    ensureConfigured(); // Initialize on first use

    if (!isConfigured) {
      throw new Error("Cloudinary not configured");
    }

    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        {
          folder: folder,
          resource_type: "auto",
          public_id: `${Date.now()}-${file.originalname.split(".")[0]}`,
        },
        (error, result) => {
          if (error) {
            logger.error("Cloudinary upload error:", error);
            reject(error);
          } else {
            logger.info(`File uploaded to Cloudinary: ${result.public_id}`);
            resolve({
              publicUrl: result.secure_url,
              publicId: result.public_id,
              format: result.format,
              resourceType: result.resource_type,
              bytes: result.bytes,
            });
          }
        },
      );

      uploadStream.end(file.buffer);
    });
  } catch (error) {
    logger.error("Error in uploadToCloudinary:", error);
    throw error;
  }
};

/**
 * Delete file from Cloudinary
 * @param {String} publicId - Cloudinary public ID
 * @param {String} resourceType - Resource type (image, video, raw)
 * @returns {Promise<Boolean>}
 */
export const deleteFromCloudinary = async (publicId, resourceType = "raw") => {
  try {
    ensureConfigured(); // Initialize on first use

    if (!isConfigured) {
      throw new Error("Cloudinary not configured");
    }

    const result = await cloudinary.uploader.destroy(publicId, {
      resource_type: resourceType,
    });

    logger.info(`File deleted from Cloudinary: ${publicId}`);
    return result.result === "ok";
  } catch (error) {
    logger.error("Error deleting from Cloudinary:", error);
    throw error;
  }
};

/**
 * Get file details from Cloudinary
 * @param {String} publicId
 * @returns {Promise<Object>}
 */
export const getCloudinaryFileDetails = async (publicId) => {
  try {
    ensureConfigured(); // Initialize on first use

    if (!isConfigured) {
      throw new Error("Cloudinary not configured");
    }

    const result = await cloudinary.api.resource(publicId, {
      resource_type: "raw",
    });

    return result;
  } catch (error) {
    logger.error("Error getting Cloudinary file details:", error);
    throw error;
  }
};

/**
 * Generate transformation URL for images
 * @param {String} publicId
 * @param {Object} transformations
 * @returns {String}
 */
export const getTransformedImageUrl = (publicId, transformations = {}) => {
  ensureConfigured(); // Initialize on first use

  if (!isConfigured) {
    throw new Error("Cloudinary not configured");
  }

  return cloudinary.url(publicId, {
    ...transformations,
    secure: true,
  });
};

export default {
  uploadToCloudinary,
  deleteFromCloudinary,
  getCloudinaryFileDetails,
  getTransformedImageUrl,
  cloudinary,
};
