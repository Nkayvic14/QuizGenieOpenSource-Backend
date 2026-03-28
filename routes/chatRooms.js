import express from "express";
import {
  createChatRoom,
  getChatRooms,
  getDiscoverableRooms,
  joinChatRoom,
  handleJoinRequest,
  updateChatRoom,
  kickMember,
  leaveChatRoom,
  getJoinRequests,
} from "../controllers/chatRoomController.js";
import { protect } from "../middleware/auth.js";

const router = express.Router();

// All routes require auth
router.use(protect);

router.get("/", getChatRooms);
router.get("/discoverable", getDiscoverableRooms);
router.post("/", createChatRoom);
router.post("/:id/join", joinChatRoom);
router.get("/:id/requests", getJoinRequests);
router.patch("/:id/requests/:userId", handleJoinRequest);
router.patch("/:id", updateChatRoom);
router.delete("/:id/members/:userId", kickMember);
router.delete("/:id/leave", leaveChatRoom);

export default router;
