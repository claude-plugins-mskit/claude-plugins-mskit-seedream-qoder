/** 轻量 stderr 日志器，日志绝不污染 stdio 协议的 stdout。 */
type Level = "DEBUG" | "INFO" | "WARNING" | "ERROR" | "CRITICAL";
const LEVEL_NUM: Record<Level, number> = { DEBUG: 10, INFO: 20, WARNING: 30, ERROR: 40, CRITICAL: 50 };

let currentLevel: Level = "INFO";

export function setLogLevel(level: string): void {
  const upper = level.toUpperCase() as Level;
  if (upper in LEVEL_NUM) currentLevel = upper;
}

function emit(level: Level, message: string, ...args: unknown[]): void {
  if (LEVEL_NUM[level] < LEVEL_NUM[currentLevel]) return;
  const suffix = args.length ? " " + args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ") : "";
  process.stderr.write(`[${new Date().toISOString()}] ${level} ${message}${suffix}\n`);
}

export const log = {
  debug: (msg: string, ...args: unknown[]) => emit("DEBUG", msg, ...args),
  info: (msg: string, ...args: unknown[]) => emit("INFO", msg, ...args),
  warning: (msg: string, ...args: unknown[]) => emit("WARNING", msg, ...args),
  error: (msg: string, ...args: unknown[]) => emit("ERROR", msg, ...args),
};
