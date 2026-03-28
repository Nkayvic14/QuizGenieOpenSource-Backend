import jwt from "jsonwebtoken";
import logger from "../utils/logger.js";

/**
 * Initialize Socket.IO service for real-time features
 */
export const initSocketService = (io) => {
  // In-memory chat history (persists while server is running)
  const chatHistory = {};

  // Store io instance globally for use in controllers
  global.io = io;

  // Authentication middleware
  io.use(async (socket, next) => {
    try {
      const token =
        socket.handshake.auth.token ||
        socket.handshake.headers.authorization?.split(" ")[1];

      if (!token) {
        // Allow anonymous connections
        socket.userId = null;
        socket.isAnonymous = true;
        return next();
      }

      // Verify token
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      socket.userId = decoded.id;
      socket.userRole = decoded.role;
      socket.isAnonymous = false;

      logger.info(`Socket authenticated: User ${socket.userId}`);
      next();
    } catch (error) {
      logger.error("Socket authentication error:", error);
      socket.userId = null;
      socket.isAnonymous = true;
      next();
    }
  });

  io.on("connection", (socket) => {
    logger.info(
      `Socket connected: ${socket.id} (User: ${socket.userId || "anonymous"})`,
    );

    // Join user-specific room
    if (socket.userId) {
      socket.join(`user:${socket.userId}`);

      // Emit connection success
      socket.emit("connected", {
        socketId: socket.id,
        userId: socket.userId,
        timestamp: new Date(),
      });
    }

    // Handle quiz attempt room joining
    socket.on("join:attempt", (attemptId) => {
      socket.join(`attempt:${attemptId}`);
      logger.info(`Socket ${socket.id} joined attempt room: ${attemptId}`);

      socket.emit("joined:attempt", { attemptId });
    });

    // Handle quiz room joining (for teachers monitoring)
    socket.on("join:quiz", (quizId) => {
      if (!socket.isAnonymous) {
        socket.join(`quiz:${quizId}`);
        logger.info(`Socket ${socket.id} joined quiz room: ${quizId}`);

        socket.emit("joined:quiz", { quizId });
      }
    });

    // Handle quiz progress updates
    socket.on("attempt:progress", (data) => {
      const { attemptId, questionNumber, totalQuestions } = data;

      // Broadcast to quiz room (for teachers to see real-time progress)
      socket.to(`quiz:${data.quizId}`).emit("student:progress", {
        attemptId,
        userId: socket.userId,
        questionNumber,
        totalQuestions,
        progress: Math.round((questionNumber / totalQuestions) * 100),
      });
    });

    // Handle typing indicator for collaborative features (future)
    socket.on("typing:start", (room) => {
      socket.to(room).emit("user:typing", {
        userId: socket.userId,
        timestamp: new Date(),
      });
    });

    socket.on("typing:stop", (room) => {
      socket.to(room).emit("user:stopped-typing", {
        userId: socket.userId,
      });
    });

    // Handle quiz generation status updates
    socket.on("subscribe:quiz-generation", (quizId) => {
      socket.join(`quiz-gen:${quizId}`);
      logger.info(
        `Socket ${socket.id} subscribed to quiz generation: ${quizId}`,
      );
    });

    // Handle live quiz sessions (future feature)
    socket.on("join:live-session", (sessionId) => {
      socket.join(`live:${sessionId}`);

      // Notify others in the session
      socket.to(`live:${sessionId}`).emit("participant:joined", {
        userId: socket.userId,
        timestamp: new Date(),
      });

      logger.info(`Socket ${socket.id} joined live session: ${sessionId}`);
    });

    // ── Chat Handlers ──────────────────────────────────────────────────────────

    socket.on("chat:join", ({ room }) => {
      socket.join(room);
      socket.currentChatRoom = room;
      logger.info(`Socket ${socket.id} joined chat room: ${room}`);
    });

    socket.on("chat:leave", ({ room }) => {
      socket.leave(room);
      logger.info(`Socket ${socket.id} left chat room: ${room}`);
    });

    socket.on("chat:history", ({ room }) => {
      const history = chatHistory[room] || [];
      socket.emit("chat:history", { room, messages: history });
    });

    socket.on("chat:message", async (msg) => {
      const room = msg.room;
      if (!room) return;

      const saved = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        room,
        text: msg.text,
        userId: msg.userId || socket.userId || "anon",
        senderName: msg.senderName || "Anonymous",
        senderRole: msg.senderRole || "student",
        createdAt: msg.createdAt || new Date().toISOString(),
      };

      // Save to in-memory history (keep last 100 per room)
      if (!chatHistory[room]) chatHistory[room] = [];
      chatHistory[room].push(saved);
      if (chatHistory[room].length > 100) chatHistory[room].shift();

      // Update lastActivity for DB-backed private rooms
      if (room.startsWith("private:")) {
        try {
          const { default: ChatRoomModel } =
            await import("../models/ChatRoom.js");
          await ChatRoomModel.findByIdAndUpdate(room.replace("private:", ""), {
            lastActivity: new Date(),
          });
        } catch {}
      }

      // Broadcast to everyone in room INCLUDING sender (so sender gets confirmed msg)
      io.to(room).emit("chat:message", saved);
    });

    socket.on("chat:typing", ({ room, userId, userName }) => {
      socket.to(room).emit("chat:typing", { userId, userName });
    });

    socket.on("chat:stop-typing", ({ room, userId }) => {
      socket.to(room).emit("chat:stop-typing", { userId });
    });

    socket.on("chat:online", ({ room }) => {
      const count = io.sockets.adapter.rooms.get(room)?.size || 1;
      socket.emit("chat:online-count", { count });
    });

    // ── End Chat Handlers ────────────────────────────────────────────────────

    // Handle disconnection
    socket.on("disconnect", () => {
      logger.info(
        `Socket disconnected: ${socket.id} (User: ${socket.userId || "anonymous"})`,
      );

      // Notify rooms about disconnection
      if (socket.userId) {
        io.emit("user:offline", { userId: socket.userId });
      }
    });

    // Handle errors
    socket.on("error", (error) => {
      logger.error(`Socket error for ${socket.id}:`, error);
    });
  });

  // Utility functions for emitting events from controllers

  /**
   * Emit notification to specific user
   */
  io.emitToUser = (userId, event, data) => {
    io.to(`user:${userId}`).emit(event, data);
  };

  /**
   * Emit quiz update to all subscribers
   */
  io.emitQuizUpdate = (quizId, event, data) => {
    io.to(`quiz:${quizId}`).emit(event, data);
  };

  /**
   * Broadcast to all connected clients
   */
  io.broadcast = (event, data) => {
    io.emit(event, data);
  };

  /**
   * Get online users count
   */
  io.getOnlineUsersCount = () => {
    return io.engine.clientsCount;
  };

  logger.info("✅ Socket.IO service initialized");
};

/**
 * Emit quiz generation progress
 */
export const emitQuizGenerationProgress = (quizId, progress) => {
  if (global.io) {
    global.io.to(`quiz-gen:${quizId}`).emit("quiz:generation-progress", {
      quizId,
      progress,
      timestamp: new Date(),
    });
  }
};

/**
 * Emit quiz generation completed
 */
export const emitQuizGenerationComplete = (quizId, data) => {
  if (global.io) {
    global.io.to(`quiz-gen:${quizId}`).emit("quiz:generation-complete", {
      quizId,
      ...data,
      timestamp: new Date(),
    });
  }
};

/**
 * Emit real-time leaderboard update
 */
export const emitLeaderboardUpdate = (data) => {
  if (global.io) {
    global.io.emit("leaderboard:update", {
      ...data,
      timestamp: new Date(),
    });
  }
};

export default initSocketService;
