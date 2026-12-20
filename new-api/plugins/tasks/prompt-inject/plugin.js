const TARGETS = ["system", "user_prefix", "user_suffix"];
const MODES = ["fallback", "prepend", "append", "replace"];
const DEFAULT_SEPARATOR = "\n\n";
const MAX_CONTENT_LENGTH = 32768;
const MAX_SEPARATOR_LENGTH = 64;
const MAX_PATTERN_LENGTH = 256;
const MAX_NOTICE_LENGTH = 120;
const MAX_RULES = 50;
const MAX_IDS = 200;
const MAX_GROUPS = 100;
const MAX_MODELS = 200;
const MAX_OPS = 512;

const SKIP_FORMATS = {
  openai_embedding: true,
  embedding: true,
  openai_audio: true,
  openai_image: true,
  openai_moderation: true,
  rerank: true,
  gemini_embedding: true,
  mj_proxy: true,
  task: true,
  openai_alpha_search: true,
  deepseek_tools: true,
};

const MEDIA_PLACEHOLDER_RE = /\[media:\d+\]/;
const TEMPLATE_PLACEHOLDER_RE = /\{\{\s*([a-z_]+)\s*\}\}/g;

const TARGET_ENUM_TITLES = [
  { en: "System prompt", zh: "系统提示词" },
  { en: "User message prefix", zh: "用户消息前缀" },
  { en: "User message suffix", zh: "用户消息后缀" },
];

const MODE_ENUM_TITLES = [
  { en: "Fallback when empty", zh: "仅缺失时回退" },
  { en: "Prepend to existing", zh: "前置追加" },
  { en: "Append to existing", zh: "后置追加" },
  { en: "Replace existing", zh: "覆盖替换" },
];

