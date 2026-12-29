export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_REGEX = /^[A-HJ-NP-Z2-9]{6}$/;

export function generateRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    // Alphabet length is exactly 32, so masking with 31 is unbiased.
    code += ROOM_CODE_ALPHABET[bytes[i] & 31];
  }
  return code;
}

export function formatRoomCode(code: string): string {
  const normalized = normalizeRoomCode(code) ?? code.trim().toUpperCase();
  if (normalized.length === ROOM_CODE_LENGTH) {
    return `${normalized.slice(0, 3)}-${normalized.slice(3)}`;
  }
  return normalized;
}

export function normalizeRoomCode(input: string): string | null {
  if (typeof input !== "string") return null;

  let candidate = input.trim();
  if (!candidate) return null;

  if (candidate.includes("%")) {
    try {
      candidate = decodeURIComponent(candidate).trim();
    } catch {
      // Keep original candidate if URI decoding fails.
    }
  }

  const deepLinkMatch = candidate.match(/apexchess:\/\/room\/([^/?#\s]+)/i);
  if (deepLinkMatch) {
    candidate = deepLinkMatch[1];
  } else {
    const webPathMatch = candidate.match(/(?:^|\/)r\/([^/?#\s]+)/i);
    if (webPathMatch) {
      candidate = webPathMatch[1];
    }
  }

  candidate = candidate.replace(/[\s-]+/g, "").toUpperCase();
  return ROOM_CODE_REGEX.test(candidate) ? candidate : null;
}

export function sanitizePlayerName(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]+/g, " ").trim();
  if (!cleaned) return fallback;
  const truncated = Array.from(cleaned).slice(0, 24).join("").trim();
  return truncated || fallback;
}
