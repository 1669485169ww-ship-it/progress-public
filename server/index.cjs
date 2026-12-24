const express = require('express');
const dotenv = require('dotenv');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// 从 server 文件夹读取环境变量；密钥只放在 server/.env，不要写进前端。
dotenv.config({ path: path.join(__dirname, '.env') });

const app = express();
const PORT = Number(process.env.PORT || 3001);
const DATA_DIR = path.join(__dirname, 'data');
const USAGE_FILE = path.join(DATA_DIR, 'ai-usage.json');

const CNY_PER_USD = Number(process.env.AI_USD_TO_CNY || 7.5);
const MONTHLY_BUDGET_CNY = Number(process.env.AI_MONTHLY_BUDGET_CNY || 20);
const SOFT_BUDGET_CNY = Number(process.env.AI_SOFT_BUDGET_CNY || 15);
const PAUSE_BUDGET_CNY = Number(process.env.AI_PAUSE_BUDGET_CNY || 18);
const DAILY_CALL_LIMIT = Number(process.env.AI_DAILY_CALL_LIMIT || 120);
const MONTHLY_CALL_LIMIT = Number(process.env.AI_MONTHLY_CALL_LIMIT || 800);
const DEFAULT_MAX_OUTPUT_TOKENS = Number(process.env.AI_MAX_OUTPUT_TOKENS || 1200);
const COMPLEX_MAX_OUTPUT_TOKENS = Number(process.env.AI_COMPLEX_MAX_OUTPUT_TOKENS || 2000);
const IMAGE_MONTHLY_LIMIT = Number(process.env.AI_IMAGE_MONTHLY_LIMIT || 10);
// 备用额度（¥18–¥20 区间）只能由服务器配置开启，前端传什么都不算数。
const ALLOW_RESERVE_BUDGET = String(process.env.AI_ALLOW_RESERVE_BUDGET || '').toLowerCase() === 'true';

// 并发预占：调用供应商之前先把调用次数和预估费用占住，避免并发请求同时通过检查。
const pendingText = new Map();
let pendingSeq = 0;
function pendingTotals() {
  let cost = 0;
  let calls = 0;
  for (const item of pendingText.values()) {
    cost += item.costCny;
    calls += 1;
  }
  return { cost, calls };
}
function reserveTextCall(costCny) {
  const token = String(++pendingSeq);
  pendingText.set(token, { costCny });
  return token;
}
function releaseTextCall(token) {
  pendingText.delete(token);
}

// 价格均为每 100 万 Token 的美元价格。默认按北京区域 Qwen Flash 标准价估算；
// 如果你的 DASHSCOPE_MODEL 或地域不同，请在 .env 中覆盖这两个价格。
const QWEN_INPUT_USD = Number(process.env.DASHSCOPE_INPUT_USD_PER_MILLION || 0.022);
const QWEN_OUTPUT_USD = Number(process.env.DASHSCOPE_OUTPUT_USD_PER_MILLION || 0.216);
// DeepSeek 采用高峰价作为保守估算：输入 $0.30 / 1M，输出 $1.20 / 1M。
const DEEPSEEK_INPUT_USD = Number(process.env.DEEPSEEK_INPUT_USD_PER_MILLION || 0.30);
const DEEPSEEK_OUTPUT_USD = Number(process.env.DEEPSEEK_OUTPUT_USD_PER_MILLION || 1.20);
// Qwen Image 3.0 北京区域标准生成价约 ¥0.18/张；按你的地域可在 .env 覆盖。
const IMAGE_COST_CNY = Number(process.env.DASHSCOPE_IMAGE_COST_CNY || 0.18);

// 只允许本机与局域网来源：手机连同一个 WiFi 时也能用，公网域名不放行。

