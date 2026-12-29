import { describe, expect, it } from "vitest";
import {
  formatRoomCode,
  generateRoomCode,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_CODE_REGEX,
  sanitizePlayerName,
} from "../roomCode.js";

describe("roomCode utilities", () => {
  it("generates unambiguous 6-character codes excluding 0, O, 1, I", () => {
    expect(ROOM_CODE_ALPHABET).toHaveLength(32);
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[0O1I]/);

    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      expect(code).toMatch(ROOM_CODE_REGEX);
      expect(code).not.toMatch(/[0O1I]/);
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(190);
  });

  it("formats 6-character codes as XXX-XXX", () => {
    expect(formatRoomCode("K7M4NP")).toBe("K7M-4NP");
    expect(formatRoomCode("k7m-4np")).toBe("K7M-4NP");
  });

  it("normalizes plain, hyphenated, spaced, web URL, and deep-link inputs", () => {
    expect(normalizeRoomCode("K7M4NP")).toBe("K7M4NP");
    expect(normalizeRoomCode("  k7m-4np  ")).toBe("K7M4NP");
    expect(normalizeRoomCode("k7m 4np")).toBe("K7M4NP");
    expect(normalizeRoomCode("https://apex-chess-online.workers.dev/r/k7m-4np")).toBe("K7M4NP");
    expect(
      normalizeRoomCode("https://apex-chess-online.workers.dev/r/k7m-4np/?utm=share#top"),
    ).toBe("K7M4NP");
    expect(normalizeRoomCode("http://127.0.0.1:8787/r/K7M4NP")).toBe("K7M4NP");
    expect(normalizeRoomCode("/r/k7m-4np")).toBe("K7M4NP");
    expect(normalizeRoomCode("r/k7m4np")).toBe("K7M4NP");
    expect(normalizeRoomCode("apexchess://room/k7m4np")).toBe("K7M4NP");
    expect(normalizeRoomCode("apexchess://room/k7m-4np?from=sms")).toBe("K7M4NP");
    // Ensure a valid room code starting with R is not mistaken for a /r/ prefix.
    expect(normalizeRoomCode("R2D2K7")).toBe("R2D2K7");
  });

  it("rejects invalid lengths, ambiguous characters, and unrelated URLs", () => {
    expect(normalizeRoomCode("")).toBeNull();
    expect(normalizeRoomCode("   ")).toBeNull();
    expect(normalizeRoomCode("K7M4N")).toBeNull();
    expect(normalizeRoomCode("K7M4NPX")).toBeNull();
    expect(normalizeRoomCode("O7M4NP")).toBeNull();
    expect(normalizeRoomCode("07M4NP")).toBeNull();
    expect(normalizeRoomCode("I7M4NP")).toBeNull();
    expect(normalizeRoomCode("17M4NP")).toBeNull();
    expect(normalizeRoomCode("https://example.com/other/K7M4NP")).toBeNull();
  });

  it("sanitizes player display names with trimming, control stripping, max 24 chars, and fallback", () => {
    expect(sanitizePlayerName("  Ishara  ", "Player")).toBe("Ishara");
    expect(sanitizePlayerName("   ", "Guest")).toBe("Guest");
    expect(sanitizePlayerName(undefined, "Player")).toBe("Player");
    expect(sanitizePlayerName(null, "Guest")).toBe("Guest");
    expect(sanitizePlayerName("Alex\n\tSmith", "Guest")).toBe("Alex Smith");
    expect(sanitizePlayerName("ABCDEFGHIJKLMNOPQRSTUVWXYZ999", "Player")).toBe(
      "ABCDEFGHIJKLMNOPQRSTUVWX",
    );
  });
});
