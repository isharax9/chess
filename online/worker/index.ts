import {
  PROTOCOL_VERSION,
  isColorPreference,
  type CreateRoomRequest,
  type CreateRoomResponse,
  type HealthResponse,
  type JoinRoomResponse,
  type RoomSnapshot,
} from "../shared/protocol.js";
import { isTimeControlId } from "../shared/timeControls.js";
import { GameRoom, type WorkerEnv } from "./gameRoom.js";
import { generateRoomCode, normalizeRoomCode, sanitizePlayerName } from "./roomCode.js";

export { GameRoom, type WorkerEnv };

const MAX_ROOM_CODE_ATTEMPTS = 5;
const ANDROID_PACKAGE_NAME = "com.macna.apexchess";

const CORS_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function withCors(response: Response): Response {
  // Never mutate a 101 WebSocket upgrade response.
  if (response.status === 101) {
    return response;
  }
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonWithCors(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
    },
  });
}

function buildUrls(requestUrl: URL, roomCode: string): { shareUrl: string; wsUrl: string } {
  const wsProtocol = requestUrl.protocol === "https:" ? "wss:" : "ws:";
  return {
    shareUrl: `${requestUrl.origin}/r/${roomCode}`,
    wsUrl: `${wsProtocol}//${requestUrl.host}/api/rooms/${roomCode}/ws`,
  };
}

function handleAssetLinks(env: WorkerEnv): Response {
  const raw = env.ANDROID_SHA256_CERT_FINGERPRINTS ?? "";
  const fingerprints = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (fingerprints.length === 0) {
    return jsonWithCors([], 200);
  }

  return jsonWithCors(
    [
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: ANDROID_PACKAGE_NAME,
          sha256_cert_fingerprints: fingerprints,
        },
      },
    ],
    200,
  );
}

async function handleCreateRoom(request: Request, url: URL, env: WorkerEnv): Promise<Response> {
  let body: Partial<CreateRoomRequest>;
  try {
    body = (await request.json()) as Partial<CreateRoomRequest>;
  } catch {
    return jsonWithCors(
      { error: "INVALID_REQUEST", message: "Request body must be valid JSON." },
      400,
    );
  }

  if (!isTimeControlId(body.timeControlId)) {
    return jsonWithCors(
      { error: "INVALID_TIME_CONTROL", message: "Invalid or missing timeControlId." },
      400,
    );
  }

  const hostColorPreference = body.hostColorPreference ?? "RANDOM";
  if (!isColorPreference(hostColorPreference)) {
    return jsonWithCors(
      {
        error: "INVALID_COLOR_PREFERENCE",
        message: "hostColorPreference must be WHITE, BLACK, or RANDOM.",
      },
      400,
    );
  }

  const hostName = sanitizePlayerName(body.hostName, "Player");

  for (let attempt = 0; attempt < MAX_ROOM_CODE_ATTEMPTS; attempt++) {
    const roomCode = generateRoomCode();
    const id = env.GAME_ROOMS.idFromName(roomCode);
    const stub = env.GAME_ROOMS.get(id);

    const initResp = await stub.fetch("https://room.internal/internal/init", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        roomCode,
        hostName,
        timeControlId: body.timeControlId,
        hostColorPreference,
      }),
    });

    if (initResp.status === 409) {
      // Astronomical room code collision: retry with a new random code.
      continue;
    }

    if (!initResp.ok) {
      return withCors(initResp);
    }

    const initData = (await initResp.json()) as {
      roomCode: string;
      playerToken: string;
      assignedColor: "WHITE" | "BLACK";
      snapshot: RoomSnapshot;
    };

    const { shareUrl, wsUrl } = buildUrls(url, initData.roomCode);
    const payload: CreateRoomResponse = {
      roomCode: initData.roomCode,
      playerToken: initData.playerToken,
      assignedColor: initData.assignedColor,
      shareUrl,
      wsUrl,
      snapshot: initData.snapshot,
    };

    return jsonWithCors(payload, 201);
  }

  return jsonWithCors(
    { error: "ROOM_ALLOCATION_FAILED", message: "Could not allocate a unique room code." },
    503,
  );
}

