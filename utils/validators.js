import { body, param, query, validationResult } from "express-validator";

/**
 * Validation middleware wrapper
 */
export const validate = (validations) => {
  return async (req, res, next) => {
    await Promise.all(validations.map((validation) => validation.run(req)));

    const errors = validationResult(req);
    if (errors.isEmpty()) {
      return next();
    }

    return res.status(400).json({
      success: false,
      message: "Validation failed",
      errors: errors.array().map((err) => ({
        field: err.param,
        message: err.msg,
      })),
    });
  };
};

/**
 * Auth validation rules
 */
export const registerValidation = [
  body("firstName")
    .trim()
    .notEmpty()
    .withMessage("First name is required")
    .isLength({ min: 2, max: 50 })
    .withMessage("First name must be 2-50 characters"),

  body("lastName")
    .trim()
    .notEmpty()
    .withMessage("Last name is required")
    .isLength({ min: 2, max: 50 })
    .withMessage("Last name must be 2-50 characters"),

  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email is required")
    .isEmail()
    .withMessage("Must be a valid email")
    .normalizeEmail(),

  body("password")
    .notEmpty()
    .withMessage("Password is required")
    .isLength({ min: 8 })
    .withMessage("Password must be at least 8 characters")
    .matches(/[A-Z]/)
    .withMessage("Password must contain at least one uppercase letter")
    .matches(/[0-9]/)
    .withMessage("Password must contain at least one number"),

  body("role")
    .optional()
    .isIn(["student", "teacher", "admin"])
    .withMessage("Invalid role"),
];

export const loginValidation = [
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email is required")
    .isEmail()
    .withMessage("Must be a valid email")
    .normalizeEmail(),

  body("password").notEmpty().withMessage("Password is required"),
];

/**
 * Quiz validation rules
 */
export const createQuizValidation = [
  body("title")
    .trim()
    .notEmpty()
    .withMessage("Quiz title is required")
    .isLength({ min: 5, max: 200 })
    .withMessage("Title must be 5-200 characters"),

  body("fileIds")
    .isArray({ min: 1 })
    .withMessage("At least one file is required"),

  body("numQuestions")
    .optional()
    .isInt({ min: 1, max: 50 })
    .withMessage("Number of questions must be between 1 and 50"),

  body("difficulty")
    .optional()
    .isIn(["easy", "medium", "hard", "mixed"])
    .withMessage("Invalid difficulty level"),

  body("questionTypes")
    .optional()
    .isArray()
    .withMessage("Question types must be an array"),
];

export const updateQuizValidation = [
  body("title")
    .optional()
    .trim()
    .isLength({ min: 5, max: 200 })
    .withMessage("Title must be 5-200 characters"),

  body("settings.timeLimit")
    .optional()
    .isInt({ min: 0 })
    .withMessage("Time limit must be a positive number"),

  body("settings.passingScore")
    .optional()
    .isInt({ min: 0, max: 100 })
    .withMessage("Passing score must be between 0 and 100"),

  body("visibility")
    .optional()
    .isIn(["public", "private", "unlisted"])
    .withMessage("Invalid visibility option"),
];

/**
 * Question validation rules
 */
export const createQuestionValidation = [
  body("type")
    .notEmpty()
    .withMessage("Question type is required")
    .isIn(["multipleChoice", "trueFalse", "shortAnswer"])
    .withMessage("Invalid question type"),

  body("text")
    .trim()
    .notEmpty()
    .withMessage("Question text is required")
    .isLength({ min: 10, max: 1000 })
    .withMessage("Question text must be 10-1000 characters"),

  body("points")
    .optional()
    .isInt({ min: 1 })
    .withMessage("Points must be at least 1"),

  body("difficulty")
    .optional()
    .isIn(["easy", "medium", "hard"])
    .withMessage("Invalid difficulty level"),
];

/**
 * Attempt validation rules
 */
export const startAttemptValidation = [
  body("quizId")
    .notEmpty()
    .withMessage("Quiz ID is required")
    .isMongoId()
    .withMessage("Invalid quiz ID"),

  body("accessCode")
    .optional({ checkFalsy: true })
    .trim()
    .isLength({ min: 6, max: 12 })
    .withMessage("Access code must be 6-12 characters")
    .toUpperCase(),
];

export const submitAnswerValidation = [
  body("questionId")
    .notEmpty()
    .withMessage("Question ID is required")
    .isMongoId()
    .withMessage("Invalid question ID"),

  body("answer").notEmpty().withMessage("Answer is required"),

  body("timeTaken")
    .optional()
    .isInt({ min: 0 })
    .withMessage("Time taken must be a positive number"),
];

/**
 * File validation rules
 */
export const updateFileValidation = [
  body("subject")
    .optional()
    .trim()
    .isLength({ max: 100 })
    .withMessage("Subject cannot exceed 100 characters"),

  body("course")
    .optional()
    .trim()
    .isLength({ max: 100 })
    .withMessage("Course cannot exceed 100 characters"),

  body("tags").optional().isArray().withMessage("Tags must be an array"),
];

/**
 * User profile validation rules
 */
export const updateProfileValidation = [
  body("firstName")
    .optional()
    .trim()
    .isLength({ min: 2, max: 50 })
    .withMessage("First name must be 2-50 characters"),

  body("lastName")
    .optional()
    .trim()
    .isLength({ min: 2, max: 50 })
    .withMessage("Last name must be 2-50 characters"),

  body("phone")
    .optional()
    .matches(/^\+?[\d\s-()]+$/)
    .withMessage("Invalid phone number format"),

  body("bio")
    .optional()
    .isLength({ max: 500 })
    .withMessage("Bio cannot exceed 500 characters"),

  body("title")
    .optional()
    .isIn(["Dr.", "Prof.", "Mr.", "Ms.", "Mrs."])
    .withMessage("Invalid title"),

  body("department")
    .optional()
    .isLength({ max: 100 })
    .withMessage("Department cannot exceed 100 characters"),
];

/**
 * ID parameter validation
 */
export const mongoIdValidation = [
  param("id").isMongoId().withMessage("Invalid ID format"),
];

/**
 * Pagination validation
 */
export const paginationValidation = [
  query("page")
    .optional()
    .isInt({ min: 1 })
    .withMessage("Page must be a positive integer"),

  query("limit")
    .optional()
    .isInt({ min: 1, max: 100 })
    .withMessage("Limit must be between 1 and 100"),
];

export default {
  validate,
  registerValidation,
  loginValidation,
  createQuizValidation,
  updateQuizValidation,
  createQuestionValidation,
  startAttemptValidation,
  submitAnswerValidation,
  updateFileValidation,
  updateProfileValidation,
  mongoIdValidation,
  paginationValidation,
};
