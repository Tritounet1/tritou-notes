import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import path from "node:path";
import config from "./config/config";
import { prisma } from "./config/prismaClient";
import { authHandler } from "./middlewares/authMiddleware";
import { errorHandler } from "./middlewares/errorHandler";
import aiRoutes from "./routes/aiRoutes";
import folderRoutes from "./routes/folderRoutes";
import authAdminRoutes from "./routes/authAdminRoutes";
import authRoutes from "./routes/authRoutes";
import documentHistoryRoutes from "./routes/documentHistoryRoutes";
import documentRoutes from "./routes/documentRoutes";
import instanceScrapeHistoryRoutes from "./routes/instanceScrapeHistoryRoutes";
import instanceScrapeRoutes from "./routes/instanceScrapeRoutes";
import scraperRoutes from "./routes/scraperRoutes";
import scrapingSchedulerRoutes from "./routes/scrapingSchedulerRoutes";
import settingsRoutes from "./routes/settingsRoutes";
import mcpTokenRoutes from "./routes/mcpTokenRoutes";
import mcpRoutes from "./mcp/http";
import linkPreviewRoutes from "./routes/linkPreviewRoutes";
import userPermissionsRoutes from "./routes/userPermissionsRoutes";
import userRoutes from "./routes/userRoutes";
import trashRoutes from "./routes/trashRoutes";
import alertRoutes from "./routes/alertRoutes";
import notificationRoutes from "./routes/notificationRoutes";
import flashcardRoutes from "./routes/flashcardRoutes";
import todoRoutes from "./routes/todoRoutes";
import commentRoutes from "./routes/commentRoutes";
import channelRoutes from "./routes/channelRoutes";

const app = express();
app.disable("x-powered-by");

// The settings row is a singleton read with findFirst everywhere.
const initAppSettings = async () => {
  if (!(await prisma.settings.findFirst())) await prisma.settings.create({ data: {} });
};

// A database that is not up yet must not crash the process with an unhandled rejection.
initAppSettings().catch((error) => console.error("Could not initialise the settings:", error));

app.use(
  cors({
    origin: config.frontendUrl,
    credentials: true,
    // Browsers keep the preflight answer (Chrome caps it at 2 h): one OPTIONS per route, not per call.
    maxAge: 7200,
  }),
);

// Compressed JSON (page lists, scheduler results…). Streams are never buffered: server-sent
// events (assistant replies) and the MCP transport go out as they are written.
app.use(
  compression({
    filter: (req, res) => {
      if (req.path === "/mcp" || /^\/api\/ai\/conversations\/[^/]+\/messages$/.test(req.path)) return false;
      if (String(res.getHeader("Content-Type") ?? "").startsWith("text/event-stream")) return false;
      return compression.filter(req, res);
    },
  }),
);

app.use(cookieParser());
// /api/ai, /mcp and the scraper / scheduler imports parse their own, larger bodies (chat
// attachments, page contents, scraper code), after authentication.
app.use(/^(?!\/api\/ai\/|\/mcp(\/|$)|\/api\/(scrapers|scraping-schedulers)\/import$)/, express.json());

app.use("/health", (req, res) => res.sendStatus(200));

// Browsers request this path when opening API resources directly, including images.
app.get("/favicon.ico", (_req, res) => {
  res.sendFile(path.resolve(__dirname, "../public/tritou-notes-logo.png"));
});

// Routes for init the first user (admin user) and invitations
app.use("/api/admin-auth", authAdminRoutes);

// Routes without connection needed
app.use("/auth", authRoutes);

// MCP server (personal Bearer token, checked by the route itself)
app.use(mcpRoutes);

// Auth middleware for check if user is connected
app.use(authHandler);

// Routes with connection needed
app.use("/api/documents", documentRoutes);
app.use("/api/folders", folderRoutes);
app.use("/api/trash", trashRoutes);
app.use("/api/alerts", alertRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/todos", todoRoutes);
app.use("/api/flashcards", flashcardRoutes);
app.use("/api/comments", commentRoutes);
app.use("/api/notification-channels", channelRoutes);
app.use("/api/document-histories", documentHistoryRoutes);
app.use("/api/scrapers", scraperRoutes);
app.use("/api/instance-scrape", instanceScrapeRoutes);
app.use("/api/user-permissions", userPermissionsRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/users", userRoutes);
app.use("/api/scraping-schedulers", scrapingSchedulerRoutes);
app.use("/api/instance-scrape-histories", instanceScrapeHistoryRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/mcp-tokens", mcpTokenRoutes);
app.use("/api/link-preview", linkPreviewRoutes);

// Global error handler
app.use(errorHandler);

export default app;
