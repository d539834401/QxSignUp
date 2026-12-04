/**
 * 中国移动 App「7日打卡分百万」全自动打卡与抽奖（Quantumult X）
 * Copyright (c) 2026 d539834401
 * Version: 20261204.1
 *
 * 参考公开接口契约独立移植为 Quantumult X 单文件自包含实现（无 Node.js/青龙依赖）：
 * https://github.com/2263075977/qinglong/blob/d3450703535500af6a5d956f4bcd1f95fe220ec9/zgyd/qd7.js
 *
 * 核心自动化机制：
 * 1. 一次抓取中国移动 App 冷启动 autoLogin 加密模板（也可自动只读复用 cmcc_signin.js 已保存模板）。
 * 2. 定时任务内建纯 JS AES-128-CBC / AES-128-ECB / RSA-2048(PKCS#1 v1.5) / MD5：
 *    autoLogin 现签 → 提取 UID → loginCheck(verifyType=3) → 换取 User-Token，
 *    无需每天进 App 手动登录校验或重抓 24 小时失效的 loginCheck 密文。
 * 3. 打卡走明文 templatePrize 接口（绕开 clockIn 的 WASM/deviceToken 校验），
 *    并以 consecutiveClockInQuery 返回的 clockInDateList 作为唯一成功判据。
 * 4. 打卡后自动检测每日分享任务（+1 次抽奖）并执行每日最多 2 次夺宝抽奖。
 *
 * 可选本机持久化开关（$prefs）：
 * - cmcc_qd7_clockin=false        关闭打卡（仅查状态与抽奖，不标记今日已完成）
 * - cmcc_qd7_draw=false           关闭抽奖（仅打卡）
 * - cmcc_qd7_skip_if_done=false   禁用当日已完成零请求跳过（强制重新查询）
 * - cmcc_qd7_mint_json=<JSON>     可选：直接填入青龙 mint 模板 JSON（无需抓包）
 *
 * 已通过离线模拟 QX 与密码学测试，尚未使用真实账号在 iPhone 上实机验证。
 */

const SCRIPT_NAME = "中国移动7日打卡";
const SCRIPT_VERSION = "20261204.1";

const PROFILE_KEY = "cmcc_qd7_profile_v1";
const SHARED_CMCC_PROFILE_KEY = "cmcc_signin_profile_v1";
const MANUAL_MINT_KEY = "cmcc_qd7_mint_json";
const STATE_KEY = "cmcc_qd7_state_v1";

const ORIGIN = "https://dev.coc.10086.cn";
const ACTIVITY_URL = ORIGIN + "/coc/web6/dailyLoginEvent/index?channelId=P00000005743";
const REFERER = ORIGIN + "/coc/web6/dailyLoginEvent/index?pageId=2090341662452445184&channelId=P00000050508";
const WEB_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/12.5.8/CMCCIT";

const MINT_URL = "https://client.app.coc.10086.cn/biz-orange/LN/uamonekeylogin/autoLogin";
const NATIVE_URL = /^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/LN\/(?:uamonekeylogin|uamrandcodelogin)\/autoLogin(?:\?[^#\s]*)?$/;
const MINT_UA = "ChinaMobile/12.5.7 (iPhone; iOS 27.0.1; Scale/3.00)";

const LOGIN_PATH = "/coc/user/loginCheck";
const GROWTH_PATH = "/coc/activities/growth/query";
const CLOCKIN_QUERY_PATH = "/coc/activities/prize/consecutiveClockInQuery";
const DRAW_NUM_PATH = "/coc/activities/prize/drawDayNum";
const TEMPLATE_PRIZE_PATH = "/coc/activities/prize/templatePrize";
const ORDER_LIST_PATH = "/coc/activities/prize/activityOrderListNew";
const TASK_PATH = "/coc/activities/task/task";

const TOUCH_CODE = "P00000001090";
const ACT_NON_V45 = "2125483965567111168";
const ACT_V45 = "2125475757811294208";
const ACT_DRAW = "2125485811118845952";
const SHARE_TASK_ID = "2125493622409601024";
const NO_PRIZE_SKU = "999999999999";
const WEEK_TARGET_DAYS = 7;
const DAILY_DRAW_LIMIT = 2;

const LOGIN_EN_VERSION = "1486234121417629696";
const LOGIN_VERIFY_TYPE = 3;
const LOGIN_PUB_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA0a66eNBd/ioaGnEM2AV+ctQX8VYt6dszzI8zOv26Kc1A7ex/cu/txmbB6WrU5ARoTeS0gk3KS21e/xP1BR1FUqL/+YJ4v8gpFY21/2gWuEPVBoHEd34FMpDRuiQkpmrvuuRF+QJQIg5ASEBpwz4n15ltl7Fd4E+NLp/JRJxzNR55ZeVLLFaucWYe8FIvX5BKx8i+sJWZYDoxTbjrBTy2CZDZObT+PxhOBXsCkolsG8Ux+tIAoU+UAVSQ0qT62z/sHPVPngHAqmLP/sF3IM6Mrub7BqhwJe3rvddqrw+Q2Jg8upZ/oUlZvXtQZCxJXtg0eJVdKTmnE6hD+/M99ukEoQIDAQAB";

const REQ_KEY = "tVkdaRWRY0ZkV1Vr";
const RESP_KEY = "RYV0hCV1lV25KYVJ";
const REQ_IV = "VjFSQ1ZtVkQxRTlQ";
const TOK_KEY = "bAIgvwAuA4tbDr9d";
const TOK_IV = "9791027341711819";

const BUDGET_MS = 50000;
const REQUEST_MS = 8000;
const DRAW_GAP_MS = 800;
const SESSION_TTL_MS = 20 * 60 * 1000;
const UID_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MINT_MIN_INTERVAL_SEC = 600;
const MINT_MAX_PER_DAY = 3;
const MINT_RETRY_DELAYS = [2000, 4000];
const MINT_RISK_SILENCE_SEC = { "233031": 600, "214100": 7200, "214103": 86400 };
const MINT_CLOSED_CODES = { "213245": true };
const MINT_NETWORK_CODES = { "110001": true };

const CODE_CLOCKIN_OK = { "0": true, "1000007038": true, "1000006006": true };
const CODE_CRED = { "40": true, "0110508104": true, "0130103113": true };
const CODE_BUG = { "300": true };
const CODE_EXTERNAL = { "203": true };
const CODE_DRAW_DONE = { "1000007041": true };
const CODE_ALREADY_SIGNED = { "1000007034": true };
const CODE_NOT_ELIGIBLE = { "1000007074": true };

let deadline = 0;
let finished = false;

function finish() {
  if (!finished) { finished = true; $done({}); }
}

function failure(kind, message) {
  const error = new Error(message);
  error.kind = kind;
  return error;
}

function isObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseObject(text) {
  if (typeof text !== "string" || !text.trim()) return null;
  let value;
  try { value = JSON.parse(text); } catch (_) { return null; }
  return isObject(value) ? value : null;
}

function cleanHeader(value) {
  return typeof value === "string" && !/[\r\n\0]/.test(value) ? value : "";
}

function header(headers, name) {
  const keys = Object.keys(headers || {});
  const target = name.toLowerCase();
  for (let i = 0; i < keys.length; i += 1) {
    if (keys[i].toLowerCase() === target) return headers[keys[i]];
  }
  return "";
}

function today() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, "");
}

function prefEnabled(key, fallback) {
  const raw = String($prefs.valueForKey(key) || "").trim().toLowerCase();
  if (!raw) return fallback;
  return raw !== "false" && raw !== "0";
}

function numOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function safeLevel(level) {
  const lv = String(level === undefined || level === null ? "" : level).trim().toUpperCase();
  return /^V[0-5]$/.test(lv) ? lv : "";
}

function safeCode(code) {
  const c = String(code === undefined || code === null ? "" : code).trim();
  return /^[A-Za-z0-9_-]{1,32}$/.test(c) ? c : "unknown";
}

