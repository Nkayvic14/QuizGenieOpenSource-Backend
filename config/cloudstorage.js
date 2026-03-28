import { Storage } from "@google-cloud/storage";
import logger from "../utils/logger.js";
import path from "path";

/**
 * Google Cloud Storage configuration and utilities
 */

let storage;
let bucket;

try {
  // Initialize Google Cloud Storage
  storage = new Storage({
    projectId: process.env.GCP_PROJECT_ID,
    keyFilename: process.env.GOOGLE_APPLICATION_CREDENTIALS,
  });

  bucket = storage.bucket(process.env.GCS_BUCKET_NAME);

  logger.info("✅ Google Cloud Storage configured successfully");
} catch (error) {
  logger.error("Failed to initialize Google Cloud Storage:", error);
  logger.warn("⚠️  File upload functionality will be disabled");
}

/**
 * Upload file to Google Cloud Storage
 * @param {Object} file - Multer file object
 * @param {String} fileName - Destination file name
 * @returns {Promise<Object>} - Upload result with publicUrl and filename
 */
export const uploadToGCS = async (file, fileName) => {
  try {
    if (!bucket) {
      throw new Error("Google Cloud Storage not configured");
    }

    const blob = bucket.file(fileName);
    const blobStream = blob.createWriteStream({
      resumable: false,
      metadata: {
        contentType: file.mimetype,
        metadata: {
          originalName: file.originalname,
          uploadedAt: new Date().toISOString(),
        },
      },
    });

    return new Promise((resolve, reject) => {
      blobStream.on("error", (err) => {
        logger.error("GCS upload error:", err);
        reject(new Error(`Failed to upload file to GCS: ${err.message}`));
      });

      blobStream.on("finish", async () => {
        try {
          // Make the file publicly accessible (optional - remove if files should be private)
          // await blob.makePublic();

          const publicUrl = `https://storage.googleapis.com/${bucket.name}/${blob.name}`;

          logger.info(`File uploaded to GCS: ${fileName}`);

          resolve({
            publicUrl,
            filename: fileName,
          });
        } catch (error) {
          reject(error);
        }
      });

      blobStream.end(file.buffer);
    });
  } catch (error) {
    logger.error("Error in uploadToGCS:", error);
    throw error;
  }
};

/**
 * Delete file from Google Cloud Storage
 * @param {String} fileName - File name to delete
 * @returns {Promise<Boolean>}
 */
export const deleteFromGCS = async (fileName) => {
  try {
    if (!bucket) {
      throw new Error("Google Cloud Storage not configured");
    }

    await bucket.file(fileName).delete();
    logger.info(`File deleted from GCS: ${fileName}`);
    return true;
  } catch (error) {
    // If file doesn't exist, consider it a success
    if (error.code === 404) {
      logger.warn(`File not found in GCS: ${fileName}`);
      return true;
    }

    logger.error("Error deleting from GCS:", error);
    throw error;
  }
};

/**
 * Generate signed URL for temporary access to private files
 * @param {String} fileName - File name
 * @param {Number} expirationMinutes - URL expiration time in minutes (default: 60)
 * @returns {Promise<String>} - Signed URL
 */
export const getSignedUrl = async (fileName, expirationMinutes = 60) => {
  try {
    if (!bucket) {
      throw new Error("Google Cloud Storage not configured");
    }

    const options = {
      version: "v4",
      action: "read",
      expires: Date.now() + expirationMinutes * 60 * 1000,
    };

    const [url] = await bucket.file(fileName).getSignedUrl(options);
    return url;
  } catch (error) {
    logger.error("Error generating signed URL:", error);
    throw error;
  }
};

/**
 * Check if file exists in GCS
 * @param {String} fileName - File name to check
 * @returns {Promise<Boolean>}
 */
export const fileExists = async (fileName) => {
  try {
    if (!bucket) {
      throw new Error("Google Cloud Storage not configured");
    }

    const [exists] = await bucket.file(fileName).exists();
    return exists;
  } catch (error) {
    logger.error("Error checking file existence:", error);
    return false;
  }
};

/**
 * Get file metadata from GCS
 * @param {String} fileName - File name
 * @returns {Promise<Object>} - File metadata
 */
export const getFileMetadata = async (fileName) => {
  try {
    if (!bucket) {
      throw new Error("Google Cloud Storage not configured");
    }

    const [metadata] = await bucket.file(fileName).getMetadata();
    return {
      size: metadata.size,
      contentType: metadata.contentType,
      created: metadata.timeCreated,
      updated: metadata.updated,
      md5Hash: metadata.md5Hash,
    };
  } catch (error) {
    logger.error("Error getting file metadata:", error);
    throw error;
  }
};

/**
 * Download file from GCS
 * @param {String} fileName - File name
 * @returns {Promise<Buffer>} - File buffer
 */
export const downloadFromGCS = async (fileName) => {
  try {
    if (!bucket) {
      throw new Error("Google Cloud Storage not configured");
    }

    const [buffer] = await bucket.file(fileName).download();
    logger.info(`File downloaded from GCS: ${fileName}`);
    return buffer;
  } catch (error) {
    logger.error("Error downloading from GCS:", error);
    throw error;
  }
};

/**
 * List files in a specific folder/prefix
 * @param {String} prefix - Folder prefix
 * @param {Number} maxResults - Maximum number of results
 * @returns {Promise<Array>} - List of files
 */
export const listFiles = async (prefix = "", maxResults = 1000) => {
  try {
    if (!bucket) {
      throw new Error("Google Cloud Storage not configured");
    }

    const [files] = await bucket.getFiles({
      prefix,
      maxResults,
    });

    return files.map((file) => ({
      name: file.name,
      size: file.metadata.size,
      contentType: file.metadata.contentType,
      created: file.metadata.timeCreated,
    }));
  } catch (error) {
    logger.error("Error listing files:", error);
    throw error;
  }
};

export default {
  uploadToGCS,
  deleteFromGCS,
  getSignedUrl,
  fileExists,
  getFileMetadata,
  downloadFromGCS,
  listFiles,
};
