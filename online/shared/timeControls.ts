export type TimeControlId =
  | "UNLIMITED"
  | "BULLET_1_0"
  | "BULLET_2_1"
  | "BLITZ_3_2"
  | "BLITZ_5_0"
  | "RAPID_10_0"
  | "RAPID_15_10";

export interface TimeControlSpec {
  id: TimeControlId;
  label: string;
  initialMs: number;
  incrementMs: number;
}

export const TIME_CONTROLS: Readonly<Record<TimeControlId, TimeControlSpec>> = {
  UNLIMITED: { id: "UNLIMITED", label: "Unlimited", initialMs: 0, incrementMs: 0 },
  BULLET_1_0: { id: "BULLET_1_0", label: "1 min", initialMs: 60_000, incrementMs: 0 },
  BULLET_2_1: { id: "BULLET_2_1", label: "2 | 1", initialMs: 120_000, incrementMs: 1_000 },
  BLITZ_3_2: { id: "BLITZ_3_2", label: "3 | 2", initialMs: 180_000, incrementMs: 2_000 },
  BLITZ_5_0: { id: "BLITZ_5_0", label: "5 min", initialMs: 300_000, incrementMs: 0 },
  RAPID_10_0: { id: "RAPID_10_0", label: "10 min", initialMs: 600_000, incrementMs: 0 },
  RAPID_15_10: { id: "RAPID_15_10", label: "15 | 10", initialMs: 900_000, incrementMs: 10_000 },
};

export function isTimeControlId(value: unknown): value is TimeControlId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(TIME_CONTROLS, value);
}

export function getTimeControl(id: TimeControlId): TimeControlSpec {
  return TIME_CONTROLS[id];
}