function safePrizeName(name) {
  const clean = String(name || "").replace(/[\r\n\t\0]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (/000_[0-9a-f]{16,}|mhrz[0-9a-f]{8,}|jsessionid|user-token|cocencontent|coc-aurora/i.test(clean)) {
    return "奖品";
  }
  return clean.length > 32 ? clean.slice(0, 32) + "…" : clean;
}

function sleep(ms) {
  return new Promise(function (resolve) {
    if (ms <= 0) { resolve(); return; }
    setTimeout(resolve, ms);
  });
}

function pickActivityId(level) {
  const lv = safeLevel(level);
  return lv === "V4" || lv === "V5" ? ACT_V45 : ACT_NON_V45;
}

function isSignedToday(list, day) {
  if (!Array.isArray(list)) return false;
  return list.some(function (item) { return String(item === undefined || item === null ? "" : item).trim() === day; });
}

function classifyClockInCode(code) {
  const c = String(code === undefined || code === null ? "" : code).trim();
  if (CODE_CLOCKIN_OK[c]) return "ok";
  if (CODE_ALREADY_SIGNED[c]) return "done";
  return "business";
}

function classifyApiCode(code) {
  const c = String(code === undefined || code === null ? "" : code).trim();
  if (!c) return "unknown";
  if (c === "0") return "ok";
  if (CODE_BUG[c]) return "bug";
  if (CODE_CRED[c]) return "cred";
  if (c === "50") return "param";
  if (CODE_EXTERNAL[c]) return "external";
  if (CODE_ALREADY_SIGNED[c] || CODE_DRAW_DONE[c]) return "done";
  return "business";
}

function decideDrawCount(remain, limit) {
  const n = numOrNull(remain);
  const max = limit === undefined ? DAILY_DRAW_LIMIT : limit;
  if (n === null || n <= 0) return 0;
  return Math.min(Math.floor(n), Math.max(0, max));
}

function isNoPrize(skuCode) {
  return String(skuCode === undefined || skuCode === null ? "" : skuCode).trim() === NO_PRIZE_SKU;
}

function validTemplateObject(tpl) {
  return isObject(tpl) &&
    typeof tpl.xk === "string" && /^[a-z0-9]{8,256}$/i.test(tpl.xk) &&
    isObject(tpl.reqBody) && typeof tpl.reqBody.cellNum === "string" && tpl.reqBody.cellNum.length > 20;
}

function validNative(native) {
  if (!isObject(native) || !NATIVE_URL.test(String(native.url || ""))) return false;
  const tpl = parseObject(native.plain);
  return validTemplateObject(tpl);
}

function templateFingerprint(tpl, plain) {
  if (isObject(tpl) && typeof tpl.tel === "string" && /^1\d{10}$/.test(tpl.tel)) {
    return md5("phone:" + tpl.tel).slice(0, 12);
  }
  return md5("tpl:" + String(plain || "")).slice(0, 12);
}

function cookieMap(raw) {
  const result = {};
  const values = Array.isArray(raw) ? raw : [raw];
  values.forEach(function (value) {
    String(value || "").split(/,(?=\s*[^=;,\s]+=)/).forEach(function (line) {
      line.split(";").forEach(function (piece) {
        const match = piece.trim().match(/^([a-z0-9_-]+)=([^;\r\n]*)$/i);
        if (!match || /^(?:path|domain|expires|max-age|samesite|priority|comment)$/i.test(match[1])) return;
        if (match[2] && !/[\s,]/.test(match[2])) result[match[1]] = match[2];
      });
    });
  });
  return result;
}

function extractUid(rawSetCookie) {
  const cookies = cookieMap(rawSetCookie);
  const uid = String(cookies.UID || "").trim();
  return /^mhrz[0-9a-f]{8,}$/i.test(uid) ? uid : "";
}

function extractUserToken(rawSetCookie) {
  const cookies = cookieMap(rawSetCookie);
  const token = String(cookies["User-Token"] || "").trim();
  return token && !/[\r\n\s;]/.test(token) ? token : "";
}

function randomBytes(length) {
  const out = [];
  if (typeof crypto !== "undefined" && crypto && typeof crypto.getRandomValues === "function") {
    const buf = new Uint8Array(length);
    crypto.getRandomValues(buf);
    for (let i = 0; i < length; i += 1) out.push(buf[i]);
    return out;
  }
  for (let i = 0; i < length; i += 1) out.push(Math.floor(Math.random() * 256));
  return out;
}

function randomHex(byteLength) {
  return randomBytes(byteLength).map(function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join("");
}

function randomUuid() {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.map(function (v) { return (v < 16 ? "0" : "") + v.toString(16); }).join("");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20);
}

/* ------------------------------------------------------------------ */
/* 凭据抓取与账户加载（支持本脚本抓包、手动 mint、跨脚本只读复用）          */
/* ------------------------------------------------------------------ */

function capture() {
  if (String($request.method || "GET").toUpperCase() !== "POST") return;
  const url = String($request.url || "");
  if (!NATIVE_URL.test(url)) return;

  const body = typeof $request.body === "string" ? $request.body.trim() : "";
  if (!body) throw failure("capture", "冷启动请求体为空，请确认使用 script-request-body 并重新打开中国移动 App。");

  let plain;
  try { plain = aesDecrypt(body, REQ_KEY, REQ_IV); }
  catch (_) { throw failure("capture", "冷启动请求无法解密，尚未保存。若持续出现，请检查 App 协议是否已更新。"); }

  const tpl = parseObject(plain);
  if (!validTemplateObject(tpl)) {
    throw failure("capture", "冷启动模板缺少 xk 或 reqBody.cellNum，尚未保存；请重新冷启动中国移动 App。");
  }

  const ua = cleanHeader(header($request.headers, "user-agent")) || MINT_UA;
  const cookie = cleanHeader(header($request.headers, "cookie"));
  const phone = typeof tpl.tel === "string" && /^1\d{10}$/.test(tpl.tel) ? tpl.tel : "";
  const fp = templateFingerprint(tpl, plain);
  const native = { url: url, plain: plain, userAgent: ua, cookie: cookie };

  const previous = parseObject($prefs.valueForKey(PROFILE_KEY) || "");
  const changed = !previous || previous.version !== 1 || previous.fp !== fp ||
    JSON.stringify(previous.native) !== JSON.stringify(native);

  const profile = { version: 1, fp: fp, phone: phone, native: native, updatedAt: Date.now() };
  if (!$prefs.setValueForKey(JSON.stringify(profile), PROFILE_KEY)) {
    throw failure("storage", "本机冷启动模板保存失败，请检查 QX 持久化存储后重试。");
  }

  console.log("[中国移动7日打卡] 已保存冷启动模板（fp=" + fp + "）");
  if (changed) {
    const state = loadState(today());
    let stateChanged = false;
    if (isObject(state.sessions) && state.sessions[fp]) {
      delete state.sessions[fp];
      stateChanged = true;
    }
    if (isObject(state.uids) && isObject(state.uids[fp]) && state.uids[fp].failedHash) {
      state.uids[fp].failedHash = "";
      stateChanged = true;
    }
    if (stateChanged) saveState(state);
    $notify(SCRIPT_NAME, "参数获取完整 ✅",
      "已保存冷启动自动换票模板，请关闭抓取规则并手动运行「中国移动7日打卡」测试。");
  }
}

function loadManualMint() {
  const raw = String($prefs.valueForKey(MANUAL_MINT_KEY) || "").trim();
  if (!raw) return null;
  const parsed = parseObject(raw);
  if (!parsed) throw failure("config", "手动配置的 cmcc_qd7_mint_json 不是合法 JSON 对象，请检查格式。");
  const hasWrapper = isObject(parsed.mint);
  const tpl = hasWrapper ? parsed.mint : parsed;
  if (!validTemplateObject(tpl)) {
    throw failure("config", "手动配置的 cmcc_qd7_mint_json 缺少 xk 或 reqBody.cellNum。");
  }
  const plain = hasWrapper ? JSON.stringify(tpl) : raw;
  const phone = typeof tpl.tel === "string" && /^1\d{10}$/.test(tpl.tel) ? tpl.tel : "";
  return {
    source: "manual",
    sourceKey: MANUAL_MINT_KEY,
    snapshot: raw,
    fp: templateFingerprint(tpl, plain),
    phone: phone,
    tpl: tpl,
    native: { url: MINT_URL, plain: plain, userAgent: MINT_UA, cookie: "" }
  };
}

function loadFromProfileKey(key, sourceName) {
  const raw = String($prefs.valueForKey(key) || "");
  if (!raw) return null;
  const profile = parseObject(raw);
  if (!profile || !validNative(profile.native)) return null;
  const tpl = parseObject(profile.native.plain);
  const phone = typeof tpl.tel === "string" && /^1\d{10}$/.test(tpl.tel)
    ? tpl.tel
    : (typeof profile.phone === "string" && /^1\d{10}$/.test(profile.phone) ? profile.phone : "");
  const fp = typeof profile.fp === "string" && /^[0-9a-f]{12}$/i.test(profile.fp)
    ? profile.fp
    : templateFingerprint(tpl, profile.native.plain);
  return {
    source: sourceName,
    sourceKey: key,
    snapshot: raw,
    fp: fp,
    phone: phone,
    tpl: tpl,
    native: {
      url: String(profile.native.url || MINT_URL),
      plain: profile.native.plain,
      userAgent: cleanHeader(profile.native.userAgent) || MINT_UA,
      cookie: cleanHeader(profile.native.cookie)
    }
  };
}

function loadAccount() {
  const manual = loadManualMint();
  if (manual) {
    console.log("[中国移动7日打卡] 凭据来源：手动模板（fp=" + manual.fp + "）");
    return manual;
  }
  const own = loadFromProfileKey(PROFILE_KEY, "own");
  if (own) {
    console.log("[中国移动7日打卡] 凭据来源：本脚本冷启动模板（fp=" + own.fp + "）");
    return own;
  }
  const shared = loadFromProfileKey(SHARED_CMCC_PROFILE_KEY, "shared");
  if (shared) {
    console.log("[中国移动7日打卡] 凭据来源：复用中国移动签到冷启动模板（fp=" + shared.fp + "）");
    return shared;
  }
  throw failure("config", "尚未获取冷启动模板。请开启抓取规则后完全关闭并重新打开中国移动 App；若已配置中国移动签到有礼，请先完成冷启动抓包。");
}

function unchanged(account) {
  if (!account || !account.sourceKey) return true;
  return String($prefs.valueForKey(account.sourceKey) || "") === account.snapshot;
}

function guardAccount(account) {
  if (!unchanged(account)) {
    throw failure("changed", "运行期间本机登录模板已变化，请使用新参数重新运行任务。");
  }
}

/* ------------------------------------------------------------------ */
/* 持久化状态管理（当日幂等 + 跨日保留现签限频与风控静默窗口）              */
/* ------------------------------------------------------------------ */

function emptyState(day) {
  return { version: 1, day: day, accounts: {}, mint: {}, sessions: {}, uids: {} };
}

function loadState(day) {
  const parsed = parseObject($prefs.valueForKey(STATE_KEY) || "");
  if (!parsed || parsed.version !== 1) return emptyState(day);
  const mint = isObject(parsed.mint) ? parsed.mint : {};
  const sessions = isObject(parsed.sessions) ? parsed.sessions : {};
  const uids = isObject(parsed.uids) ? parsed.uids : {};
  if (parsed.day === day && isObject(parsed.accounts)) {
    return { version: 1, day: day, accounts: parsed.accounts, mint: mint, sessions: sessions, uids: uids };
  }
  return { version: 1, day: day, accounts: {}, mint: mint, sessions: sessions, uids: uids };
}

function saveState(state) {
  if (!$prefs.setValueForKey(JSON.stringify(state), STATE_KEY)) {
    console.log("[中国移动7日打卡] 状态保存失败");
    return false;
  }
  return true;
}

function accountEntry(state, fp, day) {
  if (!isObject(state.accounts)) state.accounts = {};
  let entry = state.accounts[fp];
  if (!isObject(entry) || entry.day !== day) {
    entry = state.accounts[fp] = { day: day, signed: false, signedDays: 0, drawDone: false, drawn: 0 };
  }
  return entry;
}

function isDayComplete(entry, day, drawEnabled) {
  if (!isObject(entry) || entry.day !== day || !entry.signed) return false;
  if (!drawEnabled) return true;
  return entry.drawDone === true;
}

function mintState(state, fp, day) {
  if (!isObject(state.mint)) state.mint = {};
  let ms = state.mint[fp];
  if (!isObject(ms)) {
    ms = state.mint[fp] = { day: day, lastTs: 0, count: 0, blockedUntil: 0, blockedCode: "" };
  }
  if (ms.day !== day) {
    ms.day = day;
    ms.count = 0;
    ms.lastTs = 0;
  }
  return ms;
}

function mintBlockGate(ms, nowSec) {
  if (!(Number(ms.blockedUntil) > nowSec)) return { blocked: false, cleared: false };
  if (MINT_RISK_SILENCE_SEC[String(ms.blockedCode || "")]) return { blocked: true, cleared: false };
  const clearedCode = String(ms.blockedCode || "");
  ms.blockedUntil = 0;
  ms.blockedCode = "";
  return { blocked: false, cleared: true, clearedCode: clearedCode };
}

function cachedSession(state, fp) {
  if (!isObject(state.sessions)) return null;
  const s = state.sessions[fp];
  if (!isObject(s) || typeof s.token !== "string" || !s.token || /[\r\n\s;]/.test(s.token)) return null;
  const age = Date.now() - Number(s.createdAt);
  return age >= 0 && age < SESSION_TTL_MS ? s : null;
}

function storeSession(state, fp, session) {
  if (!isObject(state.sessions)) state.sessions = {};
  state.sessions[fp] = {
    token: session.token,
    provinceCode: session.provinceCode || "",
    cityCode: session.cityCode || "",
    createdAt: Date.now()
  };
  saveState(state);
}

function clearSession(state, fp) {
  if (isObject(state.sessions) && state.sessions[fp]) {
    delete state.sessions[fp];
    saveState(state);
  }
}

function uidSlot(state, fp) {
  if (!isObject(state.uids)) state.uids = {};
  if (!isObject(state.uids[fp])) state.uids[fp] = { uid: "", updatedAt: 0, failedHash: "" };
  return state.uids[fp];
}

function candidateReusableUid(account, state) {
  const slot = uidSlot(state, account.fp);
  const now = Date.now();
  if (slot.uid && /^mhrz[0-9a-f]{8,}$/i.test(slot.uid) && now - Number(slot.updatedAt) >= 0 && now - Number(slot.updatedAt) < UID_CACHE_TTL_MS) {
    if (md5(slot.uid).slice(0, 12) !== slot.failedHash) return slot.uid;
  }
  const cookieUid = extractUid(account.native && account.native.cookie);
  if (cookieUid && md5(cookieUid).slice(0, 12) !== slot.failedHash) {
    return cookieUid;
  }
  return "";
}

/* ------------------------------------------------------------------ */
/* 网络层（固定步骤诊断、严格域名白名单、禁跳转、禁自动 Cookie）           */
/* ------------------------------------------------------------------ */

function requestStage(url) {
  if (NATIVE_URL.test(url)) return "App网关现签";
  const path = String(url).split("?")[0].slice(ORIGIN.length);
  if (path === LOGIN_PATH) return "换票登录";
  if (path === GROWTH_PATH) return "查询网龄等级";
  if (path === CLOCKIN_QUERY_PATH) return "查询打卡状态";
  if (path === DRAW_NUM_PATH) return "查询抽奖次数";
  if (path === TEMPLATE_PRIZE_PATH) return "提交打卡或抽奖";
  if (path === ORDER_LIST_PATH) return "查询奖品订单";
  if (path === TASK_PATH) return "完成分享任务";
  return "移动活动接口";
}

function timedFetch(url, method, headers, body, allowAnyStatus) {
  const stage = requestStage(url);
  const allowed = url.indexOf(ORIGIN + "/coc/") === 0 || NATIVE_URL.test(url);
  if (!allowed || /[\s#]/.test(url)) {
    return Promise.reject(failure("protocol", "[" + stage + "] 接口地址不符合当前活动配置。"));
  }
  const timeout = Math.min(REQUEST_MS, deadline - Date.now());
  if (timeout < 800) {
    return Promise.reject(failure("budget", "[" + stage + "] 任务剩余时间不足，请稍后手动运行。"));
  }
  const options = { url: url, method: method, headers: headers, opts: { redirection: false, "auto-cookie": false } };
  if (body !== undefined) options.body = body;

  return new Promise(function (resolve, reject) {
    let settled = false;
    const timer = setTimeout(function () {
      if (!settled) {
        settled = true;
        reject(failure("network", "[" + stage + "] 请求超时，请稍后重试或打开 App 核对。"));
      }
    }, timeout);

    Promise.resolve().then(function () { return $task.fetch(options); }).then(function (response) {
      if (settled) return;
      settled = true;
      if (typeof clearTimeout === "function") clearTimeout(timer);
      const rawCode = response && (response.statusCode !== undefined ? response.statusCode : response.status);
      const code = Number(rawCode);
      const status = code >= 100 && code <= 599 && /^\d{3}$/.test(String(code)) ? String(code) : "未知";
      console.log("[中国移动7日打卡] " + stage + " HTTP " + status);
      if (allowAnyStatus) {
        resolve({ statusCode: code, headers: (response && response.headers) || {}, body: String((response && response.body) || ""), stage: stage });
        return;
      }
      const prefix = "[" + stage + "] HTTP " + status + "：";
      if (code === 401) reject(failure("auth", prefix + "登录态已失效，将重新换票或需重抓冷启动模板。"));
      else if (code === 403) reject(failure("denied", prefix + "服务端拒绝请求，请检查模板或协议变化。"));
      else if (code === 429) reject(failure("external", prefix + "服务端限流，请稍后再试。"));
      else if (code >= 500) reject(failure("server", prefix + "中国移动服务暂不可用，请稍后再试。"));
      else if (!(code >= 200 && code < 300)) reject(failure("protocol", prefix + "接口返回异常 HTTP 状态，请在 App 核对。"));
      else resolve({ statusCode: code, headers: (response && response.headers) || {}, body: String((response && response.body) || ""), stage: stage });
    }, function () {
      if (settled) return;
      settled = true;
      if (typeof clearTimeout === "function") clearTimeout(timer);
      reject(failure("network", "[" + stage + "] 网络请求失败，请检查 QX 网络连接。"));
    });
  });
}

function cocHeaders(token, extra) {
  const headers = {
    "Content-Type": "application/json;charset=UTF-8",
    Accept: "*/*",
    Origin: ORIGIN,
    Referer: REFERER,
    "User-Agent": WEB_UA
  };
  if (token) headers.Cookie = "User-Token=" + token;
  if (extra) {
    Object.keys(extra).forEach(function (k) { headers[k] = extra[k]; });
  }
  return headers;
}

async function cocPost(session, apiPath, bodyObj, extraHeaders) {
  const res = await timedFetch(
    ORIGIN + apiPath,
    "POST",
    cocHeaders(session ? session.token : "", extraHeaders),
    JSON.stringify(bodyObj || {}),
    false
  );
  const json = parseObject(res.body);
  if (!json) {
    throw failure("protocol", "[" + res.stage + "] 接口未返回预期 JSON 对象，请稍后重试或检查活动改版。");
  }
  return { json: json, headers: res.headers, statusCode: res.statusCode, stage: res.stage };
}

/* ------------------------------------------------------------------ */
/* [1] App 网关现签（autoLogin → UID）与换票（loginCheck → User-Token）  */
/* ------------------------------------------------------------------ */

async function mintAppSession(account, state, day) {
  const ms = mintState(state, account.fp, day);
  const nowSec = Math.floor(Date.now() / 1000);
  const gate = mintBlockGate(ms, nowSec);
  if (gate.cleared) {
    console.log("[中国移动7日打卡] 已自动清除过期的历史静默码（code=" + safeCode(gate.clearedCode) + "）");
    saveState(state);
  }
  if (gate.blocked) {
    const mins = Math.max(1, Math.ceil((ms.blockedUntil - nowSec) / 60));
    throw failure("mint_throttle", "现签处于风控静默期（code=" + safeCode(ms.blockedCode) + "，剩余约 " + mins + " 分钟），模板无需重抓，下一轮自动重试。");
  }
  if (ms.lastTs && nowSec - ms.lastTs < MINT_MIN_INTERVAL_SEC) {
    const waitMins = Math.max(1, Math.ceil((MINT_MIN_INTERVAL_SEC - (nowSec - ms.lastTs)) / 60));
    throw failure("mint_throttle", "距上次现签不足 10 分钟（剩余约 " + waitMins + " 分钟），本轮按限频跳过，模板无需重抓。");
  }
  if (ms.count >= MINT_MAX_PER_DAY) {
    throw failure("mint_throttle", "今日现签已达上限 " + MINT_MAX_PER_DAY + " 次，本轮跳过，次日自动恢复，模板无需重抓。");
  }

  const prevLastTs = ms.lastTs;
  const prevCount = ms.count;
  ms.count += 1;
  ms.lastTs = nowSec;
  saveState(state);

  const native = account.native;
  const url = native.url || MINT_URL;
  const path = url.slice("https://client.app.coc.10086.cn".length);
  const plain = native.plain;
  const tpl = account.tpl;
  let lastReason = "通信网关未返回有效会话";

  for (let attempt = 0; attempt <= MINT_RETRY_DELAYS.length; attempt += 1) {
    if (attempt > 0) {
      const waitMs = MINT_RETRY_DELAYS[attempt - 1];
      if (deadline - Date.now() < waitMs + 2500) break;
      console.log("[中国移动7日打卡] App网关现签瞬时重试（第 " + (attempt + 1) + " 次）");
      await sleep(waitMs);
    }

    guardAccount(account);
    ms.lastTs = Math.floor(Date.now() / 1000);
    const ts = String(Date.now());
    const nonce = String(10000000 + Math.floor(Math.random() * 90000000));
    const encBody = aesEncrypt(plain, REQ_KEY, REQ_IV);
    const xToken = aesEncrypt(tpl.xk + "_" + path + "_" + ts + "_" + nonce, TOK_KEY, TOK_IV);
    const xs = md5(url + "_" + plain + "_Leadeon/SecurityOrganization");
    const jsid = randomUuid();
    const xSign = md5(xToken + "_" + ts + "_" + nonce + "_" + jsid);
    const headers = {
      "Content-Type": "application/Json",
      Accept: "*/*",
      "x-qen": "14",
      xs: xs,
      "x-sign": xSign,
      "x-nonce": nonce,
      "x-time": ts,
      "x-token": xToken,
      "User-Agent": native.userAgent || MINT_UA,
      Cookie: "JSESSIONID=" + jsid + "; UID=mhrz" + randomHex(16) + "; Comment=SessionServer-unity"
    };

    let res;
    try {
      res = await timedFetch(url, "POST", headers, encBody, true);
    } catch (error) {
      if (error.kind === "protocol" || error.kind === "budget") {
        ms.count = prevCount;
        ms.lastTs = prevLastTs;
        saveState(state);
        throw error;
      }
      lastReason = "网络连接异常";
      continue;
    }

    let retCode = "";
    const parsedPlain = parseObject(res.body);
    if (parsedPlain) {
      retCode = String(parsedPlain.retCode || "");
    } else {
      const b64 = res.body.replace(/[^A-Za-z0-9+/=]/g, "");
      if (b64) {
        try {
          const dec = parseObject(aesDecrypt(b64, RESP_KEY, REQ_IV));
          if (dec) retCode = String(dec.retCode || "");
        } catch (_) { /* 解不开时靠 Set-Cookie 判断 */ }
      }
    }

    if (retCode && retCode !== "000000") {
      const silenceSec = MINT_RISK_SILENCE_SEC[retCode];
      if (silenceSec) {
        ms.blockedUntil = Math.floor(Date.now() / 1000) + silenceSec;
        ms.blockedCode = retCode;
        saveState(state);
        throw failure("mint_throttle", "现签触发限频（retCode=" + safeCode(retCode) + "），已静默 " + Math.round(silenceSec / 60) + " 分钟；模板无需重抓。");
      }
      if (MINT_CLOSED_CODES[retCode]) {
        throw failure("external", "一键登录通道临时不可用（retCode=" + safeCode(retCode) + "），请先在手机中国移动 App 正常打开登录一次，模板无需重抓。");
      }
      if (MINT_NETWORK_CODES[retCode]) {
        throw failure("external", "运营商网络/设备绑定拒绝（retCode=" + safeCode(retCode) + "），请切换手机蜂窝网络后重试，模板无需重抓。");
      }
      if (retCode === "420000") {
        throw failure("auth", "服务端提示其它设备会话占用（retCode=420000），请在本机中国移动 App 重新登录后重抓冷启动模板。");
      }
      throw failure("auth", "现签被服务端拒绝（retCode=" + safeCode(retCode) + "），请在中国移动 App 重新登录后重抓冷启动模板。");
    }

    const uid = extractUid(header(res.headers, "set-cookie"));
    if (uid) {
      const slot = uidSlot(state, account.fp);
      slot.uid = uid;
      slot.updatedAt = Date.now();
      slot.failedHash = "";
      saveState(state);
      console.log("[中国移动7日打卡] App网关现签成功（今日第 " + ms.count + " 次）");
      return uid;
    }

    lastReason = "HTTP " + (res.statusCode || "未知") + (retCode ? " retCode=" + safeCode(retCode) : "");
  }

  ms.count = prevCount;
  ms.lastTs = prevLastTs;
  saveState(state);
  throw failure("external", "通信网关瞬时不可用（" + lastReason + "），已回滚本次现签额度，下一轮会自动重试，模板无需重抓。");
}

function buildLoginCheckPayload(uid) {
  const aesKey = randomHex(8);
  const cocEnContent = aesEcbEncrypt(JSON.stringify({ uid: uid, verifyType: LOGIN_VERIFY_TYPE }), aesKey);
  const cocAurora = rsaEncrypt(LOGIN_PUB_KEY, aesKey);
  return { aesKey: aesKey, cocEnContent: cocEnContent, cocAurora: cocAurora };
}

async function exchangeUidForToken(account, uid) {
  const payload = buildLoginCheckPayload(uid);
  const res = await cocPost(null, LOGIN_PATH, { cocEnContent: payload.cocEnContent }, {
    "coc-en-version": LOGIN_EN_VERSION,
    "coc-aurora": payload.cocAurora,
    "coc-aurora-v": "2"
  });
  const code = String(res.json.code === undefined || res.json.code === null ? "" : res.json.code).trim();
  if (code !== "0") {
    throw failure("auth", "换票登录被拒（code=" + safeCode(code) + "），请在中国移动 App 重新登录后重抓冷启动模板。");
  }
  const data = isObject(res.json.data) ? res.json.data : {};
  const token = (typeof data.token === "string" && data.token.trim()) || extractUserToken(header(res.headers, "set-cookie"));
  if (!token || /[\r\n\s;]/.test(token)) {
    throw failure("auth", "换票接口未下发 User-Token，请稍后重试或重抓冷启动模板。");
  }
  const tplProv = account.tpl && account.tpl.prov !== undefined ? String(account.tpl.prov) : "";
  const provinceCode = typeof data.provinceCode === "string" && data.provinceCode
    ? data.provinceCode
    : (/^\d{2,5}$/.test(tplProv) ? tplProv : "");
  const cityCode = typeof data.cityCode === "string" ? data.cityCode : "";
  return { token: token, provinceCode: provinceCode, cityCode: cityCode };
}

async function acquireSession(account, state, day, forceMint) {
  guardAccount(account);
  if (!forceMint) {
    const cached = cachedSession(state, account.fp);
    if (cached) {
      console.log("[中国移动7日打卡] 复用本机缓存会话");
      return { session: cached, fromCache: true };
    }
    const reusableUid = candidateReusableUid(account, state);
    if (reusableUid) {
      try {
        console.log("[中国移动7日打卡] 尝试使用已有 UID 换取活动会话");
        const exchanged = await exchangeUidForToken(account, reusableUid);
        storeSession(state, account.fp, exchanged);
        return { session: exchanged, fromCache: false };
      } catch (error) {
        if (error.kind !== "auth") throw error;
        const slot = uidSlot(state, account.fp);
        slot.failedHash = md5(reusableUid).slice(0, 12);
        saveState(state);
        console.log("[中国移动7日打卡] 已有 UID 换票未通过，改为 App 网关现签");
      }
    }
  }
  const freshUid = await mintAppSession(account, state, day);
  const freshSession = await exchangeUidForToken(account, freshUid);
  storeSession(state, account.fp, freshSession);
  return { session: freshSession, fromCache: false };
}

/* ------------------------------------------------------------------ */
/* [2]-[6] 活动业务：网龄分流 → 打卡状态 → 明文打卡 → 复核 → 分享与抽奖   */
/* ------------------------------------------------------------------ */

async function queryGrowth(session) {
  const res = await cocPost(session, GROWTH_PATH, {
    touchCode: TOUCH_CODE,
    provinceCode: session.provinceCode || ""
  });
  const code = String(res.json.code === undefined || res.json.code === null ? "" : res.json.code).trim();
  const kind = classifyApiCode(code);
  if (kind === "cred") throw failure("auth", "查询网龄等级鉴权失败（code=" + safeCode(code) + "）。");
  if (code !== "0") throw failure("business", "查询网龄等级失败（code=" + safeCode(code) + "）。");
  const data = isObject(res.json.data) ? res.json.data : {};
  return { level: safeLevel(data.level) };
}

async function queryClockIn(session, activityId) {
  const res = await cocPost(session, CLOCKIN_QUERY_PATH, { activityId: activityId });
  const code = String(res.json.code === undefined || res.json.code === null ? "" : res.json.code).trim();
  const kind = classifyApiCode(code);
  if (kind === "cred") throw failure("auth", "查询打卡状态鉴权失败（code=" + safeCode(code) + "）。");
  if (code !== "0") throw failure("business", "查询打卡状态失败（code=" + safeCode(code) + "）。");
  const data = isObject(res.json.data) ? res.json.data : {};
  if (!Array.isArray(data.clockInDateList)) {
    throw failure("protocol", "打卡状态结构已变化（缺少 clockInDateList），本次不提交打卡。");
  }
  const list = data.clockInDateList.map(function (item) {
    return String(item === undefined || item === null ? "" : item).trim();
  }).filter(Boolean);
  return { list: list, days: Math.min(list.length, WEEK_TARGET_DAYS) };
}

function buildClockInBody(activityId) {
  return {
    activityId: activityId,
    touchCode: TOUCH_CODE,
    jsonExtParam: JSON.stringify({ touchCode: TOUCH_CODE })
  };
}

async function submitClockIn(session, activityId) {
  const res = await cocPost(session, TEMPLATE_PRIZE_PATH, buildClockInBody(activityId));
  const code = String(res.json.code === undefined || res.json.code === null ? "" : res.json.code).trim();
  const kind = classifyApiCode(code);
  console.log("[中国移动7日打卡] 提交打卡返回 code=" + safeCode(code));
  if (kind === "bug") {
    throw failure("protocol", "打卡接口返回异常（code=" + safeCode(code) + "），请稍后重试或检查活动更新。");
  }
  if (kind === "cred") throw failure("auth", "提交打卡鉴权失败（code=" + safeCode(code) + "）。");
  if (kind === "external") throw failure("external", "活动太火爆，打卡被限流（code=" + safeCode(code) + "），下一轮会自动重试。");
  return { code: code, kind: classifyClockInCode(code) };
}

function clockInFailureMessage(attempt, submitError) {
  if (submitError) {
    if (submitError.kind === "network" || submitError.kind === "server" || submitError.kind === "budget") {
      return "提交打卡请求未获明确回执，复核仍显示未打卡；请在 App 核对，本次不重发。";
    }
    return submitError.message;
  }
  const code = safeCode(attempt && attempt.code);
  if (attempt && CODE_NOT_ELIGIBLE[String(attempt.code || "")]) {
    return "打卡被拒（code=" + code + "）：不符合当前网龄档位参与条件，请在 App 核对网龄等级。";
  }
  if (attempt && attempt.kind === "done") {
    return "打卡提示当日已签到（code=" + code + "），但复核仍未看到今日记录，请在 App 核对。";
  }
  return "打卡未生效（code=" + code + "），服务端仍显示今日未打卡。";
}

async function queryDrawNum(session) {
  const res = await cocPost(session, DRAW_NUM_PATH, { activityId: ACT_DRAW });
  const code = String(res.json.code === undefined || res.json.code === null ? "" : res.json.code).trim();
  const kind = classifyApiCode(code);
  if (kind === "cred") throw failure("auth", "查询抽奖次数鉴权失败（code=" + safeCode(code) + "）。");
  if (code !== "0") throw failure("business", "查询抽奖次数失败（code=" + safeCode(code) + "）。");
  const data = isObject(res.json.data) ? res.json.data : {};
  const remain = numOrNull(data.dayRemainNum);
  if (remain === null) throw failure("protocol", "抽奖次数结构已变化（缺少 dayRemainNum）。");
  const rawShare = data.shareTaskDone;
  const shareTaskDone = rawShare === true || rawShare === "true"
    ? true
    : (rawShare === false || rawShare === "false" ? false : null);
  return { remain: remain, shareTaskDone: shareTaskDone };
}

async function completeShareTask(session) {
  const res = await cocPost(session, TASK_PATH, {
    activityId: ACT_DRAW,
    taskId: SHARE_TASK_ID,
    extParam: { touchCode: TOUCH_CODE }
  });
  const code = String(res.json.code === undefined || res.json.code === null ? "" : res.json.code).trim();
  if (classifyApiCode(code) === "cred") throw failure("auth", "分享任务鉴权失败（code=" + safeCode(code) + "）。");
  return { ok: code === "0", code: code };
}

async function queryOrders(session, activityIds) {
  const res = await cocPost(session, ORDER_LIST_PATH, { activityIds: activityIds });
  const code = String(res.json.code === undefined || res.json.code === null ? "" : res.json.code).trim();
  const kind = classifyApiCode(code);
  if (kind === "cred") throw failure("auth", "查询奖品订单鉴权失败（code=" + safeCode(code) + "）。");
  if (code !== "0") throw failure("business", "查询奖品订单失败（code=" + safeCode(code) + "）。");
  const data = isObject(res.json.data) ? res.json.data : {};
  const dto = isObject(data.activityOrderDTO) ? data.activityOrderDTO : {};
  const items = [];
  Object.keys(dto).forEach(function (actId) {
    const list = Array.isArray(dto[actId]) ? dto[actId] : [];
    list.forEach(function (item) {
      if (!isObject(item)) return;
      items.push({
        activityId: actId,
        skuCode: typeof item.skuCode === "string" ? item.skuCode : String(item.skuCode || ""),
        skuName: safePrizeName(item.skuName)
      });
    });
  });
  const total = numOrNull(data.total);
  return { total: total === null ? items.length : total, items: items };
}

function describePrizes(prizes, orders) {
  if (!Array.isArray(prizes) || prizes.length === 0) return "无";
  const orderList = orders && Array.isArray(orders.items) ? orders.items : [];
  const counts = {};
  const names = [];
  prizes.forEach(function (p) {
    let label = "";
    if (isNoPrize(p.skuCode)) {
      label = "谢谢惠顾";
    } else if (p.skuName) {
      label = p.skuName;
    } else {
      const matched = orderList.find(function (o) { return o.skuCode && o.skuCode === p.skuCode && o.skuName; });
      label = matched ? matched.skuName : "奖品(" + safeCode(p.skuCode) + ")";
    }
    if (!counts[label]) {
      counts[label] = 0;
      names.push(label);
    }
    counts[label] += 1;
  });
  return names.map(function (name) { return counts[name] > 1 ? name + " ×" + counts[name] : name; }).join("、");
}

async function runDraws(account, session, day) {
  const warnings = [];
  let info = await queryDrawNum(session);
  let remain = info.remain;

  if (info.shareTaskDone === false && deadline - Date.now() > 4000 && today() === day) {
    guardAccount(account);
    try {
      const share = await completeShareTask(session);
      if (share.ok) {
        const afterShare = await queryDrawNum(session);
        console.log("[中国移动7日打卡] 分享任务完成，剩余抽奖次数 " + remain + " → " + afterShare.remain);
        remain = afterShare.remain;
      } else {
        warnings.push("分享任务未完成（code=" + safeCode(share.code) + "），按现有次数抽奖。");
      }
    } catch (error) {
      if (error.kind === "auth") throw error;
      warnings.push("分享任务请求失败，按现有次数抽奖。");
    }
  }

  const count = decideDrawCount(remain, DAILY_DRAW_LIMIT);
  const prizes = [];
  let done = count === 0;

  for (let i = 0; i < count; i += 1) {
    if (today() !== day) {
      warnings.push("抽奖期间跨越北京时间零点，已停止后续抽奖。");
      done = false;
      break;
    }
    if (deadline - Date.now() < 2500) {
      warnings.push("剩余时间不足，未完成全部抽奖，下一轮将自动补抽。");
      done = false;
      break;
    }
    if (i > 0) await sleep(DRAW_GAP_MS);
    guardAccount(account);
    const res = await cocPost(session, TEMPLATE_PRIZE_PATH, {
      activityId: ACT_DRAW,
      touchCode: TOUCH_CODE
    });
    const code = String(res.json.code === undefined || res.json.code === null ? "" : res.json.code).trim();
    const kind = classifyApiCode(code);
    if (code === "0") {
      const data = isObject(res.json.data) ? res.json.data : {};
      prizes.push({
        skuCode: typeof data.skuCode === "string" ? data.skuCode : String(data.skuCode || ""),
        skuName: safePrizeName(data.skuName)
      });
      continue;
    }
    if (kind === "cred") throw failure("auth", "抽奖鉴权失败（code=" + safeCode(code) + "）。");
    if (kind === "done") {
      done = true;
      break;
    }
    if (kind === "external") {
      throw failure("external", "抽奖活动太火爆被限流（code=" + safeCode(code) + "），下一轮会自动补抽。");
    }
    throw failure("business", "抽奖失败（code=" + safeCode(code) + "）。");
  }

  if (count > 0 && prizes.length === count) done = true;
  return { remain: remain, count: count, prizes: prizes, done: done, warnings: warnings };
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function runTask() {
  deadline = Date.now() + BUDGET_MS;
  const day = today();
  const clockInEnabled = prefEnabled("cmcc_qd7_clockin", true);
  const drawEnabled = prefEnabled("cmcc_qd7_draw", true);
  const skipIfDone = prefEnabled("cmcc_qd7_skip_if_done", true);

  const account = loadAccount();
  const state = loadState(day);
  const entry = accountEntry(state, account.fp, day);

  if (skipIfDone && isDayComplete(entry, day, drawEnabled)) {
    console.log("[中国移动7日打卡] 今日(" + day + ")打卡与抽奖均已完成，本轮零请求静默跳过。");
    return;
  }

  let acquired = await acquireSession(account, state, day, false);
  let session = acquired.session;
  let fromCache = acquired.fromCache;

  async function queryInitialState() {
    let level = "";
    let levelNote = "";
    let activityId = ACT_NON_V45;
    try {
      const growth = await queryGrowth(session);
      level = growth.level;
      activityId = pickActivityId(level);
    } catch (error) {
      if (error.kind === "auth" || error.kind === "network" || error.kind === "budget") throw error;
      levelNote = "网龄等级未取到，按 V0-V3 活动处理。";
    }
    const before = await queryClockIn(session, activityId);
    return { level: level, levelNote: levelNote, activityId: activityId, before: before };
  }

  let initial;
  try {
    initial = await queryInitialState();
  } catch (error) {
    if (!fromCache || error.kind !== "auth") throw error;
    clearSession(state, account.fp);
    acquired = await acquireSession(account, state, day, true);
    session = acquired.session;
    fromCache = false;
    initial = await queryInitialState();
  }

  const lines = [];
  if (initial.level) lines.push("网龄等级：" + initial.level);
  if (initial.levelNote) lines.push(initial.levelNote);

  let signed = isSignedToday(initial.before.list, day);
  let signedDays = initial.before.days;
  let skippedClockIn = false;
  let unverified = false;
  let clockInTitle = "";
  let clockInFailed = false;
  let clockInExternal = false;

  if (signed) {
    clockInTitle = "今日已打卡 ✅（第 " + signedDays + "/" + WEEK_TARGET_DAYS + " 天）";
    lines.push("打卡状态：今日已打卡（第 " + signedDays + "/" + WEEK_TARGET_DAYS + " 天），跳过重复提交。");
  } else if (!clockInEnabled) {
    skippedClockIn = true;
    clockInTitle = "已跳过打卡";
    lines.push("打卡状态：已按 cmcc_qd7_clockin=false 跳过打卡。");
  } else {
    guardAccount(account);
    if (today() !== day) throw failure("day", "任务已跨越北京时间零点，请重新运行确认新一天状态。");
    if (deadline - Date.now() < REQUEST_MS + 2000) {
      throw failure("budget", "剩余时间不足以完成打卡与复核，请稍后手动运行。");
    }

    let attempt = null;
    let submitError = null;
    try {
      attempt = await submitClockIn(session, initial.activityId);
    } catch (error) {
      if (error.kind === "auth") throw error;
      if (error.kind === "external") {
        clockInExternal = true;
        clockInTitle = "打卡被限流";
        lines.push("打卡状态：" + error.message);
      } else {
        submitError = error;
      }
    }

    if (!clockInExternal) {
      let verify = null;
      let verifyError = null;
      try {
        verify = await queryClockIn(session, initial.activityId);
      } catch (error) {
        if (error.kind === "auth") throw error;
        verifyError = error;
      }

      if (today() !== day) {
        unverified = true;
        clockInTitle = "打卡结果待确认";
        lines.push("打卡状态：任务跨越北京时间零点，请在 App 核对两个日期的打卡记录。");
      } else if (verifyError) {
        unverified = true;
        clockInTitle = "打卡结果待确认";
        lines.push("打卡状态：打卡请求已发出，但复核查询未完成，下一轮自动复核，本次不重发。");
      } else if (isSignedToday(verify.list, day)) {
        signed = true;
        signedDays = verify.days;
        clockInTitle = "打卡成功 ✅（第 " + signedDays + "/" + WEEK_TARGET_DAYS + " 天）";
        lines.push("打卡状态：今日打卡成功（第 " + signedDays + "/" + WEEK_TARGET_DAYS + " 天）。");
        if (attempt && attempt.kind === "ok") {
          lines.push("打卡奖励：已随打卡下发，到账以 App 为准。");
        }
      } else {
        clockInFailed = true;
        clockInTitle = submitError && (submitError.kind === "network" || submitError.kind === "server" || submitError.kind === "budget")
          ? "打卡结果待确认"
          : "打卡未完成";
        lines.push("打卡状态：" + clockInFailureMessage(attempt, submitError));
      }
    }
  }

  if (signed) {
    entry.signed = true;
    entry.signedDays = signedDays;
    entry.checkedAt = Date.now();
    saveState(state);
  }

  let drawDone = !drawEnabled;
  let drawFailed = false;
  let drawExternal = false;

  if (!clockInFailed && !clockInExternal) {
    if (!drawEnabled) {
      lines.push("抽奖状态：已按 cmcc_qd7_draw=false 跳过抽奖。");
    } else if (deadline - Date.now() < 2500) {
      drawFailed = true;
      lines.push("抽奖状态：任务剩余时间不足，下一轮自动补抽。");
    } else {
      try {
        const drawResult = await runDraws(account, session, day);
        drawDone = drawResult.done;
        if (drawResult.prizes.length > 0) {
          entry.drawn = (Number(entry.drawn) || 0) + drawResult.prizes.length;
        }
        if (drawDone) entry.drawDone = true;
        entry.checkedAt = Date.now();
        saveState(state);

        let orders = null;
        if (deadline - Date.now() >= 2500) {
          try { orders = await queryOrders(session, [initial.activityId, ACT_DRAW]); }
          catch (_) { /* 奖品列表查询失败不覆盖已确认结果 */ }
        }

        if (drawResult.count === 0) {
          lines.push("抽奖结果：今日剩余 0 次，已抽完。");
        } else {
          lines.push("抽奖结果：已抽 " + drawResult.prizes.length + " 次（" + describePrizes(drawResult.prizes, orders) + "）。");
        }
        if (orders) {
          const wins = orders.items.filter(function (o) { return !isNoPrize(o.skuCode); }).length;
          lines.push("我的奖品：累计 " + orders.total + " 件（其中中奖 " + wins + " 件）。");
        }
        drawResult.warnings.forEach(function (w) { lines.push("提示：" + w); });
      } catch (error) {
        if (error.kind === "auth") throw error;
        if (error.kind === "external" || error.kind === "network") {
          drawExternal = true;
          lines.push("抽奖状态：" + error.message);
        } else {
          drawFailed = true;
          lines.push("抽奖状态：" + error.message);
        }
      }
    }
  }

  if (unchanged(account)) {
    entry.checkedAt = Date.now();
    saveState(state);
  }

  let subtitle = clockInTitle || "执行完成";
  if ((signed || skippedClockIn) && (drawFailed || drawExternal || (drawEnabled && !drawDone))) {
    subtitle = (signed ? "打卡已确认" : "已跳过打卡") + "，抽奖未完成";
  }

  const openPage = unverified || clockInFailed || drawFailed || (drawEnabled && !drawDone && !clockInExternal);
  $notify(SCRIPT_NAME, subtitle, lines.join("\n"), openPage ? { "open-url": ACTIVITY_URL } : undefined);
}

/* ------------------------------------------------------------------ */
/* 纯 JS 密码学原语：UTF-8、Base64、AES-128-CBC/ECB、RSA PKCS#1、MD5     */
/* ------------------------------------------------------------------ */

function utf8(text) {
  const encoded = encodeURIComponent(String(text));
  const out = [];
  for (let i = 0; i < encoded.length; i += 1) {
    if (encoded[i] === "%") {
      out.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(encoded.charCodeAt(i));
    }
  }
  return out;
}

function fromUtf8(bytes) {
  return decodeURIComponent(bytes.map(function (b) {
    return "%" + ("0" + (b & 255).toString(16)).slice(-2);
  }).join(""));
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += B64[(n >>> 18) & 63] +
      B64[(n >>> 12) & 63] +
      (i + 1 < bytes.length ? B64[(n >>> 6) & 63] : "=") +
      (i + 2 < bytes.length ? B64[n & 63] : "=");
  }
  return out;
}

function unbase64(text) {
  if (!text || text.length % 4 || !/^(?:[a-z0-9+/]{4})*(?:[a-z0-9+/]{2}==|[a-z0-9+/]{3}=)?$/i.test(text)) {
    throw new Error("Invalid base64");
  }
  const out = [];
  for (let i = 0; i < text.length; i += 4) {
    const n = (B64.indexOf(text[i]) << 18) |
      (B64.indexOf(text[i + 1]) << 12) |
      ((text[i + 2] === "=" ? 0 : B64.indexOf(text[i + 2])) << 6) |
      (text[i + 3] === "=" ? 0 : B64.indexOf(text[i + 3]));
    out.push((n >>> 16) & 255);
    if (text[i + 2] !== "=") out.push((n >>> 8) & 255);
    if (text[i + 3] !== "=") out.push(n & 255);
  }
  return out;
}

function gf(a, b) {
  let out = 0;
  for (let i = 0; i < 8; i += 1) {
    if (b & 1) out ^= a;
    a = ((a << 1) ^ (a & 128 ? 0x11b : 0)) & 255;
    b >>>= 1;
  }
  return out;
}

const SBOX = [];
const INVBOX = [];
for (let b = 0; b < 256; b += 1) {
  let inverse = 0;
  if (b) {
    inverse = 1;
    for (let k = 0; k < 254; k += 1) inverse = gf(inverse, b);
  }
  let s = inverse ^ 0x63;
  for (let shift = 1; shift <= 4; shift += 1) s ^= ((inverse << shift) | (inverse >>> (8 - shift))) & 255;
  SBOX[b] = s;
  INVBOX[s] = b;
}

function aesKeys(key) {
  const keys = utf8(key);
  if (keys.length !== 16) throw new Error("Invalid AES key");
  let rcon = 1;
  while (keys.length < 176) {
    let word = keys.slice(-4);
    if (keys.length % 16 === 0) {
      word.push(word.shift());
      word = word.map(function (b) { return SBOX[b]; });
      word[0] ^= rcon;
      rcon = gf(rcon, 2);
    }
    for (let i = 0; i < 4; i += 1) keys.push(keys[keys.length - 16] ^ word[i]);
  }
  return keys;
}

function aesBlock(block, keys, decrypt) {
  let state = block.slice();
  function add(round) { for (let i = 0; i < 16; i += 1) state[i] ^= keys[round * 16 + i]; }
  function shift(inverse) {
    const old = state.slice();
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        state[row + 4 * col] = old[row + 4 * ((col + (inverse ? 4 - row : row)) % 4)];
      }
    }
  }
  function mix(inverse) {
    const first = inverse ? [14, 11, 13, 9] : [2, 3, 1, 1];
    for (let c = 0; c < 16; c += 4) {
      const old = state.slice(c, c + 4);
      for (let r = 0; r < 4; r += 1) {
        state[c + r] = 0;
        for (let k = 0; k < 4; k += 1) state[c + r] ^= gf(old[k], first[(k - r + 4) % 4]);
      }
    }
  }
  add(decrypt ? 10 : 0);
  for (let step = 1; step <= 10; step += 1) {
    if (decrypt) {
      shift(true);
      state = state.map(function (b) { return INVBOX[b]; });
      add(10 - step);
      if (step < 10) mix(true);
    } else {
      state = state.map(function (b) { return SBOX[b]; });
      shift(false);
      if (step < 10) mix(false);
      add(step);
    }
  }
  return state;
}

