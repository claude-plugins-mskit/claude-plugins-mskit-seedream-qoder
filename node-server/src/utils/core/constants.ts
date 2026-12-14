/** 跨模块共享常量，定义各处防御界限与枚举白名单。 */

// 参考图上限 / 像素区间
export const SEEDREAM_50PRO_FLASH_MAX_REFERENCE_IMAGES = 10;
export const SEEDREAM_DEFAULT_MAX_REFERENCE_IMAGES = 14;
export const SEEDREAM_50PRO_FLASH_MIN_SIZE_PIXELS = 1280 * 720;
export const SEEDREAM_50PRO_FLASH_MAX_SIZE_PIXELS = 4624220;
export const SEEDREAM_5X_MIN_SIZE_PIXELS = 2560 * 1440;
export const SEEDREAM_5X_MAX_SIZE_PIXELS = 4096 * 4096;
export const SEEDREAM_45_MIN_SIZE_PIXELS = 2560 * 1440;
export const SEEDREAM_45_MAX_SIZE_PIXELS = 4096 * 4096;
export const SEEDREAM_40_MIN_SIZE_PIXELS = 1280 * 720;
export const SEEDREAM_40_MAX_SIZE_PIXELS = 4096 * 4096;

// 生成工具界限
export const MAX_PARALLEL_REQUEST_COUNT = 10;
export const MAX_SEQUENTIAL_TOTAL_IMAGES = 15;
export const PROMPT_MIN_LENGTH = 1;
export const PROMPT_MAX_LENGTH = 100000;
export const TOOLS_MAX_ITEMS = 8;
export const SAVE_PATH_MAX_LENGTH = 1024;
export const DIRECTORY_MAX_LENGTH = 1024;
export const CUSTOM_NAME_MAX_LENGTH = 255;
export const MULTI_IMAGE_MIN_ITEMS = 2;
export const REQUEST_COUNT_MIN = 1;
export const PARALLELISM_MIN = 1;
export const MAX_IMAGES_MIN = 1;
export const MAX_DEPTH_MIN = 1;
export const MAX_DEPTH_MAX = 10;
export const LIMIT_MIN = 1;
export const LIMIT_MAX = 200;
export const OFFSET_MIN = 0;
export const OFFSET_MAX = 100000;
export const FORMAT_FILTER_ITEM_MAX_LENGTH = 16;
export const FORMAT_FILTER_MAX_ITEMS = 32;
export const NON_BLANK_PATTERN = "\\S";

// 图片输入防御界（MAX_IMAGE_FILE_SIZE * 2）
export const DEFAULT_MAX_FILE_SIZE = 20 * 1024 * 1024;
export const MAX_IMAGE_FILE_SIZE = DEFAULT_MAX_FILE_SIZE;
export const MAX_IMAGE_INPUT_CHARS = MAX_IMAGE_FILE_SIZE * 2;

// 枚举白名单
export const VALID_RESPONSE_FORMATS = ["url", "b64_json"];
export const VALID_OUTPUT_FORMATS = ["jpeg", "png"];
export const VALID_GENERATION_TOOL_TYPES = ["web_search"];
export const VALID_BACKGROUND_MODES = ["transparent", "opaque"];
export const VALID_OPTIMIZE_MODES = ["standard", "fast"];
export const LEGAL_LOG_LEVELS = ["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"];

// 用户级配置文件
export const USER_CONFIG_DIR_NAME = ".mskit";
export const USER_ENV_FILE_NAME = ".env";

// SSE / 响应体默认界限
export const AUTO_SAVE_DOWNLOAD_TIMEOUT_MAX_SECONDS = 7200;
export const DEFAULT_LOG_ROTATION_SIZE_MB = 10;
export const DEFAULT_LOG_RETENTION_DAYS = 7;