export const meta = {
  apiVersion: 1,
  key: "prompt-inject",
  name: { en: "Prompt Injection", zh: "提示词注入" },
  version: "0.1.0",
  author: { name: "QuantumNous" },
  description: {
    en: "Injects system or user prompts by rule and request context",
    zh: "按规则与请求上下文注入系统或用户提示词",
  },
  optional: false,
  configSchema: {
    type: "object",
    properties: {
      target: {
        type: "string",
        title: { en: "Default Target", zh: "默认注入位置" },
        description: {
          en: "Where to inject the prompt when using top-level configuration",
          zh: "使用顶层配置时提示词的默认注入位置",
        },
        enum: TARGETS,
        enumTitles: TARGET_ENUM_TITLES,
        default: "system",
      },
      mode: {
        type: "string",
        title: { en: "Default Mode", zh: "默认注入模式" },
        description: {
          en: "How system prompt content is combined with existing system messages",
          zh: "系统提示词与请求中已有系统消息的合并方式",
        },
        enum: MODES,
        enumTitles: MODE_ENUM_TITLES,
        default: "prepend",
      },
      content: {
        type: "string",
        title: { en: "Default Prompt Content", zh: "默认提示词内容" },
        description: {
          en: "Prompt text injected when no custom rules are configured",
          zh: "未配置自定义规则时注入的默认提示词文本",
        },
        default: "",
        maxLength: MAX_CONTENT_LENGTH,
      },
      separator: {
        type: "string",
        title: { en: "Separator", zh: "分隔符" },
        description: {
          en: "Text inserted between injected prompt and existing string content",
          zh: "拼接到已有纯文本内容时使用的分隔符",
        },
        default: DEFAULT_SEPARATOR,
        maxLength: MAX_SEPARATOR_LENGTH,
      },
      templateVariables: {
        type: "boolean",
        title: { en: "Enable Template Variables", zh: "启用模板变量" },
        description: {
          en: "Expand supported placeholders such as date, model, and user_id",
          zh: "展开支持的占位符，如 date、model 和 user_id",
        },
        default: true,
      },
      groups: {
        type: "array",
        title: { en: "Group Filter", zh: "分组过滤" },
        description: {
          en: "Optional list of user or token groups allowed to trigger this plugin instance",
          zh: "允许触发此插件实例的可选用户或令牌分组列表",
        },
        default: [],
        maxItems: MAX_GROUPS,
        items: {
          type: "string",
          title: { en: "Group", zh: "分组" },
          minLength: 1,
          maxLength: 64,
        },
      },
      modelPattern: {
        type: "string",
        format: "regex",
        title: { en: "Model Regex Filter", zh: "模型正则过滤" },
        description: {
          en: "Optional regex matched against model or upstream model before evaluating",
          zh: "可选正则表达式，评估前按模型或上游模型过滤请求",
        },
        default: "",
        maxLength: MAX_PATTERN_LENGTH,
      },
      tokenIds: {
        type: "array",
        title: { en: "Token ID Filter", zh: "令牌 ID 过滤" },
        description: {
          en: "Optional list of API token IDs allowed to trigger this plugin instance",
          zh: "允许触发此插件实例的可选令牌 ID 列表",
        },
        default: [],
        maxItems: MAX_IDS,
        items: {
          type: "integer",
          title: { en: "Token ID", zh: "令牌 ID" },
          minimum: 1,
          maximum: Number.MAX_SAFE_INTEGER,
        },
      },
      userIds: {
        type: "array",
        title: { en: "User ID Filter", zh: "用户 ID 过滤" },
        description: {
          en: "Optional list of user IDs allowed to trigger this plugin instance",
          zh: "允许触发此插件实例的可选用户 ID 列表",
        },
        default: [],
        maxItems: MAX_IDS,
        items: {
          type: "integer",
          title: { en: "User ID", zh: "用户 ID" },
          minimum: 1,
          maximum: Number.MAX_SAFE_INTEGER,
        },
      },
      notice: {
        type: "string",
        title: { en: "Execution Notice", zh: "执行提示" },
        description: {
          en: "Optional short notice recorded in plugin logs when prompts are injected",
          zh: "成功注入提示词时记录在插件日志中的简短说明",
        },
        default: "",
        maxLength: MAX_NOTICE_LENGTH,
      },
      rules: {
        type: "array",
        title: { en: "Injection Rules", zh: "注入规则列表" },
        description: {
          en: "Ordered rules evaluated sequentially when matching request context",
          zh: "按顺序评估并在匹配请求上下文时依次应用的规则列表",
        },
        default: [],
        maxItems: MAX_RULES,
        items: {
          type: "object",
          title: { en: "Rule", zh: "注入规则" },
          properties: {
            id: {
              type: "string",
              title: { en: "Rule ID", zh: "规则 ID" },
              default: "",
              maxLength: 64,
            },
            name: {
              type: "string",
              title: { en: "Rule Name", zh: "规则名称" },
              default: "",
              maxLength: 120,
            },
            enabled: {
              type: "boolean",
              title: { en: "Enabled", zh: "启用" },
              default: true,
            },
            target: {
              type: "string",
              title: { en: "Target", zh: "注入位置" },
              enum: TARGETS,
              enumTitles: TARGET_ENUM_TITLES,
            },
            mode: {
              type: "string",
              title: { en: "Mode", zh: "注入模式" },
              enum: MODES,
              enumTitles: MODE_ENUM_TITLES,
            },
            content: {
              type: "string",
              title: { en: "Prompt Content", zh: "提示词内容" },
              default: "",
              maxLength: MAX_CONTENT_LENGTH,
            },
            separator: {
              type: "string",
              title: { en: "Separator", zh: "分隔符" },
              maxLength: MAX_SEPARATOR_LENGTH,
            },
            templateVariables: {
              type: "boolean",
              title: { en: "Enable Template Variables", zh: "启用模板变量" },
            },
            groups: {
              type: "array",
              title: { en: "Groups", zh: "匹配分组" },
              default: [],
              maxItems: MAX_GROUPS,
              items: {
                type: "string",
                title: { en: "Group", zh: "分组" },
                minLength: 1,
                maxLength: 64,
              },
            },
            models: {
              type: "array",
              title: { en: "Models", zh: "匹配模型" },
              default: [],
              maxItems: MAX_MODELS,
              items: {
                type: "string",
                title: { en: "Model", zh: "模型" },
                minLength: 1,
                maxLength: 128,
              },
            },
            modelPattern: {
              type: "string",
              format: "regex",
              title: { en: "Model Regex", zh: "模型正则" },
              default: "",
              maxLength: MAX_PATTERN_LENGTH,
            },
            tokenIds: {
              type: "array",
              title: { en: "Token IDs", zh: "匹配令牌 ID" },
              default: [],
              maxItems: MAX_IDS,
              items: {
                type: "integer",
                title: { en: "Token ID", zh: "令牌 ID" },
                minimum: 1,
                maximum: Number.MAX_SAFE_INTEGER,
              },
            },
            userIds: {
              type: "array",
              title: { en: "User IDs", zh: "匹配用户 ID" },
              default: [],
              maxItems: MAX_IDS,
              items: {
                type: "integer",
                title: { en: "User ID", zh: "用户 ID" },
                minimum: 1,
                maximum: Number.MAX_SAFE_INTEGER,
              },
            },
          },
        },
      },
    },
  },
};

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertNoNullByte(value, label) {
  if (value.indexOf("\u0000") !== -1) {
    throw new Error(`${label} must not contain null characters`);
  }
}

function validateEnumString(value, allowed, fallback, label) {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "string" || allowed.indexOf(value) === -1) {
    throw new Error(`${label} must be one of: ${allowed.join(", ")}`);
  }
  return value;
}

function validateStringField(value, fallback, maxLen, label) {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "string") {
    throw new Error(`${label} must be a string`);
  }
  assertNoNullByte(value, label);
  if (value.length > maxLen) {
    throw new Error(`${label} must be at most ${maxLen} characters`);
  }
  return value;
}

function validateBooleanField(value, fallback, label) {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${label} must be a boolean`);
  }
  return value;
}

function validatePositiveIntArray(value, maxItems, label) {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array`);
  }
  if (value.length > maxItems) {
    throw new Error(`${label} must have at most ${maxItems} items`);
  }
  const seen = {};
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 1) {
      throw new Error(`${label}[${i}] must be a positive safe integer`);
    }
    if (!seen[item]) {
      seen[item] = true;
      out.push(item);
    }
  }
  return out;
}