function aesEncrypt(plain, key, iv) {
  const bytes = utf8(plain);
  const keys = aesKeys(key);
  let previous = utf8(iv);
  if (previous.length !== 16) throw new Error("Invalid AES IV");
  const padding = 16 - (bytes.length % 16);
  for (let i = 0; i < padding; i += 1) bytes.push(padding);
  const result = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const block = bytes.slice(offset, offset + 16).map(function (b, idx) { return b ^ previous[idx]; });
    previous = aesBlock(block, keys, false);
    Array.prototype.push.apply(result, previous);
  }
  return base64(result);
}

function aesDecrypt(ciphertext, key, iv) {
  const bytes = unbase64(ciphertext);
  const keys = aesKeys(key);
  const ivBytes = utf8(iv);
  if (!bytes.length || bytes.length % 16 || ivBytes.length !== 16) throw new Error("Invalid AES input");
  let previous = ivBytes;
  const result = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const block = bytes.slice(offset, offset + 16);
    const plain = aesBlock(block, keys, true).map(function (b, idx) { return b ^ previous[idx]; });
    Array.prototype.push.apply(result, plain);
    previous = block;
  }
  const pad = result[result.length - 1];
  if (pad < 1 || pad > 16 || result.slice(-pad).some(function (b) { return b !== pad; })) {
    throw new Error("Invalid PKCS7");
  }
  return fromUtf8(result.slice(0, -pad));
}

