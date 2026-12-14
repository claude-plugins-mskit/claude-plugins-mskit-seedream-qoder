/**
 * SeedreamConfig：定义配置字段、默认值、校验与规范化。
 * 配置源优先级：显式 overrides > 进程环境变量 > ~/.mskit/.env > 默认值。
 */
import {
  DEFAULT_MAX_FILE_SIZE,
  DEFAULT_LOG_ROTATION_SIZE_MB,
  DEFAULT_LOG_RETENTION_DAYS,
  AUTO_SAVE_DOWNLOAD_TIMEOUT_MAX_SECONDS,
  LEGAL_LOG_LEVELS,
} from "../utils/core/constants.js";
import { SeedreamConfigError, SeedreamValidationError } from "../utils/core/errors.js";
import {
  getModelCapabilities,
  normalizeModelSelector,
  DEPRECATED_MODEL_TOKENS,
  MODEL_ALIASES,
} from "../utils/model/capabilities.js";
import { readSavedEnv } from "./env.js";
import { validateSizeForModel } from "../utils/core/validators.js";

export interface ConfigOverrides {
  [key: string]: unknown;
}

export interface SeedreamConfigData {
  api_key: string;
  base_url: string;
  allow_http_base_url: boolean;
  model_id: string;
  default_size: string;
  default_watermark: boolean;
  timeout: number;
  api_timeout: number;
  max_retries: number;
  generate_concurrency: number;
  log_level: string;
  log_rotation_size: number;
  log_retention_days: number;
  auto_save_enabled: boolean;
  data_root: string | null;
  auto_save_download_timeout: number;
  auto_save_max_retries: number;
  auto_save_max_file_size: number;
  auto_save_max_concurrent: number;
  auto_save_date_folder: boolean;
  auto_save_cleanup_days: number;
  auto_save_max_total_bytes: number | null;
  auto_save_fsync: boolean;
  stream_buffer_max_size: number;
  sse_event_max_size: number | null;
  response_body_limit: number | null;
  image_prepare_concurrency: number;
  prepare_cache_max: number;
  prepare_cache_max_bytes: number;
  preview_enabled: boolean;
  workspace_root: string | null;
  http_auth_token: string | null;
  http_max_body_size: number;
  http_allowed_hosts: string[] | null;
  http_allowed_origins: string[] | null;
  request_state_secret_keys: string[] | null;
}

// 字段名 → 环境变量名映射，用于从 env 源读取。
const FIELD_ENV: Record<string, string> = {
  api_key: "ARK_API_KEY",
  base_url: "ARK_BASE_URL",
  allow_http_base_url: "SEEDREAM_ALLOW_HTTP_BASE_URL",
  model_id: "SEEDREAM_MODEL_ID",
  default_size: "SEEDREAM_DEFAULT_SIZE",
  default_watermark: "SEEDREAM_DEFAULT_WATERMARK",
  timeout: "SEEDREAM_TIMEOUT",
  api_timeout: "SEEDREAM_API_TIMEOUT",
  max_retries: "SEEDREAM_MAX_RETRIES",
  generate_concurrency: "SEEDREAM_GENERATE_CONCURRENCY",
  log_level: "SEEDREAM_LOG_LEVEL",
  log_rotation_size: "SEEDREAM_LOG_ROTATION_SIZE",
  log_retention_days: "SEEDREAM_LOG_RETENTION_DAYS",
  auto_save_enabled: "SEEDREAM_AUTO_SAVE_ENABLED",
  data_root: "SEEDREAM_DATA_ROOT",
  auto_save_download_timeout: "SEEDREAM_AUTO_SAVE_DOWNLOAD_TIMEOUT",
  auto_save_max_retries: "SEEDREAM_AUTO_SAVE_MAX_RETRIES",
  auto_save_max_file_size: "SEEDREAM_AUTO_SAVE_MAX_FILE_SIZE",
  auto_save_max_concurrent: "SEEDREAM_AUTO_SAVE_MAX_CONCURRENT",
  auto_save_date_folder: "SEEDREAM_AUTO_SAVE_DATE_FOLDER",
  auto_save_cleanup_days: "SEEDREAM_AUTO_SAVE_CLEANUP_DAYS",
  auto_save_max_total_bytes: "SEEDREAM_AUTO_SAVE_MAX_TOTAL_BYTES",
  auto_save_fsync: "SEEDREAM_AUTO_SAVE_FSYNC",
  stream_buffer_max_size: "SEEDREAM_STREAM_BUFFER_MAX_SIZE",
  sse_event_max_size: "SEEDREAM_SSE_EVENT_MAX_SIZE",
  response_body_limit: "SEEDREAM_RESPONSE_BODY_LIMIT",
  image_prepare_concurrency: "SEEDREAM_IMAGE_PREPARE_CONCURRENCY",
  prepare_cache_max: "SEEDREAM_PREPARE_CACHE_MAX",
  prepare_cache_max_bytes: "SEEDREAM_PREPARE_CACHE_MAX_BYTES",
  preview_enabled: "SEEDREAM_PREVIEW_ENABLED",
  workspace_root: "SEEDREAM_WORKSPACE_ROOT",
  http_auth_token: "SEEDREAM_HTTP_AUTH_TOKEN",
  http_max_body_size: "SEEDREAM_HTTP_MAX_BODY_SIZE",
  http_allowed_hosts: "SEEDREAM_HTTP_ALLOWED_HOSTS",
  http_allowed_origins: "SEEDREAM_HTTP_ALLOWED_ORIGINS",
  request_state_secret_keys: "SEEDREAM_REQUEST_STATE_KEYS",
};