// 跨域规则：同源（Origin 的主机名和请求 Host 一致，端口可以不同）或本机/局域网放行，其余 403。
// 注意：不能用 cors() 的回调抛错——浏览器加载 <script crossorigin> 也会带 Origin，抛错会导致 500 白屏。
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;
const hostOf = (value) => String(value || '').replace(/^https?:\/\//, '').split('/')[0].split(':')[0].toLowerCase();
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (!origin) return next();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0];
  const allowed = hostOf(origin) === hostOf(forwardedHost || req.headers.host) || LOCAL_HOST.test(hostOf(origin));
  if (!allowed) return res.status(403).json({ success: false, error: '不允许的来源' });
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  // PUT 是 /api/data 保存实际使用的方法，本地跨源开发需要放行；不改变访问码/限速/数据权限。
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Progress-Code');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
});
const smallJson = express.json({ limit: '1mb' });
app.use((req, res, next) => (req.path.startsWith('/api/data') ? next() : smallJson(req, res, next)));

// 访问码：在 server/.env 里设置 APP_ACCESS_CODE 后，所有 /api/ai/* 请求都必须带上正确的访问码。
// 不设置就不检查（只适合本机开发）。上线到公网服务器时一定要设置，不然谁都能花你的 AI 额度。
// 访问码：逗号分隔多个。推荐写成「名字:码」，例如 alice:abc123,bob:def456。
// 每个人的数据按「名字」分开存；以后换码只要名字不变，数据还在。
// 只写码不写名字也行，那样数据按码区分（换码 = 换了一个新空间）。
const ACCESS_CODES = String(process.env.APP_ACCESS_CODE || '')
  .split(/[,，]/)
  .map(entry => entry.trim())
  .filter(Boolean)
  .map(entry => {
    const match = entry.match(/^([A-Za-z0-9_-]{1,32})[:：](.+)$/);
    const code = match ? match[2].trim() : entry;
    const user = match ? match[1].toLowerCase() : `c${crypto.createHash('sha256').update(code).digest('hex').slice(0, 12)}`;
    return { user, code };
  });
const APP_ACCESS_CODE = ACCESS_CODES.length > 0;

// 防护：公网部署（NODE_ENV=production）时没有访问码、码太短、或还是示例占位文字，直接拒绝启动。
const PLACEHOLDER_CODE = /(换成|自己设|你的|原来的码|example|placeholder|change|YOUR_|please)/i;
if (process.env.NODE_ENV === 'production') {
  const problems = [];
  if (!APP_ACCESS_CODE) problems.push('没有设置 APP_ACCESS_CODE');
  for (const entry of ACCESS_CODES) {
    if (entry.code.length < 16) problems.push(`「${entry.user}」的访问码短于 16 位`);
    if (PLACEHOLDER_CODE.test(entry.code)) problems.push(`「${entry.user}」的访问码看起来是占位文字`);
  }
  if (problems.length > 0) {
    console.error(`拒绝启动，请先修好 server/.env：${problems.join('；')}`);
    process.exit(1);
  }
}

function sameCode(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}
function userOf(req) {
  if (!APP_ACCESS_CODE) return 'local';
  const given = req.get('X-Progress-Code') || '';
  const hit = ACCESS_CODES.find(entry => sameCode(given, entry.code));
  return hit ? hit.user : null;
}

// 失败尝试限速：同一 IP 15 分钟内错 10 次就先拒绝，避免访问码被无限尝试。
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const FAIL_MAX = 10;
const failedAttempts = new Map();
function clientIpOf(req) {
  return String(req.headers['x-real-ip'] || req.ip || '').replace(/^::ffff:/, '');
}
function retryBlocked(ip) {
  if (!ip) return false;
  const entry = failedAttempts.get(ip);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > FAIL_WINDOW_MS) {
    failedAttempts.delete(ip);
    return false;
  }
  return entry.count >= FAIL_MAX;
}
function noteFailedCode(ip) {
  if (!ip) return;
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry || now - entry.firstAt > FAIL_WINDOW_MS) failedAttempts.set(ip, { count: 1, firstAt: now });
  else entry.count += 1;
  if (failedAttempts.size > 5000) {
    for (const [key, value] of failedAttempts) {
      if (now - value.firstAt > FAIL_WINDOW_MS) failedAttempts.delete(key);
    }
  }
}