function aesEcbEncrypt(plain, key) {
  const bytes = utf8(plain);
  const keys = aesKeys(key);
  const padding = 16 - (bytes.length % 16);
  for (let i = 0; i < padding; i += 1) bytes.push(padding);
  const result = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const block = aesBlock(bytes.slice(offset, offset + 16), keys, false);
    Array.prototype.push.apply(result, block);
  }
  return base64(result);
}

function aesEcbDecrypt(ciphertext, key) {
  const bytes = unbase64(ciphertext);
  const keys = aesKeys(key);
  if (!bytes.length || bytes.length % 16) throw new Error("Invalid AES input");
  const result = [];
  for (let offset = 0; offset < bytes.length; offset += 16) {
    const plain = aesBlock(bytes.slice(offset, offset + 16), keys, true);
    Array.prototype.push.apply(result, plain);
  }
  const pad = result[result.length - 1];
  if (pad < 1 || pad > 16 || result.slice(-pad).some(function (b) { return b !== pad; })) {
    throw new Error("Invalid PKCS7");
  }
  return fromUtf8(result.slice(0, -pad));
}

function readDerNode(bytes, offset) {
  if (offset + 2 > bytes.length) throw new Error("Invalid DER");
  const tag = bytes[offset];
  let pos = offset + 1;
  let len = bytes[pos];
  pos += 1;
  if (len & 0x80) {
    const count = len & 0x7f;
    if (count < 1 || count > 4 || pos + count > bytes.length) throw new Error("Invalid DER length");
    len = 0;
    for (let i = 0; i < count; i += 1) {
      len = (len << 8) | bytes[pos];
      pos += 1;
    }
  }
  if (pos + len > bytes.length) throw new Error("DER overflow");
  return { tag: tag, start: pos, end: pos + len, next: pos + len };
}

