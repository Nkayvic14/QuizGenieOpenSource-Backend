import ChatRoomModel from "../models/ChatRoom.js";
import logger from "../utils/logger.js";

/**
 * @desc  Create a private chat room
 * @route POST /api/chat/rooms
 * @access Private
 */
export const createChatRoom = async (req, res) => {
  try {
    const { name, description, accessType, accessCode, maxMembers } = req.body;
    if (!name?.trim()) {
      return res
        .status(400)
        .json({ success: false, message: "Room name is required" });
    }

    const room = await ChatRoomModel.create({
      name: name.trim(),
      description: description?.trim() || "",
      creator: req.user._id,
      accessType: accessType || "code", // "code" | "approval" | "open"
      accessCode: accessType === "code" ? accessCode?.trim() : undefined,
      maxMembers: maxMembers || 50,
      members: [{ user: req.user._id, role: "admin", joinedAt: new Date() }],
    });

    await room.populate("creator", "firstName lastName email");

    res.status(201).json({ success: true, data: room });
  } catch (error) {
    logger.error("Create chat room error:", error);
    res.status(500).json({ success: false, message: "Error creating room" });
  }
};

/**
 * @desc  Get all public + user's private rooms
 * @route GET /api/chat/rooms
 * @access Private
 */
export const getChatRooms = async (req, res) => {
  try {
    const rooms = await ChatRoomModel.find({
      $or: [{ accessType: "open" }, { "members.user": req.user._id }],
    })
      .populate("creator", "firstName lastName")
      .select("-accessCode")
      .sort({ lastActivity: -1 });

    res.status(200).json({ success: true, data: rooms });
  } catch (error) {
    logger.error("Get chat rooms error:", error);
    res.status(500).json({ success: false, message: "Error fetching rooms" });
  }
};

/**
 * @desc  Join a room (code-based or open)
 * @route POST /api/chat/rooms/:id/join
 * @access Private
 */
export const joinChatRoom = async (req, res) => {
  try {
    const { accessCode } = req.body;
    const room = await ChatRoomModel.findById(req.params.id);

    if (!room)
      return res
        .status(404)
        .json({ success: false, message: "Room not found" });

    // Already a member
    const isMember = room.members.some(
      (m) => m.user.toString() === req.user._id.toString(),
    );
    if (isMember)
      return res
        .status(200)
        .json({ success: true, data: room, message: "Already a member" });

    // Max capacity check
    if (room.maxMembers && room.members.length >= room.maxMembers) {
      return res.status(400).json({ success: false, message: "Room is full" });
    }

    if (room.accessType === "code") {
      if (!accessCode || accessCode.trim() !== room.accessCode) {
        return res
          .status(403)
          .json({ success: false, message: "Incorrect access code" });
      }
      room.members.push({
        user: req.user._id,
        role: "member",
        joinedAt: new Date(),
      });
      await room.save();
      return res.status(200).json({ success: true, data: room });
    }

    if (room.accessType === "approval") {
      // Check if already requested
      const alreadyRequested = room.joinRequests?.some(
        (r) =>
          r.user.toString() === req.user._id.toString() &&
          r.status === "pending",
      );
      if (alreadyRequested) {
        return res
          .status(200)
          .json({
            success: true,
            pending: true,
            message: "Join request already sent",
          });
      }

      room.joinRequests = room.joinRequests || [];
      room.joinRequests.push({
        user: req.user._id,
        requestedAt: new Date(),
        status: "pending",
      });
      await room.save();

      // Notify room admins via socket
      const admins = room.members
        .filter((m) => m.role === "admin")
        .map((m) => m.user.toString());
      if (global.io) {
        admins.forEach((adminId) => {
          global.io.to(`user:${adminId}`).emit("chat:join-request", {
            roomId: room._id,
            roomName: room.name,
            userId: req.user._id,
            userName: `${req.user.firstName} ${req.user.lastName}`,
          });
        });
      }

      return res
        .status(200)
        .json({
          success: true,
          pending: true,
          message: "Join request sent to room admin",
        });
    }

    if (room.accessType === "open") {
      room.members.push({
        user: req.user._id,
        role: "member",
        joinedAt: new Date(),
      });
      await room.save();
      return res.status(200).json({ success: true, data: room });
    }

    return res
      .status(403)
      .json({ success: false, message: "Cannot join this room" });
  } catch (error) {
    logger.error("Join chat room error:", error);
    res.status(500).json({ success: false, message: "Error joining room" });
  }
};

/**
 * @desc  Approve or reject a join request (admin only)
 * @route PATCH /api/chat/rooms/:id/requests/:userId
 * @access Private (room admin)
 */