const requireCode = (req, res, next) => {
  if (req.method === 'OPTIONS') return next();
  const ip = clientIpOf(req);
  if (retryBlocked(ip)) {
    return res.status(429).json({ success: false, error: '访问码错误次数太多，请 15 分钟后再试' });
  }
  const user = userOf(req);
  if (!user) {
    noteFailedCode(ip);
    return res.status(401).json({ success: false, error: '访问码不对或没填：请在 ⚙ 设置里填写访问码' });
  }
  failedAttempts.delete(ip);
  req.progressUser = user;
  return next();
};
app.use('/api/ai', requireCode);
app.use('/api/data', requireCode);

/* ---------------- 数据同步：每个人一份 JSON，带版本号 ---------------- */
// server/data/users/<名字>.json：{ rev, updatedAt, data: { 'progress-knowledge': [...], ... } }
// server/data/backups/<名字>/<日期>.json：每天第一次保存前留一份，保留 30 天
const USERS_DIR = path.join(DATA_DIR, 'users');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const SYNC_KEYS = ['progress-knowledge', 'progress-diary', 'progress-study-v2', 'progress-growth-review'];
const userFile = user => path.join(USERS_DIR, `${user}.json`);

function readUserDoc(user) {
  const file = userFile(user);
  if (!fs.existsSync(file)) return { rev: 0, updatedAt: null, data: {} };
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    // 主文件损坏时回退到最近一份每日备份，避免直接 500 让所有设备拿不到数据。
    const dir = path.join(BACKUP_DIR, user);
    const fallbacks = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort().reverse()
      : [];
    for (const name of fallbacks) {
      try {
        const doc = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
        console.error(`用户 ${user} 的数据文件损坏，已回退到备份 ${name}`);
        return doc;
      } catch {
        /* 继续试更早的备份 */
      }
    }
    throw error;
  }
}

/** 统计四份同步数据里的条目数，用来发现"数据骤减" */
function countItems(data) {
  let total = 0;
  for (const key of SYNC_KEYS) {
    const value = data?.[key];
    if (Array.isArray(value)) total += value.length;
  }
  return total;
}