function stripLeadingZero(bytes) {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i += 1;
  return bytes.slice(i);
}

function bytesToBigInt(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16);
  }
  return hex ? BigInt("0x" + hex) : BigInt(0);
}

function parseRsaSpki(spkiBase64) {
  const der = unbase64(spkiBase64);
  const root = readDerNode(der, 0);
  if (root.tag !== 0x30) throw new Error("Expected SPKI SEQUENCE");
  const algSeq = readDerNode(der, root.start);
  if (algSeq.tag !== 0x30) throw new Error("Expected AlgorithmIdentifier");
  const bitStr = readDerNode(der, algSeq.next);
  if (bitStr.tag !== 0x03 || bitStr.start >= bitStr.end || der[bitStr.start] !== 0x00) {
    throw new Error("Expected BIT STRING");
  }
  const keySeq = readDerNode(der, bitStr.start + 1);
  if (keySeq.tag !== 0x30) throw new Error("Expected RSAPublicKey SEQUENCE");
  const nNode = readDerNode(der, keySeq.start);
  const eNode = readDerNode(der, nNode.next);
  if (nNode.tag !== 0x02 || eNode.tag !== 0x02) throw new Error("Expected RSA INTEGER");
  const nBytes = stripLeadingZero(der.slice(nNode.start, nNode.end));
  const eBytes = stripLeadingZero(der.slice(eNode.start, eNode.end));
  return { n: bytesToBigInt(nBytes), e: bytesToBigInt(eBytes), size: nBytes.length };
}