function validateStringArray(value, maxItems, maxItemLen, label) {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array`);
  }
  if (value.length > maxItems) {
    throw new Error(`${label} must have at most ${maxItems} items`);
  }
  const seen = {};
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== "string" || item.length === 0) {
      throw new Error(`${label}[${i}] must be a non-empty string`);
    }
    assertNoNullByte(item, `${label}[${i}]`);
    if (item.length > maxItemLen) {
      throw new Error(`${label}[${i}] must be at most ${maxItemLen} characters`);
    }
    if (!Object.prototype.hasOwnProperty.call(seen, item)) {
      seen[item] = true;
      out.push(item);
    }
  }
  return out;
}

const EXPLICIT_REGEX_RE = /[\^$\\()[\]{}|+]/;
const DELIMITER_BOUNDED_QMARK_RE = /[-_/:]\?[-_/:]/;

function hasGlobStar(pattern) {
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] !== "*") {
      continue;
    }
    // Leading "*" or consecutive "**" is never valid regex syntax -> glob.
    if (i === 0 || pattern[i - 1] === "*") {
      return true;
    }
    // Preserve regex ".*" and lazy quantifier "*?" semantics.
    if (pattern[i - 1] === "." || pattern[i + 1] === "?") {
      continue;
    }
    return true;
  }
  return false;
}

function isGlobPattern(pattern) {
  if (!pattern || EXPLICIT_REGEX_RE.test(pattern)) {
    return false;
  }
  if (hasGlobStar(pattern)) {
    return true;
  }
  if (pattern.indexOf("?") !== -1) {
    if (pattern[0] === "?" || DELIMITER_BOUNDED_QMARK_RE.test(pattern)) {
      return true;
    }
  }
  return false;
}

function globToRegExpSource(pattern) {
  let out = "^";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      while (i + 1 < pattern.length && pattern[i + 1] === "*") {
        i++;
      }
      out += ".*";
    } else if (ch === "?") {
      out += ".";
    } else if (".^$+()[]{}|\\".indexOf(ch) !== -1) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  out += "$";
  return out;
}

function compileModelPattern(pattern) {
  if (isGlobPattern(pattern)) {
    return new RegExp(globToRegExpSource(pattern));
  }
  return new RegExp(pattern);
}

function validateRegexField(value, label) {
  const pattern = validateStringField(value, "", MAX_PATTERN_LENGTH, label);
  if (pattern !== "") {
    try {
      const compiled = compileModelPattern(pattern);
      if (!compiled.source) {
        return pattern;
      }
    } catch (e) {
      throw new Error(`${label} is not a valid regular expression or glob pattern: ${e.message}`, { cause: e });
    }
  }
  return pattern;
}

export function validateConfig(config) {
  if (config === undefined || config === null) {
    config = {};
  }
  if (!isPlainObject(config)) {
    throw new Error("Config must be an object");
  }

  const target = validateEnumString(config.target, TARGETS, "system", "target");
  const mode = validateEnumString(config.mode, MODES, "prepend", "mode");
  const content = validateStringField(config.content, "", MAX_CONTENT_LENGTH, "content");
  const separator = validateStringField(config.separator, DEFAULT_SEPARATOR, MAX_SEPARATOR_LENGTH, "separator");
  const templateVariables = validateBooleanField(config.templateVariables, true, "templateVariables");
  const groups = validateStringArray(config.groups, MAX_GROUPS, 64, "groups");
  const modelPattern = validateRegexField(config.modelPattern, "modelPattern");
  const tokenIds = validatePositiveIntArray(config.tokenIds, MAX_IDS, "tokenIds");
  const userIds = validatePositiveIntArray(config.userIds, MAX_IDS, "userIds");
  const notice = validateStringField(config.notice, "", MAX_NOTICE_LENGTH, "notice");

  let rules = [];
  if (config.rules !== undefined && config.rules !== null) {
    if (!Array.isArray(config.rules)) {
      throw new Error("rules must be an array");
    }
    if (config.rules.length > MAX_RULES) {
      throw new Error(`rules must have at most ${MAX_RULES} items`);
    }
    rules = config.rules.map((raw, idx) => {
      const prefix = `rules[${idx}]`;
      if (!isPlainObject(raw)) {
        throw new Error(`${prefix} must be an object`);
      }
      const rule = {
        id: validateStringField(raw.id, "", 64, `${prefix}.id`),
        name: validateStringField(raw.name, "", 120, `${prefix}.name`),
        enabled: validateBooleanField(raw.enabled, true, `${prefix}.enabled`),
        content: validateStringField(raw.content, "", MAX_CONTENT_LENGTH, `${prefix}.content`),
        groups: validateStringArray(raw.groups, MAX_GROUPS, 64, `${prefix}.groups`),
        models: validateStringArray(raw.models, MAX_MODELS, 128, `${prefix}.models`),
        modelPattern: validateRegexField(raw.modelPattern, `${prefix}.modelPattern`),
        tokenIds: validatePositiveIntArray(raw.tokenIds, MAX_IDS, `${prefix}.tokenIds`),
        userIds: validatePositiveIntArray(raw.userIds, MAX_IDS, `${prefix}.userIds`),
      };
      // Leave omitted sub-rule target/mode/separator/templateVariables absent so
      // persisted configs preserve "Inherit from policy" until ingress runs.
      if (raw.target !== undefined && raw.target !== null && raw.target !== "") {
        rule.target = validateEnumString(raw.target, TARGETS, "system", `${prefix}.target`);
      }
      if (raw.mode !== undefined && raw.mode !== null && raw.mode !== "") {
        rule.mode = validateEnumString(raw.mode, MODES, "prepend", `${prefix}.mode`);
      }
      if (raw.separator !== undefined && raw.separator !== null) {
        rule.separator = validateStringField(raw.separator, DEFAULT_SEPARATOR, MAX_SEPARATOR_LENGTH, `${prefix}.separator`);
      }
      if (raw.templateVariables !== undefined && raw.templateVariables !== null) {
        rule.templateVariables = validateBooleanField(raw.templateVariables, true, `${prefix}.templateVariables`);
      }
      return rule;
    });
  }

  return {
    target,
    mode,
    content,
    separator,
    templateVariables,
    groups,
    modelPattern,
    tokenIds,
    userIds,
    notice,
    rules,
  };
}

function normalizeRuntimeConfig(raw) {
  const cfg = isPlainObject(raw) ? raw : {};
  return {
    target: TARGETS.indexOf(cfg.target) !== -1 ? cfg.target : "system",
    mode: MODES.indexOf(cfg.mode) !== -1 ? cfg.mode : "prepend",
    content: typeof cfg.content === "string" ? cfg.content : "",
    separator: typeof cfg.separator === "string" ? cfg.separator : DEFAULT_SEPARATOR,
    templateVariables: cfg.templateVariables !== false,
    groups: Array.isArray(cfg.groups) ? cfg.groups : [],
    modelPattern: typeof cfg.modelPattern === "string" ? cfg.modelPattern : "",
    tokenIds: Array.isArray(cfg.tokenIds) ? cfg.tokenIds : [],
    userIds: Array.isArray(cfg.userIds) ? cfg.userIds : [],
    notice: typeof cfg.notice === "string" ? cfg.notice.trim() : "",
    rules: Array.isArray(cfg.rules) ? cfg.rules : [],
  };
}

function normalizeRuntimeRule(raw, parentCfg) {
  return {
    enabled: raw.enabled !== false,
    target: TARGETS.indexOf(raw.target) !== -1 ? raw.target : parentCfg.target,
    mode: MODES.indexOf(raw.mode) !== -1 ? raw.mode : parentCfg.mode,
    content: typeof raw.content === "string" ? raw.content : "",
    separator: typeof raw.separator === "string" ? raw.separator : parentCfg.separator,
    templateVariables: typeof raw.templateVariables === "boolean" ? raw.templateVariables : parentCfg.templateVariables,
    groups: Array.isArray(raw.groups) ? raw.groups : [],
    models: Array.isArray(raw.models) ? raw.models : [],
    modelPattern: typeof raw.modelPattern === "string" ? raw.modelPattern : "",
    tokenIds: Array.isArray(raw.tokenIds) ? raw.tokenIds : [],
    userIds: Array.isArray(raw.userIds) ? raw.userIds : [],
  };
}

function pad2(n) {
  return n < 10 ? `0${n}` : String(n);
}

function idString(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return String(value);
  }
  return "";
}

function strOrEmpty(value) {
  return typeof value === "string" ? value : "";
}

function buildTemplateVars(ctx) {
  const now = new Date();
  const date = `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(now.getUTCDate())}`;
  const datetime = `${date}T${pad2(now.getUTCHours())}:${pad2(now.getUTCMinutes())}:${pad2(now.getUTCSeconds())}Z`;
  const safeCtx = ctx || {};
  const model = strOrEmpty(safeCtx.model);
  const upstreamModel = strOrEmpty(safeCtx.upstreamModel) || model;
  return {
    date,
    datetime,
    model,
    upstream_model: upstreamModel,
    group: strOrEmpty(safeCtx.group),
    user_id: idString(safeCtx.user && safeCtx.user.id),
    username: strOrEmpty(safeCtx.user && safeCtx.user.username),
    token_id: idString(safeCtx.token && safeCtx.token.id),
    token_name: strOrEmpty(safeCtx.token && safeCtx.token.name),
    channel_id: idString(safeCtx.channel && safeCtx.channel.id),
  };
}

function expandTemplate(content, vars) {
  return content.replace(TEMPLATE_PLACEHOLDER_RE, (match, key) => (Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match));
}

function pushModelCandidate(candidates, value) {
  if (typeof value !== "string" || value === "") {
    return;
  }
  if (candidates.indexOf(value) === -1) {
    candidates.push(value);
  }
  const atIdx = value.indexOf("@");
  if (atIdx > 0) {
    const base = value.slice(0, atIdx);
    if (candidates.indexOf(base) === -1) {
      candidates.push(base);
    }
  }
}

function matchesRuleFilters(ctx, filter) {
  const safeCtx = ctx || {};
  const groups = filter.groups || [];
  if (groups.length > 0) {
    if (typeof safeCtx.group !== "string" || groups.indexOf(safeCtx.group) === -1) {
      return false;
    }
  }

  const candidates = [];
  pushModelCandidate(candidates, safeCtx.model);
  pushModelCandidate(candidates, safeCtx.upstreamModel);

  const models = filter.models || [];
  if (models.length > 0) {
    if (!candidates.some((m) => models.indexOf(m) !== -1)) {
      return false;
    }
  }

  if (filter.modelPattern) {
    let re;
    try {
      re = compileModelPattern(filter.modelPattern);
    } catch (e) {
      return false;
    }
    if (
      !candidates.some((m) => {
        re.lastIndex = 0;
        return re.test(m);
      })
    ) {
      return false;
    }
  }

  const tokenIds = filter.tokenIds || [];
  if (tokenIds.length > 0) {
    const tid = safeCtx.token && safeCtx.token.id;
    if (typeof tid !== "number" || tokenIds.indexOf(tid) === -1) {
      return false;
    }
  }

  const userIds = filter.userIds || [];
  if (userIds.length > 0) {
    const uid = safeCtx.user && safeCtx.user.id;
    if (typeof uid !== "number" || userIds.indexOf(uid) === -1) {
      return false;
    }
  }

  return true;
}

function cloneJson(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(cloneJson);
  }
  const out = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    out[keys[i]] = cloneJson(value[keys[i]]);
  }
  return out;
}

function decodePointerToken(token) {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

function applyJsonPatchOp(doc, op) {
  if (!op || typeof op.path !== "string" || op.path === "" || op.path[0] !== "/") {
    return;
  }
  const tokens = op.path.slice(1).split("/").map(decodePointerToken);
  let target = doc;
  for (let i = 0; i < tokens.length - 1; i++) {
    if (target === null || typeof target !== "object") {
      return;
    }
    const key = Array.isArray(target) ? Number(tokens[i]) : tokens[i];
    target = target[key];
  }
  if (target === null || typeof target !== "object") {
    return;
  }
  const lastToken = tokens[tokens.length - 1];
  if (Array.isArray(target)) {
    if (op.op === "add") {
      if (lastToken === "-") {
        target.push(cloneJson(op.value));
      } else {
        target.splice(Number(lastToken), 0, cloneJson(op.value));
      }
      return;
    }
    const idx = Number(lastToken);
    if (op.op === "replace") {
      target[idx] = cloneJson(op.value);
    } else if (op.op === "remove") {
      target.splice(idx, 1);
    }
    return;
  }
  if (op.op === "add" || op.op === "replace") {
    target[lastToken] = cloneJson(op.value);
  } else if (op.op === "remove") {
    delete target[lastToken];
  }
}

function combineStrings(existing, injected, separator, mode) {
  if (existing === "") {
    return injected;
  }
  if (mode === "prepend") {
    return injected + separator + existing;
  }
  if (mode === "append") {
    return existing + separator + injected;
  }
  return injected;
}

function isBlockContentEmpty(content) {
  if (content === undefined || content === null) {
    return true;
  }
  if (typeof content === "string") {
    return content.trim() === "";
  }
  if (!Array.isArray(content) || content.length === 0) {
    return true;
  }
  for (let i = 0; i < content.length; i++) {
    const part = content[i];
    if (!isPlainObject(part)) {
      return false;
    }
    if (typeof part.text === "string") {
      if (part.text.trim() !== "") {
        return false;
      }
    } else {
      // Non-text blocks (e.g. images, tool_use, tool_result) count as non-empty content.
      return false;
    }
  }
  return true;
}

function isToolLoadingSystemMessage(msg) {
  return isPlainObject(msg) && msg.role === "system" && Array.isArray(msg.tools) && msg.tools.length > 0;
}

// Guard against [media:N] in any patch op.value because requestpatch rejects all
// patch values matching /\[media:\d+\]/.
function patchStringField(doc, pointer, currentValue, exists, injected, separator, mode) {
  if (!exists || currentValue === undefined || currentValue === null || currentValue === "") {
    return [{ op: exists ? "replace" : "add", path: pointer, value: injected }];
  }
  if (typeof currentValue !== "string") {
    if (mode === "replace") {
      return [{ op: "replace", path: pointer, value: injected }];
    }
    return [];
  }
  if (mode === "fallback") {
    return [];
  }
  if (mode === "replace") {
    return [{ op: "replace", path: pointer, value: injected }];
  }
  if (MEDIA_PLACEHOLDER_RE.test(currentValue)) {
    return [];
  }
  return [
    {
      op: "replace",
      path: pointer,
      value: combineStrings(currentValue, injected, separator, mode),
    },
  ];
}

function applyClaudeRule(doc, rule, text) {
  if (rule.target === "system") {
    const hasProp = Object.prototype.hasOwnProperty.call(doc, "system");
    const sys = doc.system;
    if (!hasProp || sys === undefined || sys === null || typeof sys === "string") {
      return patchStringField(doc, "/system", sys, hasProp, text, rule.separator, rule.mode);
    }
    if (!Array.isArray(sys)) {
      return [];
    }
    if (sys.length === 0) {
      return [{ op: "add", path: "/system/-", value: { type: "text", text } }];
    }
    if (rule.mode === "fallback") {
      if (!isBlockContentEmpty(sys)) {
        return [];
      }
      return [{ op: "add", path: "/system/-", value: { type: "text", text } }];
    }
    if (rule.mode === "prepend") {
      // Insert a separate block rather than flattening /system so existing blocks
      // and any cache_control breakpoints stay intact.
      return [{ op: "add", path: "/system/0", value: { type: "text", text } }];
    }
    if (rule.mode === "append") {
      return [{ op: "add", path: "/system/-", value: { type: "text", text } }];
    }
    if (rule.mode === "replace") {
      return [{ op: "replace", path: "/system", value: text }];
    }
    return [];
  }

  if (!Array.isArray(doc.messages)) {
    return [];
  }
  return applyChatUserRule(doc.messages, "/messages", rule, text, "text");
}

function applyChatUserRule(messages, basePath, rule, text, blockType) {
  const userIndices = [];
  for (let i = 0; i < messages.length; i++) {
    if (isPlainObject(messages[i]) && messages[i].role === "user") {
      userIndices.push(i);
    }
  }

  if (userIndices.length === 0) {
    const contentValue = blockType === "input_text" ? [{ type: "input_text", text }] : text;
    const msg = blockType === "input_text" ? { type: "message", role: "user", content: contentValue } : { role: "user", content: contentValue };
    return [{ op: "add", path: `${basePath}/-`, value: msg }];
  }

  const isPrefix = rule.target === "user_prefix";
  const idx = isPrefix ? userIndices[0] : userIndices[userIndices.length - 1];
  const msg = messages[idx];
  const contentPtr = `${basePath}/${idx}/content`;
  const hasContent = Object.prototype.hasOwnProperty.call(msg, "content");
  const content = msg.content;

  if (rule.mode === "fallback" && !isBlockContentEmpty(content)) {
    return [];
  }

  if (!hasContent || content === undefined || content === null || content === "") {
    const val = blockType === "input_text" ? [{ type: "input_text", text }] : text;
    return [{ op: hasContent ? "replace" : "add", path: contentPtr, value: val }];
  }

  if (typeof content === "string") {
    if (MEDIA_PLACEHOLDER_RE.test(content)) {
      return [];
    }
    const mode = isPrefix ? "prepend" : "append";
    return [
      {
        op: "replace",
        path: contentPtr,
        value: combineStrings(content, text, rule.separator, mode),
      },
    ];
  }

  if (Array.isArray(content)) {
    const insertIdx = isPrefix ? "0" : "-";
    return [{ op: "add", path: `${contentPtr}/${insertIdx}`, value: { type: blockType, text } }];
  }

  return [];
}

function applyOpenAIChatRule(doc, rule, text) {
  if (!Array.isArray(doc.messages)) {
    return [];
  }

  if (rule.target === "system") {
    const systemIndices = [];
    for (let i = 0; i < doc.messages.length; i++) {
      const m = doc.messages[i];
      if (!isPlainObject(m)) {
        continue;
      }
      if ((m.role === "system" || m.role === "developer") && !isToolLoadingSystemMessage(m)) {
        systemIndices.push(i);
      }
    }

    if (systemIndices.length === 0) {
      return [{ op: "add", path: "/messages/0", value: { role: "system", content: text } }];
    }

    if (rule.mode === "fallback") {
      const anyNonEmpty = systemIndices.some((i) => !isBlockContentEmpty(doc.messages[i].content));
      if (anyNonEmpty) {
        return [];
      }
      const firstIdx = systemIndices[0];
      const msg = doc.messages[firstIdx];
      if (Array.isArray(msg.content)) {
        return [{ op: "add", path: `/messages/${firstIdx}/content/-`, value: { type: "text", text } }];
      }
      const hasContent = Object.prototype.hasOwnProperty.call(msg, "content");
      return [{ op: hasContent ? "replace" : "add", path: `/messages/${firstIdx}/content`, value: text }];
    }

    if (rule.mode === "replace") {
      const ops = [];
      // Remove trailing non-tool system/developer messages in descending order so
      // systemIndices[0] stays valid for the content update.
      for (let i = systemIndices.length - 1; i >= 1; i--) {
        ops.push({ op: "remove", path: `/messages/${systemIndices[i]}` });
      }
      const firstIdx = systemIndices[0];
      const msg = doc.messages[firstIdx];
      const hasContent = Object.prototype.hasOwnProperty.call(msg, "content");
      ops.push({
        op: hasContent ? "replace" : "add",
        path: `/messages/${firstIdx}/content`,
        value: text,
      });
      return ops;
    }

    const isPrepend = rule.mode === "prepend";
    const targetIdx = isPrepend ? systemIndices[0] : systemIndices[systemIndices.length - 1];
    const msg = doc.messages[targetIdx];
    const hasContent = Object.prototype.hasOwnProperty.call(msg, "content");
    if (Array.isArray(msg.content)) {
      const pos = isPrepend ? "0" : "-";
      return [{ op: "add", path: `/messages/${targetIdx}/content/${pos}`, value: { type: "text", text } }];
    }
    return patchStringField(doc, `/messages/${targetIdx}/content`, msg.content, hasContent, text, rule.separator, rule.mode);
  }

  return applyChatUserRule(doc.messages, "/messages", rule, text, "text");
}

function applyResponsesRule(doc, rule, text, isRealtime) {
  if (rule.target === "system") {
    const hasInst = Object.prototype.hasOwnProperty.call(doc, "instructions");
    return patchStringField(doc, "/instructions", doc.instructions, hasInst, text, rule.separator, rule.mode);
  }

  const hasInput = Object.prototype.hasOwnProperty.call(doc, "input");
  const input = doc.input;
  if (isRealtime) {
    // Preserve Realtime response.create input shape: only mutate array input.
    if (!Array.isArray(input)) {
      return [];
    }
    return applyChatUserRule(input, "/input", rule, text, "input_text");
  }

  if (!hasInput || input === undefined || input === null || typeof input === "string") {
    if (rule.mode === "fallback" && typeof input === "string" && input.trim() !== "") {
      return [];
    }
    if (!hasInput || input === undefined || input === null || input === "") {
      return [{ op: hasInput ? "replace" : "add", path: "/input", value: text }];
    }
    if (MEDIA_PLACEHOLDER_RE.test(input)) {
      return [];
    }
    const mode = rule.target === "user_prefix" ? "prepend" : "append";
    return [{ op: "replace", path: "/input", value: combineStrings(input, text, rule.separator, mode) }];
  }

  if (Array.isArray(input)) {
    return applyChatUserRule(input, "/input", rule, text, "input_text");
  }
  return [];
}

function applyGeminiRule(doc, rule, text) {
  if (rule.target === "system") {
    const hasLower = Object.prototype.hasOwnProperty.call(doc, "system_instruction");
    const hasCamel = Object.prototype.hasOwnProperty.call(doc, "systemInstruction");
    const key = hasLower && !hasCamel ? "system_instruction" : "systemInstruction";
    const hasKey = Object.prototype.hasOwnProperty.call(doc, key);
    const sysObj = doc[key];

    if (!hasKey || sysObj === undefined || sysObj === null) {
      return [{ op: hasKey ? "replace" : "add", path: `/${key}`, value: { parts: [{ text }] } }];
    }
    if (typeof sysObj === "string") {
      if (rule.mode === "fallback" && sysObj.trim() !== "") {
        return [];
      }
      if (rule.mode === "replace" || sysObj === "") {
        return [{ op: "replace", path: `/${key}`, value: { parts: [{ text }] } }];
      }
      if (MEDIA_PLACEHOLDER_RE.test(sysObj)) {
        return [];
      }
      return [
        {
          op: "replace",
          path: `/${key}`,
          value: { parts: [{ text: combineStrings(sysObj, text, rule.separator, rule.mode) }] },
        },
      ];
    }
    if (!isPlainObject(sysObj)) {
      return [];
    }
    const hasParts = Object.prototype.hasOwnProperty.call(sysObj, "parts");
    if (!Array.isArray(sysObj.parts)) {
      return [{ op: hasParts ? "replace" : "add", path: `/${key}/parts`, value: [{ text }] }];
    }
    if (rule.mode === "fallback") {
      if (!isBlockContentEmpty(sysObj.parts)) {
        return [];
      }
      return [{ op: "add", path: `/${key}/parts/-`, value: { text } }];
    }
    if (rule.mode === "prepend") {
      return [{ op: "add", path: `/${key}/parts/0`, value: { text } }];
    }
    if (rule.mode === "append") {
      return [{ op: "add", path: `/${key}/parts/-`, value: { text } }];
    }
    if (rule.mode === "replace") {
      return [{ op: "replace", path: `/${key}`, value: { parts: [{ text }] } }];
    }
    return [];
  }

  const hasContents = Object.prototype.hasOwnProperty.call(doc, "contents");
  if (!hasContents || doc.contents === undefined || doc.contents === null) {
    return [
      {
        op: hasContents ? "replace" : "add",
        path: "/contents",
        value: [{ role: "user", parts: [{ text }] }],
      },
    ];
  }
  if (!Array.isArray(doc.contents)) {
    return [];
  }

  const userIndices = [];
  for (let i = 0; i < doc.contents.length; i++) {
    const turn = doc.contents[i];
    if (isPlainObject(turn) && (!turn.role || turn.role === "user")) {
      userIndices.push(i);
    }
  }
  if (userIndices.length === 0) {
    return [{ op: "add", path: "/contents/-", value: { role: "user", parts: [{ text }] } }];
  }

  const isPrefix = rule.target === "user_prefix";
  const idx = isPrefix ? userIndices[0] : userIndices[userIndices.length - 1];
  const turn = doc.contents[idx];
  const hasParts = Object.prototype.hasOwnProperty.call(turn, "parts");
  if (rule.mode === "fallback" && !isBlockContentEmpty(turn.parts)) {
    return [];
  }
  if (!Array.isArray(turn.parts)) {
    return [{ op: hasParts ? "replace" : "add", path: `/contents/${idx}/parts`, value: [{ text }] }];
  }
  const pos = isPrefix ? "0" : "-";
  return [{ op: "add", path: `/contents/${idx}/parts/${pos}`, value: { text } }];
}

function detectProtocol(format, path, body) {
  if (format === "openai_realtime" || path === "/v1/realtime" || path.startsWith("/v1/realtime/")) {
    return "openai_realtime";
  }
  if (format === "claude") {
    return "claude";
  }
  if (format === "openai") {
    return "openai";
  }
  if (format === "openai_responses") {
    return "openai_responses";
  }
  if (format === "gemini") {
    return "gemini";
  }
  if (path === "/v1/messages" || path.startsWith("/v1/messages/")) {
    return "claude";
  }
  if (Object.prototype.hasOwnProperty.call(body, "messages")) {
    return "openai";
  }
  if (Object.prototype.hasOwnProperty.call(body, "input")) {
    return "openai_responses";
  }
  if (Object.prototype.hasOwnProperty.call(body, "contents")) {
    return "gemini";
  }
  return "";
}

function isSkippedRequest(format, path) {
  if (SKIP_FORMATS[format]) {
    return true;
  }
  if (
    path === "/v1/responses/compact" ||
    path.endsWith("/responses/compact") ||
    path.startsWith("/v1/embeddings") ||
    path.startsWith("/v1/audio/") ||
    path.startsWith("/v1/images/") ||
    path.startsWith("/v1/moderations") ||
    path.startsWith("/v1/rerank")
  ) {
    return true;
  }
  return false;
}

export function ingress(ctx, req) {
  if (!req || req.form === true || !isPlainObject(req.body)) {
    return { action: "continue" };
  }

  const format = strOrEmpty(ctx && ctx.format);
  const path = strOrEmpty(ctx && ctx.path);
  if (isSkippedRequest(format, path)) {
    return { action: "continue" };
  }

  const protocol = detectProtocol(format, path, req.body);
  if (!protocol) {
    return { action: "continue" };
  }

  // Skip Realtime conversation.item.create synthetic payloads (which carry input without instructions).
  if (
    protocol === "openai_realtime" &&
    Object.prototype.hasOwnProperty.call(req.body, "input") &&
    !Object.prototype.hasOwnProperty.call(req.body, "instructions")
  ) {
    return { action: "continue" };
  }

  const cfg = normalizeRuntimeConfig(ctx && ctx.config);
  if (
    !matchesRuleFilters(ctx, {
      groups: cfg.groups,
      models: [],
      modelPattern: cfg.modelPattern,
      tokenIds: cfg.tokenIds,
      userIds: cfg.userIds,
    })
  ) {
    return { action: "continue" };
  }

  const rulesToRun = [];
  if (cfg.content.trim() !== "") {
    rulesToRun.push({
      enabled: true,
      target: cfg.target,
      mode: cfg.mode,
      content: cfg.content,
      separator: cfg.separator,
      templateVariables: cfg.templateVariables,
      groups: [],
      models: [],
      modelPattern: "",
      tokenIds: [],
      userIds: [],
    });
  }
  for (let i = 0; i < cfg.rules.length; i++) {
    rulesToRun.push(normalizeRuntimeRule(cfg.rules[i], cfg));
  }

  if (rulesToRun.length === 0) {
    return { action: "continue" };
  }

  const doc = cloneJson(req.body);
  const templateVars = buildTemplateVars(ctx);
  const ops = [];
  const isRealtimeSessionUpdate = protocol === "openai_realtime" && !Object.prototype.hasOwnProperty.call(doc, "input");

  for (let i = 0; i < rulesToRun.length; i++) {
    const rule = rulesToRun[i];
    if (!rule.enabled || rule.content.trim() === "") {
      continue;
    }
    if (isRealtimeSessionUpdate && rule.target !== "system") {
      continue;
    }
    if (!matchesRuleFilters(ctx, rule)) {
      continue;
    }

    const renderedText = rule.templateVariables ? expandTemplate(rule.content, templateVars) : rule.content;
    if (renderedText.trim() === "" || MEDIA_PLACEHOLDER_RE.test(renderedText) || MEDIA_PLACEHOLDER_RE.test(rule.separator)) {
      continue;
    }

    let ruleOps = [];
    if (protocol === "claude") {
      ruleOps = applyClaudeRule(doc, rule, renderedText);
    } else if (protocol === "openai") {
      ruleOps = applyOpenAIChatRule(doc, rule, renderedText);
    } else if (protocol === "openai_responses") {
      ruleOps = applyResponsesRule(doc, rule, renderedText, false);
    } else if (protocol === "openai_realtime") {
      ruleOps = applyResponsesRule(doc, rule, renderedText, true);
    } else if (protocol === "gemini") {
      ruleOps = applyGeminiRule(doc, rule, renderedText);
    }

    if (ruleOps.length === 0) {
      continue;
    }
    if (ops.length + ruleOps.length > MAX_OPS) {
      break;
    }

    for (let j = 0; j < ruleOps.length; j++) {
      applyJsonPatchOp(doc, ruleOps[j]);
      ops.push(ruleOps[j]);
    }
  }

  if (ops.length === 0) {
    return { action: "continue" };
  }

  const result = {
    action: "continue",
    effects: [{ type: "json.patch", ops }],
  };
  if (cfg.notice) {
    result.notice = cfg.notice;
  }
  return result;
}