function backupUserDoc(user) {
  const file = userFile(user);
  if (!fs.existsSync(file)) return;
  const dir = path.join(BACKUP_DIR, user);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${dayKey()}.json`);
  if (!fs.existsSync(target)) fs.copyFileSync(file, target);
  const old = fs.readdirSync(dir).filter(name => name.endsWith('.json')).sort();
  for (const name of old.slice(0, Math.max(0, old.length - 30))) fs.unlinkSync(path.join(dir, name));
}

function writeUserDoc(user, doc) {
  fs.mkdirSync(USERS_DIR, { recursive: true });
  backupUserDoc(user);
  const file = userFile(user);
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(doc));
  fs.renameSync(temp, file);
}

app.get('/api/data', (req, res) => {
  try {
    const doc = readUserDoc(req.progressUser);
    return res.json({ success: true, user: req.progressUser, ...doc });
  } catch (error) {
    console.error('读取同步数据失败：', error.message);
    return res.status(500).json({ success: false, error: '服务器上的数据读取失败' });
  }
});

// 只返回版本号：客户端每 60 秒问一次，rev 变了才下载整份数据
app.get('/api/data/rev', (req, res) => {
  try {
    const doc = readUserDoc(req.progressUser);
    return res.json({ success: true, user: req.progressUser, rev: doc.rev ?? 0, updatedAt: doc.updatedAt ?? null });
  } catch (error) {
    console.error('读取同步版本失败：', error.message);
    return res.status(500).json({ success: false, error: '服务器上的数据读取失败' });
  }
});

app.put('/api/data', express.json({ limit: '20mb' }), (req, res) => {
  try {
    const user = req.progressUser;
    const baseRev = Number(req.body?.baseRev ?? -1);
    const incoming = req.body?.data;
    if (!incoming || typeof incoming !== 'object') return res.status(400).json({ success: false, error: '数据格式不对' });
    const current = readUserDoc(user);
    if (baseRev !== current.rev) {
      // 别的设备先改过：把服务器版本发回去，让前端合并后再传
      return res.status(409).json({ success: false, conflict: true, user, ...current });
    }
    const data = {};
    for (const key of SYNC_KEYS) if (key in incoming) data[key] = incoming[key];
    // 一次上传若把服务器数据砍掉一半以上，要求客户端明确确认，避免误删/空数据覆盖
    const before = countItems(current.data);
    const after = countItems(data);
    if (before >= 4 && after < before / 2 && req.body?.confirmShrink !== true) {
      return res.status(409).json({
        success: false,
        conflict: true,
        needConfirm: true,
        shrink: { before, after },
        user,
        ...current,
      });
    }
    const doc = { rev: current.rev + 1, updatedAt: new Date().toISOString(), data };
    writeUserDoc(user, doc);
    return res.json({ success: true, user, rev: doc.rev, updatedAt: doc.updatedAt });
  } catch (error) {
    console.error('保存同步数据失败：', error.message);
    return res.status(500).json({ success: false, error: '服务器保存失败' });
  }
});

function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}
function dayKey(date = new Date()) {
  return `${monthKey(date)}-${String(date.getDate()).padStart(2, '0')}`;
}
function emptyLedger() {
  return { version: 1, entries: [] };
}
function loadLedger() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(USAGE_FILE)) return emptyLedger();
    const parsed = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
    if (!parsed || !Array.isArray(parsed.entries)) return emptyLedger();
    return { version: 1, entries: parsed.entries.filter(item => item && typeof item === 'object') };
  } catch (error) {
    console.error('读取 AI 用量账本失败：', error.message);
    return emptyLedger();
  }
}
let ledger = loadLedger();
function saveLedger() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tempFile = `${USAGE_FILE}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(ledger, null, 2), 'utf8');
    fs.renameSync(tempFile, USAGE_FILE);
  } catch (error) {
    console.error('保存 AI 用量账本失败：', error.message);
  }
}
function currentEntries() {
  const currentMonth = monthKey();
  return ledger.entries.filter(item => item.periodMonth === currentMonth || (!item.periodMonth && String(item.timestamp || '').startsWith(currentMonth)));
}
function summarizeUsage() {
  const entries = currentEntries();
  const today = dayKey();
  const textEntries = entries.filter(item => item.kind === 'text');
  const imageEntries = entries.filter(item => item.kind === 'image');
  const costCny = entries.reduce((sum, item) => sum + (Number(item.costCny) || 0), 0);
  const inputTokens = textEntries.reduce((sum, item) => sum + (Number(item.inputTokens) || 0), 0);
  const outputTokens = textEntries.reduce((sum, item) => sum + (Number(item.outputTokens) || 0), 0);
  const todayCalls = textEntries.filter(item => item.periodDay === today || (!item.periodDay && String(item.timestamp || '').startsWith(today))).length;
  const providers = {};
  const features = {};
  for (const item of entries) {
    const provider = item.provider || (item.kind === 'image' ? 'qwen-image' : 'unknown');
    providers[provider] = (providers[provider] || 0) + (Number(item.costCny) || 0);
    const feature = item.feature || item.kind || 'other';
    features[feature] = (features[feature] || 0) + (Number(item.costCny) || 0);
  }
  return {
    month: monthKey(),
    estimatedCostCny: Number(costCny.toFixed(4)),
    remainingCny: Number(Math.max(0, MONTHLY_BUDGET_CNY - costCny).toFixed(4)),
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    calls: textEntries.length,
    todayCalls,
    imageCalls: imageEntries.length,
    imageLimit: IMAGE_MONTHLY_LIMIT,
    dailyCallLimit: DAILY_CALL_LIMIT,
    monthlyCallLimit: MONTHLY_CALL_LIMIT,
    softBudgetCny: SOFT_BUDGET_CNY,
    pauseBudgetCny: PAUSE_BUDGET_CNY,
    monthlyBudgetCny: MONTHLY_BUDGET_CNY,
    overSoftBudget: costCny >= SOFT_BUDGET_CNY,
    pausedAtReserve: costCny >= PAUSE_BUDGET_CNY,
    hardStopped: costCny >= MONTHLY_BUDGET_CNY,
    providerCosts: Object.entries(providers).map(([provider, cost]) => ({ provider, costCny: Number(cost.toFixed(4)) })),
    featureCosts: Object.entries(features).map(([feature, cost]) => ({ feature, costCny: Number(cost.toFixed(4)) })),
  };
}
function addUsage(entry) {
  ledger.entries.push({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), periodMonth: monthKey(), periodDay: dayKey(), ...entry });
  // 保留最近 18 个月，避免账本无限增长。
  const cutoff = Date.now() - 550 * 24 * 60 * 60 * 1000;
  ledger.entries = ledger.entries.filter(item => new Date(item.timestamp).getTime() >= cutoff);
  saveLedger();
}
function estimateTextCostCny(provider, inputTokens, outputTokens) {
  const inputRate = provider === 'deepseek' ? DEEPSEEK_INPUT_USD : QWEN_INPUT_USD;
  const outputRate = provider === 'deepseek' ? DEEPSEEK_OUTPUT_USD : QWEN_OUTPUT_USD;
  return ((inputTokens * inputRate + outputTokens * outputRate) / 1_000_000) * CNY_PER_USD;
}
function getProviderConfig(provider) {
  if (provider === 'deepseek') {
    return {
      provider: 'deepseek',
      apiKey: process.env.DEEPSEEK_API_KEY,
      baseUrl: (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''),
      model: process.env.DEEPSEEK_MODEL || 'deepseek-flash',
    };
  }
  return {
    provider: 'qwen',
    apiKey: process.env.DASHSCOPE_API_KEY,
    baseUrl: (process.env.DASHSCOPE_BASE_URL || '').replace(/\/+$/, ''),
    model: process.env.DASHSCOPE_MODEL,
  };
}
function chooseProvider(mode, requestedProvider, taskType) {
  if (mode === 'manual') return requestedProvider === 'deepseek' ? 'deepseek' : 'qwen';
  // 自动模式：日常整理和出题用 Qwen；复杂讲解、费曼纠错、成长回顾优先 DeepSeek。
  const deepTasks = new Set(['explain', 'grade', 'teachback', 'growthReview', 'complex']);
  if (deepTasks.has(taskType) && process.env.DEEPSEEK_API_KEY) return 'deepseek';
  return 'qwen';
}
function getMonthlySpend() {
  return currentEntries().reduce((sum, item) => sum + (Number(item.costCny) || 0), 0);
}
function checkTextBudget(provider, message, taskType) {
  const usage = summarizeUsage();
  const pending = pendingTotals();
  const spent = usage.estimatedCostCny + pending.cost;
  if (usage.hardStopped || spent >= MONTHLY_BUDGET_CNY) {
    return { error: '本月 AI 预算已达到上限，已暂停付费 AI 请求。下个自然月会自动恢复。', projectedCost: 0 };
  }
  const calls = usage.calls + pending.calls;
  if (calls >= MONTHLY_CALL_LIMIT) return { error: `本月 AI 调用次数已达到 ${MONTHLY_CALL_LIMIT} 次上限。`, projectedCost: 0 };
  const todayCalls = usage.todayCalls + pending.calls;
  if (todayCalls >= DAILY_CALL_LIMIT) return { error: `今天 AI 调用次数已达到 ${DAILY_CALL_LIMIT} 次上限，请明天再试。`, projectedCost: 0 };
  const maxTokens = getMaxTokens(String(taskType || 'general'));
  // 用字符数作为保守输入 Token 预估，并按最大输出长度预留费用，避免单次请求把预算冲过上限。
  const estimatedInputTokens = Math.ceil(String(message || '').length * 1.1);
  const projectedCost = estimateTextCostCny(provider, estimatedInputTokens, maxTokens);
  if (spent + projectedCost > MONTHLY_BUDGET_CNY) {
    return { error: `本次请求可能使本月费用超过 ¥${MONTHLY_BUDGET_CNY}，为保护预算，已阻止发送。`, projectedCost: 0 };
  }
  if (spent + projectedCost >= PAUSE_BUDGET_CNY && !ALLOW_RESERVE_BUDGET) {
    return {
      error: `本次请求可能使本月费用达到 ¥${PAUSE_BUDGET_CNY} 保护线。服务器未开启备用额度；如确实需要，请在服务器 server/.env 中设置 AI_ALLOW_RESERVE_BUDGET=true 后重启。`,
      projectedCost: 0,
    };
  }
  return { error: null, projectedCost };
}
function getMaxTokens(taskType) {
  return ['explain', 'teachback', 'growthReview', 'complex'].includes(taskType)
    ? COMPLEX_MAX_OUTPUT_TOKENS
    : DEFAULT_MAX_OUTPUT_TOKENS;
}

