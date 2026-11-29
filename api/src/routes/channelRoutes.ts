import { Router } from "express";
import { createChannel, deleteChannel, listChannels, testChannel, updateChannel } from "../controllers/channelController";

const router = Router();

router.get("/", listChannels);
router.post("/", createChannel);
router.put("/:id", updateChannel);
router.delete("/:id", deleteChannel);
router.post("/:id/test", testChannel);

export default router;
