const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");
const { RoomManager } = require("../game/roomManager");
const { GameEngine } = require("../game/gameEngine");
const { DuelGallery } = require("../game/duelGallery");
const { TableManager } = require("../game/multi/tableManager");
const { TableEngine } = require("../game/multi/tableEngine");
const { AiService } = require("../game/ai/aiService");
const { createMatchmakingService } = require("../socket/matchmakingHandlers");
const { registerSocketHandlers } = require("../socket/socketHandlers");
const logger = require("../utils/logger");
const eventBus = require("../utils/eventBus");

function createAppServer(options = {}) {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    maxHttpBufferSize: 64 * 1024,
    pingInterval: 20000,
    pingTimeout: 20000,
  });

  app.disable("x-powered-by");
  app.get("/healthz", (_req, res) => res.json({ ok: true }));
  app.get("/api/skills", (_req, res) => {
    const { listSkillDefinitions } = require("../game/skills/definitions");
    const { SKILL_CONFIG } = require("../game/skillConfig");
    res.json({
      skills: listSkillDefinitions(),
      config: {
        minEquipped: SKILL_CONFIG.MIN_EQUIPPED_SKILLS,
        maxEquipped: SKILL_CONFIG.MAX_EQUIPPED_SKILLS,
        maxLoad: SKILL_CONFIG.MAX_SKILL_LOAD,
      },
    });
  });
  app.use(express.static(path.join(__dirname, "..", "public")));

  const roomManager = new RoomManager({
    logger,
    eventBus,
    reconnectTtlMs: options.reconnectTtlMs,
    isCodeTaken: (code) => tables.has(code),
  });
  const tables = new TableManager({ logger, isCodeTaken: (code) => roomManager.rooms.has(code) });
  const ai = options.ai || new AiService({ logger });
  const gameEngine = new GameEngine({ io, roomManager, logger, eventBus, ai });
  const duelGallery = new DuelGallery({ io, roomManager, gameEngine, logger, ai, ttl: options.galleryTtl });
  gameEngine.gallery = duelGallery;
  roomManager.onDestroy = (room) => duelGallery.roomClosed(room, "ended");
  const tableEngine = new TableEngine({ io, tables, logger, ai, timing: options.tableTiming });
  const matchmaking = createMatchmakingService({
    io,
    roomManager,
    gameEngine,
    logger,
    autoStart: options.matchmakingAutoStart !== false,
  });
  httpServer.once("close", () => matchmaking.queue.stop());

  registerSocketHandlers({ io, roomManager, gameEngine, logger, matchmaking, tables, tableEngine, duelGallery, ai });

  eventBus.on("game:action", (payload) => logger.info("EVENT", "动作事件", payload));
  eventBus.on("game:showdown", (payload) => logger.info("EVENT", "摊牌事件", payload));

  return { app, httpServer, io, roomManager, gameEngine, matchmaking, tables, tableEngine, duelGallery, ai };
}

function startServer(port = process.env.PORT || 3002, options = {}) {
  const { httpServer } = createAppServer(options);
  return new Promise((resolve) => {
    httpServer.listen(port, () => {
      logger.info("BOOT", "超限德州 启动成功", { port });
      resolve({ httpServer, port });
    });
  });
}

module.exports = { createAppServer, startServer };

if (require.main === module) {
  startServer();
}