app.get('/api/health', (req, res) => {
  const qwen = getProviderConfig('qwen');
  const deepseek = getProviderConfig('deepseek');
  res.json({
    success: true,
    message: 'Progress AI 后端运行正常',
    providers: {
      qwen: Boolean(qwen.apiKey && qwen.baseUrl && qwen.model),
      deepseek: Boolean(deepseek.apiKey),
    },
  });
});

app.get('/api/ai/usage', (req, res) => {
  const qwen = getProviderConfig('qwen');
  const deepseek = getProviderConfig('deepseek');
  res.json({
    success: true,
    usage: summarizeUsage(),
    providers: {
      qwen: { available: Boolean(qwen.apiKey && qwen.baseUrl && qwen.model), model: qwen.model || '' },
      deepseek: { available: Boolean(deepseek.apiKey), model: deepseek.model },
    },
    pricingNote: `费用为估算值：Qwen 默认按北京区域 Qwen Flash 标准价估算；DeepSeek 按高峰价保守估算；汇率默认 ¥${CNY_PER_USD}/美元。若模型或地域不同，请在 server/.env 覆盖单价。实际账单以服务商控制台为准。`,
  });
});

// 文本 AI：兼容旧前端只发送 { message } 的方式。
app.post('/api/ai/chat', async (req, res) => {
  try {
    const {
      message,
      mode = 'auto',
      provider: requestedProvider = 'qwen',
      taskType = 'general',
    } = req.body || {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: '请输入有效的问题' });
    }
    if (message.length > 30000) {
      return res.status(400).json({ success: false, error: '输入内容太长，请控制在 30000 字符以内' });
    }
    if (!['auto', 'manual'].includes(mode)) {
      return res.status(400).json({ success: false, error: 'AI 模式无效' });
    }
    if (!['qwen', 'deepseek'].includes(requestedProvider)) {
      return res.status(400).json({ success: false, error: '模型选择无效' });
    }

    const provider = chooseProvider(mode, requestedProvider, String(taskType));
    const budget = checkTextBudget(provider, message, taskType);
    if (budget.error) return res.status(429).json({ success: false, error: budget.error, usage: summarizeUsage() });
    const reservation = reserveTextCall(budget.projectedCost);
    const user = req.progressUser || 'local';

    try {
      const config = getProviderConfig(provider);
      if (!config.apiKey || !config.baseUrl || !config.model) {
        if (provider === 'deepseek' && mode === 'auto') {
          const fallback = getProviderConfig('qwen');
          if (fallback.apiKey && fallback.baseUrl && fallback.model) {
            return await callTextModel({ res, message, taskType, config: fallback, user, fallbackFrom: 'deepseek' });
          }
        }
        return res.status(503).json({
          success: false,
          error: provider === 'deepseek'
            ? 'DeepSeek 尚未配置。请在 server/.env 中添加 DEEPSEEK_API_KEY；也可以切换回通义千问。'
            : '通义千问配置不完整，请检查 server/.env 中的 DASHSCOPE_API_KEY、DASHSCOPE_BASE_URL 和 DASHSCOPE_MODEL。',
        });
      }
      return await callTextModel({ res, message, taskType, config, user, fallbackConfig: mode === 'auto' && provider === 'deepseek' ? getProviderConfig('qwen') : null });
    } finally {
      releaseTextCall(reservation);
    }
  } catch (error) {
    console.error('AI 后端入口错误：', error.message);
    return res.status(500).json({ success: false, error: 'AI 服务暂时不可用，请检查后端终端。' });
  }
});

