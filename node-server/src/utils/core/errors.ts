/** 错误类型层次，定义错误类型的对外语义。 */

export class SeedreamMCPError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class SeedreamConfigError extends SeedreamMCPError {}

export class SeedreamAPIError extends SeedreamMCPError {
  readonly statusCode?: number;
  readonly code?: string;
  constructor(message: string, opts?: { statusCode?: number; code?: string }) {
    super(message);
    this.statusCode = opts?.statusCode;
    this.code = opts?.code;
  }
}

export class SeedreamValidationError extends SeedreamMCPError {
  readonly message_: string;
  constructor(message: string) {
    super(message);
    this.message_ = message;
  }
}

export class SeedreamTimeoutError extends SeedreamMCPError {}
export class SeedreamNetworkError extends SeedreamMCPError {}

/** 通用配置错误文案：把校验消息转为面向用户的错误文本。 */
export function formatErrorForUser(error: unknown): string {
  if (error instanceof SeedreamMCPError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** 解析 Retry-After 头（秒），解析 Retry-After 头。 */
export function parseRetryAfter(headers: Headers | Record<string, string>): number | undefined {
  const get = (name: string): string | null =>
    headers instanceof Headers ? headers.get(name) : headers[name] ?? headers[name.toLowerCase()] ?? null;
  const raw = get("retry-after") ?? get("Retry-After");
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const value = Number(trimmed);
    return Number.isFinite(value) ? value : undefined;
  }
  const date = Date.parse(trimmed);
  if (!Number.isNaN(date)) {
    const delta = (date - Date.now()) / 1000;
    return delta > 0 ? delta : 0;
  }
  return undefined;
}