async function handleRoomRoute(
  request: Request,
  url: URL,
  env: WorkerEnv,
  rawCode: string,
  action: string | undefined,
): Promise<Response> {
  const roomCode = normalizeRoomCode(rawCode);
  if (!roomCode) {
    return jsonWithCors(
      { error: "ROOM_NOT_FOUND", message: "Room not found or expired." },
      404,
    );
  }

  const id = env.GAME_ROOMS.idFromName(roomCode);
  const stub = env.GAME_ROOMS.get(id);

  // GET /api/rooms/:code
  if (!action) {
    if (request.method !== "GET") {
      return jsonWithCors({ error: "METHOD_NOT_ALLOWED", message: "Use GET." }, 405);
    }
    const resp = await stub.fetch("https://room.internal/internal/preview", { method: "GET" });
    return withCors(resp);
  }

  // POST /api/rooms/:code/join
  if (action === "join") {
    if (request.method !== "POST") {
      return jsonWithCors({ error: "METHOD_NOT_ALLOWED", message: "Use POST." }, 405);
    }
    const rawBody = await request.text();
    const joinResp = await stub.fetch("https://room.internal/internal/join", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawBody,
    });
    if (!joinResp.ok) {
      return withCors(joinResp);
    }
    const joinData = (await joinResp.json()) as {
      roomCode: string;
      playerToken: string;
      assignedColor: "WHITE" | "BLACK";
      snapshot: RoomSnapshot;
    };
    const { wsUrl } = buildUrls(url, joinData.roomCode);
    const payload: JoinRoomResponse = {
      roomCode: joinData.roomCode,
      playerToken: joinData.playerToken,
      assignedColor: joinData.assignedColor,
      wsUrl,
      snapshot: joinData.snapshot,
    };
    return jsonWithCors(payload, 200);
  }

  // GET /api/rooms/:code/ws?token=...
  if (action === "ws") {
    if (request.method !== "GET") {
      return jsonWithCors({ error: "METHOD_NOT_ALLOWED", message: "Use GET." }, 405);
    }
    const wsResp = await stub.fetch(request);
    return withCors(wsResp);
  }

  return jsonWithCors({ error: "NOT_FOUND", message: "Unknown room action." }, 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // Handle CORS preflight for API & well-known routes.
    if (
      request.method === "OPTIONS" &&
      (pathname.startsWith("/api/") || pathname.startsWith("/.well-known/"))
    ) {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // GET /.well-known/assetlinks.json
    if (pathname === "/.well-known/assetlinks.json") {
      if (request.method !== "GET") {
        return jsonWithCors({ error: "METHOD_NOT_ALLOWED", message: "Use GET." }, 405);
      }
      return handleAssetLinks(env);
    }

    // GET /api/health
    if (pathname === "/api/health") {
      if (request.method !== "GET") {
        return jsonWithCors({ error: "METHOD_NOT_ALLOWED", message: "Use GET." }, 405);
      }
      const health: HealthResponse = { ok: true, version: PROTOCOL_VERSION };
      return jsonWithCors(health, 200);
    }

    // POST /api/rooms
    if (pathname === "/api/rooms") {
      if (request.method !== "POST") {
        return jsonWithCors({ error: "METHOD_NOT_ALLOWED", message: "Use POST." }, 405);
      }
      return handleCreateRoom(request, url, env);
    }

    // /api/rooms/:code[/join|/ws]
    const roomMatch = pathname.match(/^\/api\/rooms\/([^/]+)(?:\/([^/]+))?\/?$/);
    if (roomMatch) {
      let rawCode = roomMatch[1];
      try {
        rawCode = decodeURIComponent(rawCode);
      } catch {
        return jsonWithCors(
          { error: "ROOM_NOT_FOUND", message: "Room not found or expired." },
          404,
        );
      }
      const action = roomMatch[2];
      return handleRoomRoute(request, url, env, rawCode, action);
    }

    // Unknown /api/* route
    if (pathname.startsWith("/api/")) {
      return jsonWithCors({ error: "NOT_FOUND", message: "API route not found." }, 404);
    }

    // Static assets / SPA fallback when ASSETS binding is available.
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return jsonWithCors({ error: "NOT_FOUND", message: "Route not found." }, 404);
  },
} satisfies ExportedHandler<WorkerEnv>;