async function callTextModel({ res, message, taskType, config, user, fallbackFrom, fallbackConfig }) {
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages: [
          {
            role: 'system',
            content: [
              '你是 Progress 的 AI 学习教练。默认采用费曼式教学，帮助学习者真正理解，而不是只记住术语。',
              '讲解时先用大白话说明概念，再给贴切的生活类比并说明类比的边界，然后拆解关键步骤或因果关系，最后给具体例子。',
              '避免堆砌术语。必须使用专业词时，先用简单语言解释；每段只讲一个重点，句子尽量清楚简短。',
              '适时邀请学习者用自己的话复述，并具体指出理解中的遗漏、混淆或逻辑跳步；给出修正后的简明表达。',
              '如果用户说“不懂”“不清楚”或答错，不要评价用户态度、夸奖其提问行为，也不要把话题转向无关内容；应直接重新解释当前知识点，换一种更简单的方式，给出具体例子。',
              '如果用户提供了笔记或材料，优先忠实于材料。不要把材料没有说过的内容伪装成材料事实；必要的通用背景请标注为补充说明。信息不足时明确指出，不要编造。',
              '如果用户明确要求只返回 JSON、代码或指定格式，必须严格遵守该格式，不要额外添加格式外的解释；但要让格式中的文字仍然通俗易懂。',
              '对于纯记忆型事实（如单词、日期、名称），优先保证准确性并使用回忆练习，不要强行添加不恰当的类比。',
            ].join('\n'),
          },
          { role: 'user', content: message.trim() },
        ],
        temperature: 0.7,
        max_tokens: getMaxTokens(String(taskType)),
      }),
      signal: AbortSignal.timeout(90000),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error(`${config.provider} API 请求失败：`, data);
      if (fallbackConfig && fallbackConfig.apiKey && fallbackConfig.baseUrl && fallbackConfig.model) {
        console.warn('自动模式下 DeepSeek 调用失败，改用通义千问重试。');
        return callTextModel({ res, message, taskType, config: fallbackConfig, user, fallbackFrom: 'deepseek' });
      }
      return res.status(502).json({
        success: false,
        error: data?.error?.message || `${config.provider} 请求失败，请检查 API Key、模型权限和余额。`,
      });
    }

    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) {
      return res.status(502).json({ success: false, error: 'AI 没有返回有效内容' });
    }

    const rawInputTokens = data?.usage?.prompt_tokens ?? data?.usage?.input_tokens;
    const rawOutputTokens = data?.usage?.completion_tokens ?? data?.usage?.output_tokens;
    // 正常情况下供应商会返回 usage；若某个兼容接口没有返回，则用字符数做保守估算，避免账本记成零。
    const inputTokens = rawInputTokens == null ? Math.ceil(message.length * 1.1) : Number(rawInputTokens);
    const outputTokens = rawOutputTokens == null ? Math.ceil(reply.length * 1.1) : Number(rawOutputTokens);
    const costCny = estimateTextCostCny(config.provider, inputTokens, outputTokens);
    addUsage({
      kind: 'text', provider: config.provider, model: config.model,
      user: user || 'local',
      feature: String(taskType || 'general').slice(0, 40),
      inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
      costCny: Number(costCny.toFixed(6)),
    });

    return res.json({
      success: true,
      reply,
      provider: config.provider,
      model: config.model,
      fallbackFrom: fallbackFrom || undefined,
      usage: {
        inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
        estimatedCostCny: Number(costCny.toFixed(6)),
        monthlyEstimatedCostCny: summarizeUsage().estimatedCostCny,
      },
    });
  } catch (error) {
    // 网络超时后无法确定供应商是否已处理请求；不自动重试其他模型，避免产生重复费用。
    console.error(`${config.provider} AI 后端错误：`, error.message);
    return res.status(500).json({
      success: false,
      error: error.name === 'TimeoutError' ? 'AI 请求超时，请稍后重试' : 'AI 服务暂时不可用，请检查后端终端',
    });
  }
}