// 默认值。
const DEFAULTS: SeedreamConfigData = {
  api_key: "",
  base_url: "",
  allow_http_base_url: false,
  model_id: "",
  default_size: "2K",
  default_watermark: false,
  timeout: 60,
  api_timeout: 600,
  max_retries: 3,
  generate_concurrency: 3,
  log_level: "INFO",
  log_rotation_size: DEFAULT_LOG_ROTATION_SIZE_MB,
  log_retention_days: DEFAULT_LOG_RETENTION_DAYS,
  auto_save_enabled: true,
  data_root: null,
  auto_save_download_timeout: 30,
  auto_save_max_retries: 3,
  auto_save_max_file_size: DEFAULT_MAX_FILE_SIZE,
  auto_save_max_concurrent: 5,
  auto_save_date_folder: true,
  auto_save_cleanup_days: 30,
  auto_save_max_total_bytes: 40 * 1024 * 1024 * 1024, // 10 GiB 语义见 config 注释
  auto_save_fsync: false,
  stream_buffer_max_size: 10 * 1024 * 1024,
  sse_event_max_size: null,
  response_body_limit: null,
  image_prepare_concurrency: 5,
  prepare_cache_max: 32,
  prepare_cache_max_bytes: 256 * 1024 * 1024,
  preview_enabled: false,
  workspace_root: null,
  http_auth_token: null,
  http_max_body_size: 64 * 1024 * 1024,
  http_allowed_hosts: null,
  http_allowed_origins: null,
  request_state_secret_keys: null,
};

function parseBool(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  const s = String(value ?? "").trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(s);
}

