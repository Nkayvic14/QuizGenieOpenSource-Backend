import logger from "../utils/logger.js";

/**
 * Check if user has required role(s)
 * @param  {...string} roles - Allowed roles
 */
export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Not authorized to access this route",
      });
    }

    if (!roles.includes(req.user.role)) {
      logger.warn(
        `Unauthorized access attempt by user ${req.user._id} with role ${req.user.role}`,
      );

      return res.status(403).json({
        success: false,
        message: `User role '${req.user.role}' is not authorized to access this route`,
      });
    }

    next();
  };
};

/**
 * Check if user owns the resource or is admin
 */
export const authorizeOwnerOrAdmin = (resourceUserIdField = "creator") => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Not authorized",
      });
    }

    // Admins can access everything
    if (req.user.role === "admin") {
      return next();
    }

    // Check if user owns the resource
    const resourceUserId =
      req.resource?.[resourceUserIdField]?.toString() ||
      req.params.userId?.toString();

    if (resourceUserId && resourceUserId === req.user._id.toString()) {
      return next();
    }

    return res.status(403).json({
      success: false,
      message: "Not authorized to access this resource",
    });
  };
};

/**
 * Check if user is teacher or admin
 */
export const requireTeacher = authorize("teacher", "admin");

/**
 * Check if user is admin
 */
export const requireAdmin = authorize("admin");

/**
 * Check if user can manage quiz (owner, admin)
 */
export const canManageQuiz = async (req, res, next) => {
  try {
    const Quiz = (await import("../models/Quiz.js")).default;

    const quiz = await Quiz.findById(req.params.id || req.params.quizId);

    if (!quiz) {
      return res.status(404).json({
        success: false,
        message: "Quiz not found",
      });
    }

    // Admin can manage all
    if (req.user.role === "admin") {
      req.quiz = quiz;
      return next();
    }

    // Creator can manage their own
    if (quiz.creator.toString() === req.user._id.toString()) {
      req.quiz = quiz;
      return next();
    }

    return res.status(403).json({
      success: false,
      message: "Not authorized to manage this quiz",
    });
  } catch (error) {
    logger.error("Error in canManageQuiz middleware:", error);
    return res.status(500).json({
      success: false,
      message: "Error checking permissions",
    });
  }
};