// 按需生成教学辅助图。图片费用单独计入每月预算账本。
app.post('/api/ai/image', async (req, res) => {
  let reservation = null;
  try {
    const { prompt } = req.body || {};
    if (typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ success: false, error: '请提供图片描述' });
    }
    if (prompt.length > 8000) {
      return res.status(400).json({ success: false, error: '图片描述太长，请精简后重试' });
    }
    const usage = summarizeUsage();
    const pending = pendingTotals();
    const spent = usage.estimatedCostCny + pending.cost;
    if (usage.hardStopped || spent + IMAGE_COST_CNY > MONTHLY_BUDGET_CNY || (spent + IMAGE_COST_CNY >= PAUSE_BUDGET_CNY && !ALLOW_RESERVE_BUDGET)) {
      return res.status(429).json({ success: false, error: `本次图片生成可能触及本月预算保护线，已暂停。`, usage });
    }
    if (usage.imageCalls >= IMAGE_MONTHLY_LIMIT) {
      return res.status(429).json({ success: false, error: `本月图片生成已达到 ${IMAGE_MONTHLY_LIMIT} 张上限。` });
    }

    const apiKey = process.env.DASHSCOPE_API_KEY;
    const baseUrl = (process.env.DASHSCOPE_BASE_URL || '').replace(/\/+$/, '');
    const imageModel = process.env.DASHSCOPE_IMAGE_MODEL || 'qwen-image-3.0';
    if (!apiKey || !baseUrl) {
      return res.status(500).json({ success: false, error: '后端配置不完整，请检查 server/.env 中的 API Key 和 Base URL' });
    }

    reservation = reserveTextCall(IMAGE_COST_CNY);
    const response = await fetch(`${baseUrl}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: imageModel, prompt: prompt.trim(), size: '1024x1024', n: 1, prompt_extend: true,
      }),
      signal: AbortSignal.timeout(600000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error('百炼图像生成失败：', data);
      return res.status(502).json({ success: false, error: data?.error?.message || '图像生成失败，请检查图像模型是否已开通及地域配置' });
    }
    const imageUrl = data?.data?.[0]?.url;
    if (typeof imageUrl !== 'string' || !imageUrl.startsWith('https://')) {
      return res.status(502).json({ success: false, error: '图像模型没有返回有效图片地址' });
    }
    addUsage({
      kind: 'image', provider: 'qwen-image', model: imageModel, user: req.progressUser || 'local', feature: 'image',
      inputTokens: 0, outputTokens: 0, imageCount: 1,
      costCny: Number(IMAGE_COST_CNY.toFixed(6)),
    });
    return res.json({
      success: true, imageUrl, model: imageModel, expiresInHours: 24,
      usage: { estimatedCostCny: IMAGE_COST_CNY, monthlyEstimatedCostCny: summarizeUsage().estimatedCostCny },
    });
  } catch (error) {
    console.error('AI 图像服务错误：', error.message);
    return res.status(500).json({
      success: false,
      error: error.name === 'TimeoutError' ? '图片生成时间较长，请稍后重试' : '图片生成服务暂时不可用，请检查后端终端',
    });
  } finally {
    if (reservation) releaseTextCall(reservation);
  }
});

// 线上：同一个进程顺便把打包好的前端（dist 文件夹）也发出去，前后端同一个地址，不用另外配跨域。
const DIST_DIR = path.join(__dirname, '..', 'dist');
if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  app.use(express.static(DIST_DIR, { index: 'index.html', maxAge: '1h' }));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
  console.log(`Progress AI 后端已启动：http://localhost:${PORT}`);
  console.log(`Qwen: ${getProviderConfig('qwen').apiKey ? '已配置' : '未配置'}；DeepSeek: ${getProviderConfig('deepseek').apiKey ? '已配置' : '未配置'}`);
  console.log(`访问码：${APP_ACCESS_CODE ? `已开启（${ACCESS_CODES.length} 个）` : '未设置（公网上线前务必设置 APP_ACCESS_CODE）'}`);
  console.log(`本月预算保护：¥${MONTHLY_BUDGET_CNY}（¥${PAUSE_BUDGET_CNY} 起暂停，允许备用额度后仍不超过月上限）`);
});
