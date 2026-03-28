import { questionGenerationQueue } from "./queue.js";
import Quiz from "../models/Quiz.js";
import Question from "../models/Question.js";
import logger from "../utils/logger.js";
import axios from "axios";

// Process jobs from the queue
questionGenerationQueue.process(async (job) => {
  const { quizId, text, options } = job.data;

  try {
    logger.info(`Starting question generation for quiz ${quizId}`);

    // Update quiz status
    await Quiz.findByIdAndUpdate(quizId, {
      status: "generating",
      "aiMetadata.processingStatus": "processing",
      "aiMetadata.startedAt": new Date(),
    });

    // Call Python service
    const response = await axios.post(
      `${process.env.PYTHON_AI_SERVICE_URL}/api/generate-questions`,
      {
        text: text,
        num_questions: options.numQuestions || 10,
        difficulty: options.difficulty || "mixed",
        question_types: options.questionTypes || [
          "multipleChoice",
          "trueFalse",
        ],
        topics: options.topic ? [options.topic] : null,
        context_aware: true,
      },
      {
        timeout: 1200000, // 20 minutes
        headers: {
          "Content-Type": "application/json",
        },
      },
    );

    const questions = response.data.questions;

    if (!questions || questions.length === 0) {
      throw new Error("No questions could be generated from the text");
    }

    logger.info(
      `✅ Received ${questions.length} questions from Python service`,
    );

    // ✅ FIX: Transform questions to match MongoDB schema
    const questionDocs = await Question.insertMany(
      questions
        .map((q, index) => {
          // Transform options format
          let transformedOptions = undefined;

          if (q.type === "multipleChoice" || q.type === "trueFalse") {
            // Ensure options are in correct format
            transformedOptions = (q.options || []).map((opt) => {
              // If option is already an object with text/isCorrect
              if (typeof opt === "object" && opt.text) {
                return {
                  text: opt.text,
                  isCorrect: opt.isCorrect || false,
                };
              }
              // If option is a string, convert it
              else if (typeof opt === "string") {
                return {
                  text: opt,
                  isCorrect: opt === q.correct_answer,
                };
              }
              // Fallback
              else {
                logger.warn(
                  `⚠️  Invalid option format for question ${index}: ${JSON.stringify(opt)}`,
                );
                return {
                  text: String(opt),
                  isCorrect: false,
                };
              }
            });

            // Validate we have options
            if (!transformedOptions || transformedOptions.length === 0) {
              logger.error(`❌ Question ${index} has no valid options`);
              return null; // Skip this question
            }

            // Validate at least one option has text
            if (
              transformedOptions.every(
                (opt) => !opt.text || opt.text.trim() === "",
              )
            ) {
              logger.error(`❌ Question ${index} has empty option texts`);
              return null; // Skip this question
            }
          }

          return {
            quiz: quizId,
            type: q.type,
            text: q.text,
            options: transformedOptions,
            correctAnswer:
              q.type === "shortAnswer" ? q.correct_answer : undefined,
            explanation: q.explanation,
            points: q.points || 1,
            difficulty: q.difficulty || "medium",
            sourceContext: q.source_context || q.sourceContext,
            topic: q.topic,
            aiGenerated: true,
            isActive: true, // explicit — insertMany bypasses schema defaults
            aiMetadata: {
              confidence: q.confidence || 0.8,
              keywords: q.keywords || [],
            },
            order: index,
          };
        })
        .filter((q) => q !== null), // Remove null questions
    );

    logger.info(
      `✅ Inserted ${questionDocs.length} valid questions into database`,
    );

    if (questionDocs.length === 0) {
      throw new Error("All generated questions were invalid");
    }

    // Update quiz with generated questions
    const quiz = await Quiz.findById(quizId);
    quiz.questions = questionDocs.map((q) => q._id);
    quiz.status = "review";
    quiz.aiMetadata.processingStatus = "completed";
    quiz.aiMetadata.completedAt = new Date();
    quiz.aiMetadata.generationTime = (Date.now() - job.timestamp) / 1000;

    await quiz.updateMetadata();

    logger.info(
      `✅ Successfully generated ${questionDocs.length} questions for quiz ${quizId}`,
    );

    // Emit socket event
    if (global.io) {
      global.io.to(`user:${quiz.creator}`).emit("quiz:generated", {
        quizId: quiz._id,
        questionsGenerated: questionDocs.length,
      });
    }

    return {
      success: true,
      quizId,
      questionsGenerated: questionDocs.length,
    };
  } catch (error) {
    logger.error(`Error processing job for quiz ${quizId}:`, error.message);

    // Update quiz with failure status
    await Quiz.findByIdAndUpdate(quizId, {
      status: "failed",
      "aiMetadata.processingStatus": "failed",
      "aiMetadata.error": error.message,
      "aiMetadata.failedAt": new Date(),
    });

    throw error;
  }
});