function modPow(base, exp, mod) {
  const zero = BigInt(0);
  const one = BigInt(1);
  let result = one;
  let b = base % mod;
  let e = exp;
  while (e > zero) {
    if ((e & one) === one) result = (result * b) % mod;
    e >>= one;
    b = (b * b) % mod;
  }
  return result;
}

function rsaEncrypt(spkiBase64, plain) {
  const pub = parseRsaSpki(spkiBase64);
  const msg = utf8(plain);
  if (msg.length > pub.size - 11) throw new Error("RSA plaintext too long");
  const psLen = pub.size - msg.length - 3;
  const em = [0x00, 0x02];
  while (em.length < 2 + psLen) {
    const chunk = randomBytes(Math.max(8, 2 + psLen - em.length));
    for (let i = 0; i < chunk.length && em.length < 2 + psLen; i += 1) {
      if (chunk[i] !== 0) em.push(chunk[i]);
    }
  }
  em.push(0x00);
  Array.prototype.push.apply(em, msg);

  const cipherInt = modPow(bytesToBigInt(em), pub.e, pub.n);
  let hex = cipherInt.toString(16);
  const targetLen = pub.size * 2;
  if (hex.length > targetLen) throw new Error("RSA output overflow");
  while (hex.length < targetLen) hex = "0" + hex;
  const out = [];
  for (let i = 0; i < targetLen; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return base64(out);
}

function md5(text) {
  const bytes = utf8(text);
  const bitLength = bytes.length * 8;
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i += 1) bytes.push(Math.floor(bitLength / Math.pow(256, i)) & 255);
  const shifts = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]];
  const accum = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let offset = 0; offset < bytes.length; offset += 64) {
    const words = [];
    for (let i = 0; i < 16; i += 1) {
      words.push(bytes[offset + i * 4] | (bytes[offset + i * 4 + 1] << 8) | (bytes[offset + i * 4 + 2] << 16) | (bytes[offset + i * 4 + 3] << 24));
    }
    let a = accum[0], b = accum[1], c = accum[2], d = accum[3];
    for (let i = 0; i < 64; i += 1) {
      let f, index;
      if (i < 16) { f = (b & c) | (~b & d); index = i; }
      else if (i < 32) { f = (d & b) | (~d & c); index = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; index = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); index = (7 * i) % 16; }
      const sum = (a + f + words[index] + Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296)) | 0;
      const shift = shifts[Math.floor(i / 16)][i % 4];
      const next = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
      a = d; d = c; c = b; b = next;
    }
    [a, b, c, d].forEach(function (word, idx) { accum[idx] = (accum[idx] + word) | 0; });
  }
  return accum.map(function (word) {
    let out = "";
    for (let i = 0; i < 4; i += 1) out += ("0" + ((word >>> (8 * i)) & 255).toString(16)).slice(-2);
    return out;
  }).join("");
}

(async function () {
  console.log("[中国移动7日打卡] 脚本版本 " + SCRIPT_VERSION);
  try {
    if (typeof $request !== "undefined") capture();
    else await runTask();
  } catch (error) {
    if (error && error.kind === "capture") {
      console.log("[中国移动7日打卡] 已忽略抓取请求：" + error.message);
    } else if (typeof $request !== "undefined") {
      $notify(SCRIPT_NAME, "参数获取未完成", error && error.kind ? error.message : "抓取过程异常，原始数据未写入日志。");
    } else {
      const kind = error && error.kind;
      let subtitle = "任务未完成";
      if (kind === "auth") subtitle = "登录态已失效";
      else if (kind === "mint_throttle") subtitle = "现签限频静默";
      else if (kind === "external" || kind === "network" || kind === "server") subtitle = "外部通道或网络暂不可用";
      else if (kind === "config") subtitle = "尚未获取登录参数";
      $notify(
        SCRIPT_NAME,
        subtitle,
        kind ? error.message : "执行异常，请检查本机参数或反馈脚本版本；原始响应未写入日志。",
        kind === "protocol" || kind === "business" ? { "open-url": ACTIVITY_URL } : undefined
      );
    }
  } finally {
    finish();
  }
})();