export const handleJoinRequest = async (req, res) => {
  try {
    const { action } = req.body; // "approve" | "reject"
    const room = await ChatRoomModel.findById(req.params.id);
    if (!room)
      return res
        .status(404)
        .json({ success: false, message: "Room not found" });

    // Must be admin
    const isAdmin = room.members.some(
      (m) =>
        m.user.toString() === req.user._id.toString() && m.role === "admin",
    );
    if (!isAdmin)
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });

    const request = room.joinRequests?.find(
      (r) => r.user.toString() === req.params.userId && r.status === "pending",
    );
    if (!request)
      return res
        .status(404)
        .json({ success: false, message: "Request not found" });

    request.status = action === "approve" ? "approved" : "rejected";

    if (action === "approve") {
      room.members.push({
        user: request.user,
        role: "member",
        joinedAt: new Date(),
      });
    }

    await room.save();

    // Notify the requesting user
    if (global.io) {
      global.io.to(`user:${req.params.userId}`).emit("chat:request-response", {
        roomId: room._id,
        roomName: room.name,
        approved: action === "approve",
      });
    }

    res.status(200).json({ success: true, message: `Request ${action}d` });
  } catch (error) {
    logger.error("Handle join request error:", error);
    res.status(500).json({ success: false, message: "Error handling request" });
  }
};

/**
 * @desc  Update room settings (admin only)
 * @route PATCH /api/chat/rooms/:id
 * @access Private (room admin)
 */
export const updateChatRoom = async (req, res) => {
  try {
    const { name, description, accessType, accessCode, maxMembers } = req.body;
    const room = await ChatRoomModel.findById(req.params.id);
    if (!room)
      return res
        .status(404)
        .json({ success: false, message: "Room not found" });

    const isAdmin = room.members.some(
      (m) =>
        m.user.toString() === req.user._id.toString() && m.role === "admin",
    );
    if (!isAdmin)
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });

    if (name) room.name = name.trim();
    if (description !== undefined) room.description = description.trim();
    if (accessType) room.accessType = accessType;
    if (accessType === "code" && accessCode)
      room.accessCode = accessCode.trim();
    if (maxMembers) room.maxMembers = maxMembers;

    await room.save();
    res.status(200).json({ success: true, data: room });
  } catch (error) {
    logger.error("Update chat room error:", error);
    res.status(500).json({ success: false, message: "Error updating room" });
  }
};

/**
 * @desc  Kick a member (admin only)
 * @route DELETE /api/chat/rooms/:id/members/:userId
 * @access Private (room admin)
 */
export const kickMember = async (req, res) => {
  try {
    const room = await ChatRoomModel.findById(req.params.id);
    if (!room)
      return res
        .status(404)
        .json({ success: false, message: "Room not found" });

    const isAdmin = room.members.some(
      (m) =>
        m.user.toString() === req.user._id.toString() && m.role === "admin",
    );
    if (!isAdmin)
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });

    // Can't kick another admin
    const targetMember = room.members.find(
      (m) => m.user.toString() === req.params.userId,
    );
    if (targetMember?.role === "admin") {
      return res
        .status(400)
        .json({ success: false, message: "Cannot kick another admin" });
    }

    room.members = room.members.filter(
      (m) => m.user.toString() !== req.params.userId,
    );
    await room.save();

    // Notify kicked user
    if (global.io) {
      global.io.to(`user:${req.params.userId}`).emit("chat:kicked", {
        roomId: room._id,
        roomName: room.name,
      });
    }

    res.status(200).json({ success: true, message: "Member removed" });
  } catch (error) {
    logger.error("Kick member error:", error);
    res.status(500).json({ success: false, message: "Error removing member" });
  }
};

/**
 * @desc  Leave a room
 * @route DELETE /api/chat/rooms/:id/leave
 * @access Private
 */
export const leaveChatRoom = async (req, res) => {
  try {
    const room = await ChatRoomModel.findById(req.params.id);
    if (!room)
      return res
        .status(404)
        .json({ success: false, message: "Room not found" });

    room.members = room.members.filter(
      (m) => m.user.toString() !== req.user._id.toString(),
    );
    await room.save();
    res.status(200).json({ success: true, message: "Left room" });
  } catch (error) {
    logger.error("Leave room error:", error);
    res.status(500).json({ success: false, message: "Error leaving room" });
  }
};

/**
 * @desc  Get pending join requests (admin only)
 * @route GET /api/chat/rooms/:id/requests
 * @access Private (room admin)
 */
export const getJoinRequests = async (req, res) => {
  try {
    const room = await ChatRoomModel.findById(req.params.id).populate(
      "joinRequests.user",
      "firstName lastName email",
    );
    if (!room)
      return res
        .status(404)
        .json({ success: false, message: "Room not found" });

    const isAdmin = room.members.some(
      (m) =>
        m.user.toString() === req.user._id.toString() && m.role === "admin",
    );
    if (!isAdmin)
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });

    const pending =
      room.joinRequests?.filter((r) => r.status === "pending") || [];
    res.status(200).json({ success: true, data: pending });
  } catch (error) {
    logger.error("Get join requests error:", error);
    res
      .status(500)
      .json({ success: false, message: "Error fetching requests" });
  }
};

/**
 * @desc  Get rooms user hasn't joined (for discovery)
 * @route GET /api/chat/rooms/discoverable
 * @access Private
 */
export const getDiscoverableRooms = async (req, res) => {
  try {
    const rooms = await ChatRoomModel.find({
      "members.user": { $ne: req.user._id },
      isArchived: false,
    })
      .populate("creator", "firstName lastName")
      .select("-accessCode")
      .sort({ lastActivity: -1 })
      .limit(20);

    res.status(200).json({ success: true, data: rooms });
  } catch (error) {
    logger.error("Get discoverable rooms error:", error);
    res.status(500).json({ success: false, message: "Error fetching rooms" });
  }
};