// NEW FUNCTION: Intelligent chunk processing
async function processLargeTextIntelligently(text, options, quizId) {
  const allQuestions = [];
  const maxQuestions = options.numQuestions || 10;

  // Strategy 1: If text is small, process directly
  if (text.length <= 10000) {
    logger.info(`Text is small (${text.length} chars), processing directly`);
    return await generateQuestionsFromChunk(text, 0, maxQuestions, options);
  }

  // Strategy 2: For large text, use intelligent chunking
  logger.info(
    `Processing large text (${text.length} chars) using intelligent chunking`,
  );

  // 1. Split into meaningful chunks (by paragraphs/sections)
  const chunks = splitTextIntelligently(text, 10000); // ~10K chars per chunk
  logger.info(`Split text into ${chunks.length} chunks`);

  // 2. Process chunks in parallel (with limit)
  const chunkPromises = [];
  const maxParallelChunks = 3;
  const questionsPerChunk = Math.ceil(
    maxQuestions / Math.min(chunks.length, maxParallelChunks),
  );

  for (let i = 0; i < Math.min(chunks.length, maxParallelChunks); i++) {
    chunkPromises.push(
      generateQuestionsFromChunk(chunks[i], i, questionsPerChunk, options)
        .then((questions) => {
          logger.info(`Chunk ${i} generated ${questions.length} questions`);
          return questions;
        })
        .catch((error) => {
          logger.warn(`Chunk ${i} failed: ${error.message}`);
          return []; // Return empty array if chunk fails
        }),
    );
  }

  // 3. Wait for all chunks to complete
  const chunkResults = await Promise.all(chunkPromises);

  // 4. Combine and deduplicate questions
  for (const questions of chunkResults) {
    allQuestions.push(...questions);
  }

  // 5. Limit to requested number and shuffle
  const shuffled = allQuestions.sort(() => Math.random() - 0.5);
  return shuffled.slice(0, maxQuestions);
}

// NEW FUNCTION: Intelligent text splitting
function splitTextIntelligently(text, maxChunkSize = 10000) {
  const chunks = [];

  // Try to split by double newlines (paragraphs)
  const paragraphs = text.split(/\n\s*\n/);
  let currentChunk = "";

  for (const paragraph of paragraphs) {
    if (currentChunk.length + paragraph.length <= maxChunkSize) {
      currentChunk += (currentChunk ? "\n\n" : "") + paragraph;
    } else {
      if (currentChunk) {
        chunks.push(currentChunk);
      }
      currentChunk = paragraph;
    }
  }

  if (currentChunk) {
    chunks.push(currentChunk);
  }

  // If still too large, split by sentences
  if (
    chunks.length === 0 ||
    chunks.some((chunk) => chunk.length > maxChunkSize * 2)
  ) {
    return splitTextBySentences(text, maxChunkSize);
  }

  return chunks;
}

// NEW FUNCTION: Split by sentences
function splitTextBySentences(text, maxChunkSize = 10000) {
  const chunks = [];
  const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
  let currentChunk = "";

  for (const sentence of sentences) {
    if (currentChunk.length + sentence.length <= maxChunkSize) {
      currentChunk += sentence;
    } else {
      if (currentChunk) {
        chunks.push(currentChunk);
      }
      currentChunk = sentence;
    }
  }

  if (currentChunk) {
    chunks.push(currentChunk);
  }

  return chunks;
}

// NEW FUNCTION: Generate questions from a single chunk
async function generateQuestionsFromChunk(
  chunk,
  chunkIndex,
  maxQuestions,
  options,
) {
  try {
    const response = await axios.post(
      `${process.env.PYTHON_AI_SERVICE_URL}/api/generate-questions`,
      {
        text: chunk,
        num_questions: Math.min(maxQuestions, 5), // Max 5 per chunk
        difficulty: options.difficulty,
        question_types: options.questionTypes,
        topics: options.topic ? [options.topic] : null,
        context_aware: true,
      },
      {
        timeout: 600000, // 10 minutes per chunk
        headers: {
          "Content-Type": "application/json",
        },
      },
    );

    if (response.data && response.data.questions) {
      return response.data.questions.map((q, index) => ({
        ...q,
        chunkIndex,
        orderInChunk: index,
      }));
    }

    return [];
  } catch (error) {
    logger.warn(
      `Failed to generate questions from chunk ${chunkIndex}: ${error.message}`,
    );
    return []; // Return empty instead of throwing
  }
}

export default questionGenerationQueue;