function parseNum(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function parseList(value: unknown): string[] | null {
  if (value == null || value === "") return null;
  if (Array.isArray(value)) return value.map(String);
  return String(value).split(",").map((s) => s.trim()).filter(Boolean);
}

/** 从 env 表取值（键不区分大小写地尝试 overrideKey 对应的 ENV 名）。 */
function pickFromEnv(env: Record<string, string>, field: string): unknown {
  const envName = FIELD_ENV[field];
  if (!envName) return undefined;
  if (envName in env) return env[envName];
  return undefined;
}

export class SeedreamConfig implements SeedreamConfigData {
  api_key!: string;
  base_url!: string;
  allow_http_base_url!: boolean;
  model_id!: string;
  default_size!: string;
  default_watermark!: boolean;
  timeout!: number;
  api_timeout!: number;
  max_retries!: number;
  generate_concurrency!: number;
  log_level!: string;
  log_rotation_size!: number;
  log_retention_days!: number;
  auto_save_enabled!: boolean;
  data_root!: string | null;
  auto_save_download_timeout!: number;
  auto_save_max_retries!: number;
  auto_save_max_file_size!: number;
  auto_save_max_concurrent!: number;
  auto_save_date_folder!: boolean;
  auto_save_cleanup_days!: number;
  auto_save_max_total_bytes!: number | null;
  auto_save_fsync!: boolean;
  stream_buffer_max_size!: number;
  sse_event_max_size!: number | null;
  response_body_limit!: number | null;
  image_prepare_concurrency!: number;
  prepare_cache_max!: number;
  prepare_cache_max_bytes!: number;
  preview_enabled!: boolean;
  workspace_root!: string | null;
  http_auth_token!: string | null;
  http_max_body_size!: number;
  http_allowed_hosts!: string[] | null;
  http_allowed_origins!: string[] | null;
  request_state_secret_keys!: string[] | null;
  readonly buildWarnings: Array<[string, string]> = [];

  constructor(data: SeedreamConfigData) {
    Object.assign(this, data);
    this.validate();
  }

  validate(): void {
    this._validateApiCredentials();
    this._validateApiEndpoint();
    this._validateModelSelection();
    this._validateDefaultSize();
    this._validateClientTimeouts();
    this._validateLogSettings();
    this._validateAutoSaveBounds();
    this._validateStreamingBounds();
    this._validateDirFields();
  }

  private _validateApiCredentials(): void {
    this.api_key = (this.api_key || "").trim();
    if (!this.api_key) return;
    if (!/^[\x20-\x7E]+$/.test(this.api_key)) {
      throw new SeedreamConfigError("API密钥须为可打印ASCII字符（ARK_API_KEY）");
    }
    if (this.api_key === "your_api_key_here") {
      throw new SeedreamConfigError("请设置有效的API密钥，不能使用默认占位符（ARK_API_KEY）");
    }
  }

  private _validateApiEndpoint(): void {
    if (!(this.base_url || "").trim()) return;
    let parsed: URL;
    try {
      parsed = new URL(this.base_url);
    } catch {
      throw new SeedreamConfigError("base_url必须是有效的HTTP/HTTPS URL（ARK_BASE_URL）");
    }
    const scheme = parsed.protocol.replace(":", "").toLowerCase();
    if (!scheme || !["http", "https"].includes(scheme)) {
      throw new SeedreamConfigError("base_url必须是有效的HTTP/HTTPS URL（ARK_BASE_URL）");
    }
    if (!parsed.hostname) {
      throw new SeedreamConfigError("base_url缺少主机名（ARK_BASE_URL）");
    }
    if (parsed.username || parsed.password) {
      throw new SeedreamConfigError("base_url不能包含用户名密码等 userinfo（ARK_BASE_URL）");
    }
    if (parsed.search || parsed.hash) {
      throw new SeedreamConfigError("base_url不能包含查询参数或片段（ARK_BASE_URL）");
    }
    if (scheme === "http") {
      if (!this.allow_http_base_url) {
        throw new SeedreamConfigError(
          "base_url 使用 http:// 会使 API 密钥在网络上明文传输，默认拒绝；仅自建可信内网端点可设 SEEDREAM_ALLOW_HTTP_BASE_URL=true 豁免",
        );
      }
      this.buildWarnings.push([
        "ERROR",
        "ARK_BASE_URL 使用 http:// 且已豁免，API 密钥将在网络上明文传输，仅限自建可信内网端点使用",
      ]);
    }
  }

  private _validateModelSelection(): void {
    if (!this.model_id || this.model_id.trim() === "") return;
    this.model_id = normalizeModelSelector(this.model_id);
    if (DEPRECATED_MODEL_TOKENS.some((token) => this.model_id.includes(token))) {
      const aliases = Object.keys(MODEL_ALIASES).join("/");
      const deprecated = [...DEPRECATED_MODEL_TOKENS].sort().join("/");
      throw new SeedreamConfigError(
        `已不支持的模型: ${this.model_id}（${deprecated} 已下线），请使用 ${aliases} 或对应 Endpoint ID（SEEDREAM_MODEL_ID）`,
      );
    }
  }

  private _validateDefaultSize(): void {
    if (typeof this.default_size !== "string" || !this.default_size.trim()) {
      throw new SeedreamConfigError("default_size必须为非空字符串（SEEDREAM_DEFAULT_SIZE）");
    }
    const normalized = this.default_size.trim();
    try {
      this.default_size = validateSizeForModel(normalized, this.model_id);
    } catch (exc) {
      if (exc instanceof SeedreamValidationError) {
        throw new SeedreamConfigError(`default_size无效: ${exc.message}（SEEDREAM_DEFAULT_SIZE）`);
      }
      throw exc;
    }
  }

  private _validateClientTimeouts(): void {
    for (const field of ["timeout", "api_timeout"] as const) {
      const value = this[field];
      if (!Number.isFinite(value) || value <= 0) {
        throw new SeedreamConfigError(`${field}必须大于0（${FIELD_ENV[field]}）`);
      }
    }
    if (this.generate_concurrency < 1) {
      throw new SeedreamConfigError("generate_concurrency必须不小于1");
    }
    if (this.max_retries < 0) {
      throw new SeedreamConfigError("max_retries不能为负数");
    }
  }

  private _validateLogSettings(): void {
    if (!LEGAL_LOG_LEVELS.includes(this.log_level.toUpperCase())) {
      throw new SeedreamConfigError(`log_level必须是以下值之一: ${LEGAL_LOG_LEVELS.join(", ")}`);
    }
    this.log_level = this.log_level.toUpperCase();
    if (this.log_rotation_size <= 0) throw new SeedreamConfigError("log_rotation_size必须大于0");
    if (this.log_retention_days <= 0) throw new SeedreamConfigError("log_retention_days必须大于0");
  }

  private _validateAutoSaveBounds(): void {
    if (this.auto_save_download_timeout <= 0) throw new SeedreamConfigError("auto_save_download_timeout必须大于0");
    if (this.auto_save_download_timeout > AUTO_SAVE_DOWNLOAD_TIMEOUT_MAX_SECONDS) {
      throw new SeedreamConfigError(`auto_save_download_timeout不能大于${AUTO_SAVE_DOWNLOAD_TIMEOUT_MAX_SECONDS}`);
    }
    if (this.auto_save_max_retries < 0) throw new SeedreamConfigError("auto_save_max_retries不能小于0");
    if (this.auto_save_max_file_size <= 0) throw new SeedreamConfigError("auto_save_max_file_size必须大于0");
    if (this.auto_save_max_concurrent <= 0) throw new SeedreamConfigError("auto_save_max_concurrent必须大于0");
    if (this.auto_save_cleanup_days < 0) throw new SeedreamConfigError("auto_save_cleanup_days不能小于0");
    if (this.auto_save_max_total_bytes === 0) this.auto_save_max_total_bytes = null;
    if (this.auto_save_max_total_bytes != null && this.auto_save_max_total_bytes <= 0) {
      throw new SeedreamConfigError("auto_save_max_total_bytes必须大于0");
    }
  }

  private _validateStreamingBounds(): void {
    if (this.stream_buffer_max_size <= 0) throw new SeedreamConfigError("stream_buffer_max_size必须大于0");
    if (this.sse_event_max_size != null && this.sse_event_max_size <= 0) {
      throw new SeedreamConfigError("sse_event_max_size必须大于0");
    }
    if (this.response_body_limit != null && this.response_body_limit <= 0) {
      throw new SeedreamConfigError("response_body_limit必须大于0");
    }
    if (this.image_prepare_concurrency <= 0) throw new SeedreamConfigError("image_prepare_concurrency必须大于0");
    if (this.prepare_cache_max < 0) throw new SeedreamConfigError("prepare_cache_max不能小于0");
    if (this.prepare_cache_max_bytes < 0) throw new SeedreamConfigError("prepare_cache_max_bytes不能小于0");
  }

  private _validateDirFields(): void {
    if (this.http_max_body_size <= 0) throw new SeedreamConfigError("http_max_body_size必须大于0");
    if (this.http_auth_token != null) {
      const token = this.http_auth_token.trim();
      if (token.length < 16 || !/^[\x20-\x7E]+$/.test(token)) {
        throw new SeedreamConfigError("http_auth_token须为不少于16字符的可打印ASCII");
      }
    }
  }
}

/** 从 overrides + 环境变量 + .env 构建配置。 */
export function buildConfigFromSources(overrides: ConfigOverrides = {}): SeedreamConfig {
  const fileEnv = readSavedEnv();
  const pick = (field: string): unknown => {
    if (field in overrides && overrides[field] !== undefined && overrides[field] !== null) {
      return overrides[field];
    }
    const envVal = pickFromEnv(process.env as Record<string, string>, field);
    if (envVal !== undefined && envVal !== "") return envVal;
    const fileVal = pickFromEnv(fileEnv, field);
    if (fileVal !== undefined && fileVal !== "") return fileVal;
    return undefined;
  };

  const boolFields = new Set([
    "allow_http_base_url", "default_watermark", "auto_save_enabled", "auto_save_date_folder",
    "auto_save_fsync", "preview_enabled",
  ]);
  const numFields = new Set([
    "timeout", "api_timeout", "max_retries", "generate_concurrency", "log_rotation_size",
    "log_retention_days", "auto_save_download_timeout", "auto_save_max_retries",
    "auto_save_max_file_size", "auto_save_max_concurrent", "auto_save_cleanup_days",
    "auto_save_max_total_bytes", "stream_buffer_max_size", "sse_event_max_size",
    "response_body_limit", "image_prepare_concurrency", "prepare_cache_max",
    "prepare_cache_max_bytes", "http_max_body_size",
  ]);
  const nullableNumFields = new Set(["sse_event_max_size", "response_body_limit", "auto_save_max_total_bytes"]);
  const listFields = new Set(["http_allowed_hosts", "http_allowed_origins", "request_state_secret_keys"]);

  const data: Record<string, unknown> = {};
  for (const field of Object.keys(DEFAULTS)) {
    const raw = pick(field);
    if (raw === undefined) {
      data[field] = (DEFAULTS as unknown as Record<string, unknown>)[field];
      continue;
    }
    if (boolFields.has(field)) data[field] = parseBool(raw);
    else if (numFields.has(field)) {
      const n = parseNum(raw);
      if (Number.isNaN(n)) throw new SeedreamConfigError(`${field} 必须为数字`);
      data[field] = n;
    } else if (nullableNumFields.has(field) && (raw === "" || raw === "null")) {
      data[field] = null;
    } else if (listFields.has(field)) data[field] = parseList(raw);
    else data[field] = typeof raw === "string" ? raw : String(raw);
  }
  // nullable 字符串字段在空值时回落到默认（默认即 null）
  for (const field of ["data_root", "workspace_root", "http_auth_token"] as const) {
    if (data[field] === "") data[field] = null;
  }
  // model 别名键：apply_credentials 传 model，映射到 model_id。
  if (overrides.model !== undefined && overrides.model_id === undefined) {
    data.model_id = String(overrides.model);
  }
  return new SeedreamConfig(data as unknown as SeedreamConfigData);
}

// ---- 全局活动配置 ----
let _globalConfig: SeedreamConfig | null = null;

export function getActiveConfig(): SeedreamConfig {
  if (_globalConfig === null) _globalConfig = buildConfigFromSources();
  return _globalConfig;
}

export function setActiveConfig(config: SeedreamConfig | null): void {
  _globalConfig = config;
}

export function resetActiveConfig(): void {
  _globalConfig = null;
}
