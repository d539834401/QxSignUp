/**
 * 江苏移动 App「每日签到（act2510）」全自动签到（Quantumult X）
 * Copyright (c) 2026 d539834401
 * Version: 20261204.2
 *
 * 基于 2026-12-04 中国移动 App 江苏移动 act2510 抓包协议独立实现（单文件自包含，无外部依赖）：
 *
 * 核心自动化机制：
 * 1. 一次抓取中国移动 App 冷启动 autoLogin 加密模板（也可只读复用 cmcc_qd7_signin.js / cmcc_signin.js 已保存模板）。
 * 2. 定时任务内建纯 JS AES-128-CBC / MD5：
 *    三层会话复用（江苏移动 nact 会话 20 分钟缓存 → App 网关会话 12 小时缓存直接调 getBigNetToken(sourceid=039014)
 *    → 仅在必要时触发受频控保护的 autoLogin 现签），再用 jtToken 调 jtTokenLogin 建立江苏移动活动会话。
 * 3. 先调用 initIndexPage 查询当日状态，未签时调用一次 doSign，随后再次调用 initIndexPage 复核
 *    isSignToday 作为唯一成功判据；提交超时/5xx 绝不盲目重发。
 * 4. 无需模拟签到后的“跳转微博”商业拉活流程（发奖在 doSign 返回时即已完成）。
 * 5. 签到确认后，自动处理以下免费权益：
 *    - 多天签到抽奖（isHasMulti → doSignMulti）与周末礼（isShowWeekendGift → getWeekendGift）；
 *    - 满签领奖（doGetAllPrize → doReceiveFullSign）：默认自动等到次月 2 日及以后领取，
 *      拿满最高 +188MB 额外加赠流量（避免当月无加赠或 1 日仅 +88MB / 0–12 点禁领）；
 *    - 限时挑战楼层只读进度查询（initChallengeFloor）。
 *
 * 可选本机持久化开关（$prefs）：
 * - cmcc_js_bonus=false                  关闭多天签到抽奖与周末礼自动领取
 * - cmcc_js_full_sign=false              关闭满签领奖自动查询与代领
 * - cmcc_js_full_sign_wait_bonus=false   关闭等待次月 2 日满额加赠策略（改为满足接口时间即领，避开 1 日 0–12 点）
 * - cmcc_js_skip_if_done=false           关闭当日已完成零请求静默跳过（强制重新查询）
 * - cmcc_js_mint_json=<JSON>             可选：直接填入冷启动明文模板 JSON（无需抓包）
 *
 * 适用范围：仅限江苏移动号码（模板省份码 prov=250），当前活动页截止至 2026-12-31。
 * 已通过离线模拟 QX 与密码学测试，尚未使用真实账号在 iPhone 上实机验证。
 */

const SCRIPT_NAME = "江苏移动签到";
const SCRIPT_VERSION = "20261204.2";

const PROFILE_KEY = "cmcc_js_profile_v1";
const SHARED_QD7_PROFILE_KEY = "cmcc_qd7_profile_v1";
const SHARED_CMCC_PROFILE_KEY = "cmcc_signin_profile_v1";
const MANUAL_MINT_KEY = "cmcc_js_mint_json";
const STATE_KEY = "cmcc_js_state_v1";

const GATEWAY_ORIGIN = "https://client.app.coc.10086.cn";
const MINT_URL = GATEWAY_ORIGIN + "/biz-orange/LN/uamonekeylogin/autoLogin";
const NATIVE_URL = /^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/LN\/(?:uamonekeylogin|uamrandcodelogin)\/autoLogin(?:\?[^#\s]*)?$/;
const BIGNET_PATH = "/leadeon-abilityopen-biz/BN/obtainToken/getBigNetToken";
const BIGNET_URL = GATEWAY_ORIGIN + BIGNET_PATH;
const BIG_NET_SOURCE_ID = "039014";

const JS_ORIGIN = "https://wap.js.10086.cn";
const ACTIVITY_URL = JS_ORIGIN + "/nact/resource/2510/html/index.html";
const ACTION_URL = JS_ORIGIN + "/nact/action.do";
const ACT_CODE = "2510";
const JS_PROVINCE_CODE = "250";

const MINT_UA = "ChinaMobile/12.5.8 (iPhone; iOS 27.0.1; Scale/3.00)";
const DEFAULT_APP_VERSION = "12.5.8";

const REQ_KEY = "tVkdaRWRY0ZkV1Vr";
const RESP_KEY = "RYV0hCV1lV25KYVJ";
const REQ_IV = "VjFSQ1ZtVkQxRTlQ";
const TOK_KEY = "bAIgvwAuA4tbDr9d";
const TOK_IV = "9791027341711819";

const BUDGET_MS = 50000;
const REQUEST_MS = 8000;
const NACT_SESSION_TTL_MS = 20 * 60 * 1000;
const APP_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MINT_MIN_INTERVAL_SEC = 600;
const MINT_MAX_PER_DAY = 3;
const MINT_RETRY_DELAYS = [2000, 4000];
const MINT_RISK_SILENCE_SEC = { "233031": 600, "214100": 7200, "214103": 86400 };
const MINT_CLOSED_CODES = { "213245": true };
const MINT_NETWORK_CODES = { "110001": true };

const SIGN_ALREADY_CODE = "-251010001";
const SIGN_BUSY_CODE = "-251010002";
const SYS_ERR_CODE = "-251000001";
const LOCK_ERR_CODE = "-251000002";
const SERVICE_STOP_CODE = "-2510150006";
const MULTI_EMPTY_CODE = "-251030001";
const MULTI_BUSY_CODE = "-251030002";
const FULL_SIGN_TIME_CODE = "-251040001";
const FULL_SIGN_EMPTY_CODE = "-251040002";
const FULL_SIGN_BUSY_CODES = { "-251040003": true, "-251040004": true, "-251040005": true };
const FULL_SIGN_MAX_CLAIMS = 5;
const WEEKEND_DONE_CODE = "-2510120004";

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

function beijingDateParts() {
  const d = new Date(Date.now() + 8 * 3600000);
  return {
    dayOfMonth: d.getUTCDate(),
    hour: d.getUTCHours()
  };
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

function boolFlag(value) {
  return value === true || value === "true" || value === 1 || value === "1";
}

function safeCode(code) {
  const c = String(code === undefined || code === null ? "" : code).trim();
  return /^-?[A-Za-z0-9_]{1,32}$/.test(c) ? c : "unknown";
}

function safeAwardName(name) {
  const clean = String(name || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\r\n\t\0]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  if (/1\d{10}|ssoid|yzsid|mhrz[0-9a-f]{8,}|jsessionid|cmtokenid|https?:\/\//i.test(clean)) {
    return "奖品";
  }
  return clean.length > 36 ? clean.slice(0, 36) + "…" : clean;
}

function sleep(ms) {
  return new Promise(function (resolve) {
    if (ms <= 0) { resolve(); return; }
    setTimeout(resolve, ms);
  });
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

function buildWebUserAgent(tpl) {
  const cv = tpl && typeof tpl.cv === "string" && /^[\d.]{1,24}$/.test(tpl.cv.trim())
    ? tpl.cv.trim()
    : DEFAULT_APP_VERSION;
  return "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview leadeon/" + cv + "/CMCCIT";
}

function buildMyWayToOpen(account) {
  const tpl = (account && account.tpl) || {};
  const seed = "js_act2510_fp:" + (tpl.cid || tpl.ctid || tpl.imei || (account && account.fp) || "default");
  const hash = md5(seed);
  // 与 act_main_20211122.js 中 BrowserFinger 变形规则保持一致：第 4 位插 a，第 8 位插 b
  return hash.slice(0, 4) + "a" + hash.slice(4, 8) + "b" + hash.slice(8);
}

function encodeForm(fields) {
  return Object.keys(fields).map(function (key) {
    const val = fields[key] === undefined || fields[key] === null ? "" : String(fields[key]);
    return encodeURIComponent(key) + "=" + encodeURIComponent(val);
  }).join("&");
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

function serializeCookieMap(map) {
  return Object.keys(map || {}).filter(function (k) {
    return !!map[k] && !/[\r\n;,\s]/.test(String(map[k]));
  }).map(function (k) {
    return k + "=" + map[k];
  }).join("; ");
}

function extractGatewaySession(rawSetCookie) {
  const list = Array.isArray(rawSetCookie) ? rawSetCookie : [rawSetCookie];
  const entries = list.map(function (v) { return cleanHeader(String(v || "").trim()); }).filter(Boolean);
  // 抓包实证：网关单行返回 "JSESSIONID=...; UID=...; Comment=SessionServer-unity; Path=/;HTTPOnly; ticketID=POD9; Secure"
  // 后续 getBigNetToken 的 Cookie 头与 t=MD5(Cookie原文) 使用该完整串
  for (let i = 0; i < entries.length; i += 1) {
    const line = entries[i];
    const jsMatch = line.match(/(?:^|;\s*)JSESSIONID=([^;\s,]+)/i);
    const uidMatch = line.match(/(?:^|;\s*)UID=(mhrz[0-9a-f]{8,})/i);
    if (jsMatch && uidMatch) {
      return { rawCookie: line, jsessionId: jsMatch[1], uid: uidMatch[1] };
    }
  }
  const cookies = cookieMap(entries);
  const jsessionId = String(cookies.JSESSIONID || "").trim();
  const uid = String(cookies.UID || "").trim();
  if (jsessionId && /^mhrz[0-9a-f]{8,}$/i.test(uid)) {
    const rawCookie = "JSESSIONID=" + jsessionId + "; UID=" + uid + "; Comment=SessionServer-unity";
    return { rawCookie: rawCookie, jsessionId: jsessionId, uid: uid };
  }
  return null;
}

function validTemplateObject(tpl) {
  return isObject(tpl) &&
    typeof tpl.tel === "string" && /^1\d{10}$/.test(tpl.tel) &&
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

/* ------------------------------------------------------------------ */
/* 凭据抓取与账户加载（支持本脚本抓包、手动模板、跨脚本只读复用）           */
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
    throw failure("capture", "冷启动模板缺少手机号、xk 或 reqBody.cellNum，尚未保存；请重新冷启动中国移动 App。");
  }

  const ua = cleanHeader(header($request.headers, "user-agent")) || MINT_UA;
  const cookie = cleanHeader(header($request.headers, "cookie"));
  const phone = tpl.tel;
  const fp = templateFingerprint(tpl, plain);
  const native = { url: url, plain: plain, userAgent: ua, cookie: cookie };

  const previous = parseObject($prefs.valueForKey(PROFILE_KEY) || "");
  const changed = !previous || previous.version !== 1 || previous.fp !== fp ||
    JSON.stringify(previous.native) !== JSON.stringify(native);

  const profile = { version: 1, fp: fp, phone: phone, native: native, updatedAt: Date.now() };
  if (!$prefs.setValueForKey(JSON.stringify(profile), PROFILE_KEY)) {
    throw failure("storage", "本机冷启动模板保存失败，请检查 QX 持久化存储后重试。");
  }

  console.log("[江苏移动签到] 已保存冷启动模板（fp=" + fp + "）");
  if (changed) {
    const state = loadState(today());
    let stateChanged = false;
    if (isObject(state.nactSessions) && state.nactSessions[fp]) {
      delete state.nactSessions[fp];
      stateChanged = true;
    }
    if (isObject(state.appSessions) && isObject(state.appSessions[fp]) && state.appSessions[fp].failedHash) {
      state.appSessions[fp].failedHash = "";
      stateChanged = true;
    }
    if (stateChanged) saveState(state);
    const prov = tpl.prov === undefined || tpl.prov === null ? "" : String(tpl.prov).trim();
    const provHint = prov && prov !== JS_PROVINCE_CODE
      ? "注意：当前模板省份码为 " + safeCode(prov) + "，本脚本仅适用于江苏移动（250）。"
      : "已保存冷启动自动换票模板，请关闭抓取规则并手动运行「江苏移动签到」测试。";
    $notify(SCRIPT_NAME, "参数获取完整 ✅", provHint);
  }
}

function loadManualMint() {
  const raw = String($prefs.valueForKey(MANUAL_MINT_KEY) || "").trim();
  if (!raw) return null;
  const parsed = parseObject(raw);
  if (!parsed) throw failure("config", "手动配置的 cmcc_js_mint_json 不是合法 JSON 对象，请检查格式。");
  const hasWrapper = isObject(parsed.mint);
  const tpl = hasWrapper ? parsed.mint : parsed;
  if (!validTemplateObject(tpl)) {
    throw failure("config", "手动配置的 cmcc_js_mint_json 缺少手机号(tel)、xk 或 reqBody.cellNum。");
  }
  const plain = hasWrapper ? JSON.stringify(tpl) : raw;
  return {
    source: "manual",
    sourceKey: MANUAL_MINT_KEY,
    snapshot: raw,
    fp: templateFingerprint(tpl, plain),
    phone: tpl.tel,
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
  const fp = typeof profile.fp === "string" && /^[0-9a-f]{12}$/i.test(profile.fp)
    ? profile.fp
    : templateFingerprint(tpl, profile.native.plain);
  return {
    source: sourceName,
    sourceKey: key,
    snapshot: raw,
    fp: fp,
    phone: tpl.tel,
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
    console.log("[江苏移动签到] 凭据来源：手动模板（fp=" + manual.fp + "）");
    return manual;
  }
  const own = loadFromProfileKey(PROFILE_KEY, "own");
  if (own) {
    console.log("[江苏移动签到] 凭据来源：本脚本冷启动模板（fp=" + own.fp + "）");
    return own;
  }
  const qd7 = loadFromProfileKey(SHARED_QD7_PROFILE_KEY, "shared_qd7");
  if (qd7) {
    console.log("[江苏移动签到] 凭据来源：复用中国移动7日打卡冷启动模板（fp=" + qd7.fp + "）");
    return qd7;
  }
  const cmcc = loadFromProfileKey(SHARED_CMCC_PROFILE_KEY, "shared_cmcc");
  if (cmcc) {
    console.log("[江苏移动签到] 凭据来源：复用中国移动签到冷启动模板（fp=" + cmcc.fp + "）");
    return cmcc;
  }
  throw failure("config", "尚未获取冷启动模板。请开启抓取规则后完全关闭并重新打开中国移动 App；若已配置其它中国移动签到脚本，请先完成冷启动抓包。");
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
/* 持久化状态管理（当日幂等 + 三层会话缓存 + 现签限频与风控静默窗口）        */
/* ------------------------------------------------------------------ */

function emptyState(day) {
  return { version: 1, day: day, accounts: {}, mint: {}, appSessions: {}, nactSessions: {} };
}

function loadState(day) {
  const parsed = parseObject($prefs.valueForKey(STATE_KEY) || "");
  if (!parsed || parsed.version !== 1) return emptyState(day);
  const mint = isObject(parsed.mint) ? parsed.mint : {};
  const appSessions = isObject(parsed.appSessions) ? parsed.appSessions : {};
  const nactSessions = isObject(parsed.nactSessions) ? parsed.nactSessions : {};
  if (parsed.day === day && isObject(parsed.accounts)) {
    return { version: 1, day: day, accounts: parsed.accounts, mint: mint, appSessions: appSessions, nactSessions: nactSessions };
  }
  return { version: 1, day: day, accounts: {}, mint: mint, appSessions: appSessions, nactSessions: nactSessions };
}

function saveState(state) {
  if (!$prefs.setValueForKey(JSON.stringify(state), STATE_KEY)) {
    console.log("[江苏移动签到] 状态保存失败");
    return false;
  }
  return true;
}

function accountEntry(state, fp, day) {
  if (!isObject(state.accounts)) state.accounts = {};
  let entry = state.accounts[fp];
  if (!isObject(entry) || entry.day !== day) {
    entry = state.accounts[fp] = { day: day, signed: false, bonusDone: false, fullSignDone: false, monthSignCnt: 0 };
  }
  return entry;
}

function isDayComplete(entry, day, bonusEnabled, fullSignEnabled) {
  if (!isObject(entry) || entry.day !== day || !entry.signed) return false;
  if (bonusEnabled && entry.bonusDone !== true) return false;
  if (fullSignEnabled && entry.fullSignDone !== true) return false;
  return true;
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

function appSessionSlot(state, fp) {
  if (!isObject(state.appSessions)) state.appSessions = {};
  if (!isObject(state.appSessions[fp])) {
    state.appSessions[fp] = { rawCookie: "", jsessionId: "", uid: "", updatedAt: 0, failedHash: "" };
  }
  return state.appSessions[fp];
}

function candidateAppSession(account, state) {
  const slot = appSessionSlot(state, account.fp);
  const now = Date.now();
  if (slot.rawCookie && slot.jsessionId && slot.uid &&
      now - Number(slot.updatedAt) >= 0 && now - Number(slot.updatedAt) < APP_SESSION_TTL_MS) {
    if (md5(slot.rawCookie).slice(0, 12) !== slot.failedHash) {
      return { rawCookie: slot.rawCookie, jsessionId: slot.jsessionId, uid: slot.uid };
    }
  }
  const fromNative = extractGatewaySession(account.native && account.native.cookie);
  if (fromNative && md5(fromNative.rawCookie).slice(0, 12) !== slot.failedHash) {
    return fromNative;
  }
  return null;
}

function storeAppSession(state, fp, gw) {
  const slot = appSessionSlot(state, fp);
  slot.rawCookie = gw.rawCookie;
  slot.jsessionId = gw.jsessionId;
  slot.uid = gw.uid;
  slot.updatedAt = Date.now();
  slot.failedHash = "";
  saveState(state);
}

function markAppSessionFailed(state, fp, gw) {
  if (!gw || !gw.rawCookie) return;
  const slot = appSessionSlot(state, fp);
  slot.failedHash = md5(gw.rawCookie).slice(0, 12);
  saveState(state);
}

function cachedNactSession(state, fp) {
  if (!isObject(state.nactSessions)) return null;
  const s = state.nactSessions[fp];
  if (!isObject(s) || !isObject(s.cookies) || (!s.cookies.cmtokenid && !s.cookies.JSESSIONID)) return null;
  const age = Date.now() - Number(s.createdAt);
  return age >= 0 && age < NACT_SESSION_TTL_MS ? { cookies: Object.assign({}, s.cookies) } : null;
}

function storeNactSession(state, fp, session) {
  if (!isObject(state.nactSessions)) state.nactSessions = {};
  state.nactSessions[fp] = {
    cookies: Object.assign({}, session.cookies),
    createdAt: Date.now()
  };
  saveState(state);
}

function clearNactSession(state, fp) {
  if (isObject(state.nactSessions) && state.nactSessions[fp]) {
    delete state.nactSessions[fp];
    saveState(state);
  }
}

/* ------------------------------------------------------------------ */
/* 网络层（固定步骤诊断、严格域名白名单、禁跳转、禁自动 Cookie）           */
/* ------------------------------------------------------------------ */

function requestStage(url, methodLabel) {
  if (NATIVE_URL.test(url)) return "App网关现签";
  if (url === BIGNET_URL) return "获取大网认证票据";
  if (url === ACTION_URL) {
    if (methodLabel === "jtTokenLogin") return "江苏移动登录";
    if (methodLabel === "initIndexPage") return "查询签到状态";
    if (methodLabel === "doSign") return "提交每日签到";
    if (methodLabel === "doSignMulti") return "领取多天抽奖";
    if (methodLabel === "getWeekendGift") return "领取周末礼";
    if (methodLabel === "doGetAllPrize") return "查询满签待领奖品";
    if (methodLabel === "doReceiveFullSign") return "领取满签奖励";
    if (methodLabel === "initChallengeFloor") return "查询限时挑战";
    return "江苏移动活动接口";
  }
  return "移动接口";
}

function isAllowedUrl(url) {
  return NATIVE_URL.test(url) || url === BIGNET_URL || url === ACTION_URL;
}

function timedFetch(url, method, headers, body, allowAnyStatus, methodLabel) {
  const stage = requestStage(url, methodLabel);
  if (!isAllowedUrl(url) || /[\s#]/.test(url)) {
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
      console.log("[江苏移动签到] " + stage + " HTTP " + status);
      if (allowAnyStatus) {
        resolve({ statusCode: code, headers: (response && response.headers) || {}, body: String((response && response.body) || ""), stage: stage });
        return;
      }
      const prefix = "[" + stage + "] HTTP " + status + "：";
      if (code === 401) reject(failure("auth", prefix + "登录态已失效，将重新换票或需重抓冷启动模板。"));
      else if (code === 403) reject(failure("denied", prefix + "服务端拒绝请求，请检查模板或协议变化。"));
      else if (code === 429) reject(failure("external", prefix + "服务端限流，请稍后再试。"));
      else if (code >= 500) reject(failure("server", prefix + "江苏移动服务暂不可用，请稍后再试。"));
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

/* ------------------------------------------------------------------ */
/* [1] 中国移动 App 网关：autoLogin 现签 + getBigNetToken 换大网票据     */
/* ------------------------------------------------------------------ */

function parseGatewayResponse(body) {
  const plainObj = parseObject(body);
  if (plainObj) return plainObj;
  const b64 = String(body || "").replace(/[^A-Za-z0-9+/=]/g, "");
  if (!b64) return null;
  try {
    return parseObject(aesDecrypt(b64, RESP_KEY, REQ_IV));
  } catch (_) {
    return null;
  }
}

async function mintAppSession(account, state, day) {
  const ms = mintState(state, account.fp, day);
  const nowSec = Math.floor(Date.now() / 1000);
  const gate = mintBlockGate(ms, nowSec);
  if (gate.cleared) {
    console.log("[江苏移动签到] 已自动清除过期的历史静默码（code=" + safeCode(gate.clearedCode) + "）");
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
  const path = url.slice(GATEWAY_ORIGIN.length).split("?")[0];
  const plain = native.plain;
  const tpl = account.tpl;
  let lastReason = "通信网关未返回有效会话";

  for (let attempt = 0; attempt <= MINT_RETRY_DELAYS.length; attempt += 1) {
    if (attempt > 0) {
      const waitMs = MINT_RETRY_DELAYS[attempt - 1];
      if (deadline - Date.now() < waitMs + 2500) break;
      console.log("[江苏移动签到] App网关现签瞬时重试（第 " + (attempt + 1) + " 次）");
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

    const dec = parseGatewayResponse(res.body);
    const retCode = dec && dec.retCode !== undefined && dec.retCode !== null ? String(dec.retCode).trim() : "";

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

    const gw = extractGatewaySession(header(res.headers, "set-cookie"));
    if (gw) {
      storeAppSession(state, account.fp, gw);
      console.log("[江苏移动签到] App网关现签成功（今日第 " + ms.count + " 次）");
      return gw;
    }

    lastReason = "HTTP " + (res.statusCode || "未知") + (retCode ? " retCode=" + safeCode(retCode) : "");
  }

  ms.count = prevCount;
  ms.lastTs = prevLastTs;
  saveState(state);
  throw failure("external", "通信网关瞬时不可用（" + lastReason + "），已回滚本次现签额度，下一轮会自动重试，模板无需重抓。");
}

function buildBigNetTokenPlain(tpl, rawCookie) {
  const payload = {
    tel: tpl.tel,
    sv: tpl.sv !== undefined ? String(tpl.sv) : "18.7",
    nt: tpl.nt !== undefined ? String(tpl.nt) : "3",
    sn: tpl.sn !== undefined ? String(tpl.sn) : "iPhone",
    prov: tpl.prov !== undefined ? String(tpl.prov) : JS_PROVINCE_CODE,
    t: md5(rawCookie),
    imei: tpl.imei !== undefined ? String(tpl.imei) : "",
    city: tpl.city !== undefined ? String(tpl.city) : "",
    ctid: tpl.ctid !== undefined ? String(tpl.ctid) : "",
    en: tpl.en !== undefined ? String(tpl.en) : "0",
    sp: tpl.sp !== undefined ? String(tpl.sp) : "",
    reqBody: {
      sourceid: BIG_NET_SOURCE_ID,
      appId: "",
      url: ACTIVITY_URL,
      cellNum: tpl.tel
    },
    cid: tpl.cid !== undefined ? String(tpl.cid) : "",
    xk: tpl.xk,
    xc: tpl.xc !== undefined ? String(tpl.xc) : "B2000",
    ak: tpl.ak !== undefined ? String(tpl.ak) : "",
    cv: tpl.cv !== undefined ? String(tpl.cv) : DEFAULT_APP_VERSION,
    sb: tpl.sb !== undefined ? String(tpl.sb) : "apple",
    st: tpl.st !== undefined ? tpl.st : 2
  };
  return JSON.stringify(payload);
}

async function fetchBigNetToken(account, gw) {
  guardAccount(account);
  const tpl = account.tpl;
  const plain = buildBigNetTokenPlain(tpl, gw.rawCookie);
  const ts = String(Date.now());
  const nonce = String(10000000 + Math.floor(Math.random() * 90000000));
  const encBody = aesEncrypt(plain, REQ_KEY, REQ_IV);
  const xToken = aesEncrypt(tpl.xk + "_" + BIGNET_PATH + "_" + ts + "_" + nonce, TOK_KEY, TOK_IV);
  const xs = md5(BIGNET_URL + "_" + plain + "_Leadeon/SecurityOrganization");
  const xSign = md5(xToken + "_" + ts + "_" + nonce + "_" + gw.jsessionId);

  const headers = {
    "Content-Type": "application/Json",
    Accept: "*/*",
    "x-qen": "14",
    xs: xs,
    "x-sign": xSign,
    "x-nonce": nonce,
    "x-time": ts,
    "x-token": xToken,
    "User-Agent": account.native.userAgent || MINT_UA,
    Cookie: gw.rawCookie
  };

  const res = await timedFetch(BIGNET_URL, "POST", headers, encBody, false);
  const dec = parseGatewayResponse(res.body);
  if (!dec) {
    throw failure("protocol", "[获取大网认证票据] 网关返回无法解密或非 JSON。");
  }
  const retCode = String(dec.retCode === undefined || dec.retCode === null ? "" : dec.retCode).trim();
  if (retCode !== "000000") {
    throw failure("auth", "[获取大网认证票据] 网关会话已失效或被拒（retCode=" + safeCode(retCode) + "）。");
  }
  const rspBody = isObject(dec.rspBody) ? dec.rspBody : {};
  const token = typeof rspBody.token === "string" ? rspBody.token.trim() : "";
  if (!token || /[\r\n\s&]/.test(token)) {
    throw failure("protocol", "[获取大网认证票据] 网关未返回有效大网票据。");
  }
  return token;
}

/* ------------------------------------------------------------------ */
/* [2] 江苏移动 nact/action.do 登录与活动接口封装                        */
/* ------------------------------------------------------------------ */

async function nactPost(account, session, method, fields) {
  guardAccount(account);
  const myway = buildMyWayToOpen(account);
  const cookies = Object.assign({}, (session && session.cookies) || {});
  cookies.mywaytoopen = myway;
  if (account.tpl && account.tpl.cid) cookies.jt_cid = String(account.tpl.cid);
  if (account.tpl && account.tpl.xc) cookies.jt_channel = String(account.tpl.xc);
  if (account.tpl && account.tpl.city) cookies.jt_loginCity = String(account.tpl.city);
  cookies.jt_loginProvince = JS_PROVINCE_CODE;
  cookies.jt_province = JS_PROVINCE_CODE;
  cookies.jt_packageName = "cn.10086.app";

  const formObj = Object.assign({}, fields, {
    actCode: ACT_CODE,
    env: "jt_app",
    extendParams: "",
    ywcheckcode: "",
    mywaytoopen: myway
  });

  const headers = {
    Accept: "application/json, text/javascript, */*; q=0.01",
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    Origin: JS_ORIGIN,
    Referer: ACTIVITY_URL,
    "X-Requested-With": "XMLHttpRequest",
    "Accept-Language": "zh-CN,zh-Hans;q=0.9",
    "User-Agent": buildWebUserAgent(account.tpl),
    hgvhv: myway,
    Cookie: serializeCookieMap(cookies)
  };

  const res = await timedFetch(ACTION_URL, "POST", headers, encodeForm(formObj), false, method);

  if (session && isObject(session.cookies)) {
    const incoming = cookieMap(header(res.headers, "set-cookie"));
    Object.keys(incoming).forEach(function (k) {
      if (k === "JSESSIONID" || k === "cmtokenid" || k === "CM_ORG_LOG" || k === "route" || k === "cmjsSSOCookie") {
        session.cookies[k] = incoming[k];
      }
    });
  }

  const json = parseObject(res.body);
  if (!json) {
    throw failure("protocol", "[" + res.stage + "] 接口未返回预期 JSON 对象，请稍后重试或检查活动改版。");
  }
  if (json.limit === "openresty-limit-page-content" || json.limit === "openresty-limit-page-redirect") {
    throw failure("external", "[" + res.stage + "] 江苏移动活动入口触发限流，下一轮会自动重试。");
  }
  return { json: json, headers: res.headers, stage: res.stage };
}

async function loginNactWithToken(account, jtToken) {
  const session = { cookies: {} };
  const res = await nactPost(account, session, "jtTokenLogin", {
    reqUrl: "wapLogin",
    method: "jtTokenLogin",
    busiNum: "JTTokenLOGIN",
    jtToken: jtToken,
    loginType: "3"
  });
  const json = res.json;
  if (String(json.resultCode || "") !== "1") {
    throw failure("auth", "[江苏移动登录] 大网票据换登失败（resultCode=" + safeCode(json.resultCode) + "）。");
  }
  const obj = isObject(json.resultObj) ? json.resultObj : {};
  if (!session.cookies.cmtokenid && typeof obj.sc === "string" && obj.sc.trim() && !/[\r\n\s;,]/.test(obj.sc.trim())) {
    session.cookies.cmtokenid = obj.sc.trim();
  }
  if (!session.cookies.cmtokenid && !session.cookies.JSESSIONID) {
    throw failure("auth", "[江苏移动登录] 登录成功但未下发活动会话 Cookie。");
  }
  return session;
}

async function acquireNactSession(account, state, day, skipNactCache) {
  guardAccount(account);
  if (!skipNactCache) {
    const cached = cachedNactSession(state, account.fp);
    if (cached) {
      console.log("[江苏移动签到] 复用本机缓存活动会话");
      return { session: cached, fromCache: true };
    }
  }
  const gw = candidateAppSession(account, state);
  if (gw) {
    try {
      console.log("[江苏移动签到] 尝试复用已有 App 网关会话换取大网票据");
      const jtToken = await fetchBigNetToken(account, gw);
      const session = await loginNactWithToken(account, jtToken);
      storeNactSession(state, account.fp, session);
      return { session: session, fromCache: false };
    } catch (error) {
      if (error.kind !== "auth") throw error;
      markAppSessionFailed(state, account.fp, gw);
      console.log("[江苏移动签到] 已有 App 网关会话换票未通过，改为 App 网关现签");
    }
  }

  const freshGw = await mintAppSession(account, state, day);
  const freshToken = await fetchBigNetToken(account, freshGw);
  const freshSession = await loginNactWithToken(account, freshToken);
  storeNactSession(state, account.fp, freshSession);
  return { session: freshSession, fromCache: false };
}

/* ------------------------------------------------------------------ */
/* [3] 活动业务：状态查询 → 每日签到 → 复核 → 多天抽奖/周末礼/挑战进度    */
/* ------------------------------------------------------------------ */

function validateActObj(res, requireLogin) {
  const json = res.json;
  if (String(json.resultCode || "") !== "1") {
    throw failure("business", "[" + res.stage + "] 接口返回异常（resultCode=" + safeCode(json.resultCode) + "）。");
  }
  const obj = isObject(json.resultObj) ? json.resultObj : null;
  if (!obj) {
    throw failure("protocol", "[" + res.stage + "] 响应缺少 resultObj 字段。");
  }
  if (obj.isApp === false) {
    throw failure("protocol", "[" + res.stage + "] 服务端未识别为 App 环境，请检查活动协议是否更新。");
  }
  if (requireLogin && obj.isLogin !== true) {
    throw failure("auth", "[" + res.stage + "] 江苏移动活动会话未登录或已失效。");
  }
  return obj;
}

async function queryIndexPage(account, session) {
  const res = await nactPost(account, session, "initIndexPage", {
    reqUrl: "act2510",
    method: "initIndexPage",
    operType: "1",
    isJtAPP: "true"
  });
  const obj = validateActObj(res, true);
  const errCode = String(obj.errorCode || "").trim();
  if (errCode === SERVICE_STOP_CODE) {
    throw failure("business", "江苏移动活动接口提示当前服务已暂停（errorCode=" + safeCode(errCode) + "）。");
  }
  if (errCode === SYS_ERR_CODE) {
    throw failure("server", "查询签到状态返回系统异常（errorCode=" + safeCode(errCode) + "），请稍后重试。");
  }
  if (typeof obj.isSignToday !== "boolean") {
    throw failure("protocol", "签到状态结构已变化（缺少布尔值 isSignToday），本次不提交签到。");
  }
  return {
    isSignToday: obj.isSignToday,
    today: typeof obj.today === "string" ? obj.today.trim() : "",
    monthSignCnt: numOrNull(obj.monthSignCnt),
    flowPendingMb: numOrNull(obj.flowPendingMb),
    isBlack: obj.isBlack === true,
    isHasMulti: boolFlag(obj.isHasMulti),
    isShowWeekendGift: boolFlag(obj.isShowWeekendGift)
  };
}

async function submitDailySign(account, session) {
  const res = await nactPost(account, session, "doSign", {
    reqUrl: "act2510",
    method: "doSign",
    operType: "1",
    isJtAPP: "true",
    fxmobile: ""
  });
  const obj = validateActObj(res, true);
  const errCode = String(obj.errorCode || "").trim();
  console.log("[江苏移动签到] 提交每日签到返回 errorCode=" + (errCode ? safeCode(errCode) : "none"));
  if (errCode === SIGN_BUSY_CODE) {
    throw failure("external", "签到请求人数过多被限流（errorCode=" + safeCode(errCode) + "），下一轮会自动重试。");
  }
  if (errCode === SYS_ERR_CODE) {
    throw failure("server", "签到接口返回系统异常（errorCode=" + safeCode(errCode) + "）。");
  }
  const prize = isObject(obj.prize) ? obj.prize : null;
  return {
    errorCode: errCode,
    alreadySigned: errCode === SIGN_ALREADY_CODE,
    awardName: prize ? safeAwardName(prize.awardName) : "",
    monthSignCnt: numOrNull(obj.monthSignCnt),
    flowPendingMb: numOrNull(obj.flowPendingMb),
    isHasMulti: boolFlag(obj.isHasMulti),
    isShowWeekendGift: boolFlag(obj.isShowWeekendGift)
  };
}

async function claimSignMulti(account, session) {
  const res = await nactPost(account, session, "doSignMulti", {
    reqUrl: "act2510",
    method: "doSignMulti",
    operType: "1",
    isJtAPP: "true"
  });
  const obj = validateActObj(res, true);
  const errCode = String(obj.errorCode || "").trim();
  if (errCode === MULTI_EMPTY_CODE) return { status: "empty", awardName: "" };
  if (errCode === MULTI_BUSY_CODE) return { status: "busy", code: errCode };
  if (errCode === SYS_ERR_CODE) return { status: "error", code: errCode };
  const prize = isObject(obj.prize) ? obj.prize : null;
  return {
    status: "ok",
    awardName: prize ? safeAwardName(prize.awardName) : "",
    flowPendingMb: numOrNull(obj.flowPendingMb)
  };
}

async function claimWeekendGift(account, session) {
  const res = await nactPost(account, session, "getWeekendGift", {
    reqUrl: "act2510",
    method: "getWeekendGift",
    operType: "1",
    isJtAPP: "true",
    fxmobile: ""
  });
  const obj = validateActObj(res, true);
  const errCode = String(obj.errorCode || "").trim();
  if (errCode === WEEKEND_DONE_CODE) return { status: "done", awardName: "" };
  if (errCode === LOCK_ERR_CODE) return { status: "busy", code: errCode };
  if (errCode === SYS_ERR_CODE) return { status: "error", code: errCode };
  const prize = isObject(obj.prize) ? obj.prize : null;
  return {
    status: "ok",
    awardName: prize ? safeAwardName(prize.awardName) : "",
    flowPendingMb: numOrNull(obj.flowPendingMb)
  };
}

async function queryPendingFullSigns(account, session) {
  const res = await nactPost(account, session, "doGetAllPrize", {
    reqUrl: "act2510",
    method: "doGetAllPrize",
    operType: "1",
    type: "1",
    isJtAPP: "true"
  });
  const obj = validateActObj(res, true);
  const errCode = String(obj.errorCode || "").trim();
  if (errCode === SYS_ERR_CODE) {
    throw failure("server", "查询满签待领奖品返回系统异常（errorCode=" + safeCode(errCode) + "）。");
  }
  const list = Array.isArray(obj.logAllPrizeList) ? obj.logAllPrizeList : [];
  const seen = {};
  const pending = [];
  list.forEach(function (item) {
    if (!isObject(item)) return;
    if (String(item.type === undefined || item.type === null ? "" : item.type).trim() !== "5") return;
    const code = typeof item.lotteryCode === "string" ? item.lotteryCode.trim() : "";
    if (!code || code.length > 128 || /[\r\n\s&=;]/.test(code) || seen[code]) return;
    seen[code] = true;
    pending.push({
      lotteryCode: code,
      isThisMonth: String(item.isThisMonth === undefined || item.isThisMonth === null ? "" : item.isThisMonth).trim() === "1",
      awardName: safeAwardName(item.awardName || "")
    });
  });
  return pending;
}

function formatFullSignAward(obj) {
  const rec = isObject(obj.receiveFullPrize) ? obj.receiveFullPrize : null;
  if (rec) {
    const fullFlow = numOrNull(rec.fullFlow);
    const addedFlow = numOrNull(rec.addedFlow);
    if (fullFlow !== null && addedFlow !== null && addedFlow > 0) {
      return fullFlow + "MB流量+" + addedFlow + "MB加赠流量";
    }
    if (fullFlow !== null) {
      return fullFlow + "MB流量";
    }
    if (typeof rec.awardName === "string" && rec.awardName.trim()) {
      return safeAwardName(rec.awardName);
    }
  }
  const prize = isObject(obj.prize) ? obj.prize : null;
  return prize ? safeAwardName(prize.awardName) : "";
}

async function receiveFullSign(account, session, lotteryCode) {
  const res = await nactPost(account, session, "doReceiveFullSign", {
    reqUrl: "act2510",
    method: "doReceiveFullSign",
    operType: "1",
    lotteryCode: lotteryCode,
    isJtAPP: "true"
  });
  const obj = validateActObj(res, true);
  const errCode = String(obj.errorCode || "").trim();
  if (errCode === FULL_SIGN_TIME_CODE) return { status: "time_window", code: errCode };
  if (errCode === FULL_SIGN_EMPTY_CODE) return { status: "empty", code: errCode };
  if (FULL_SIGN_BUSY_CODES[errCode]) return { status: "busy", code: errCode };
  if (errCode === SYS_ERR_CODE) return { status: "error", code: errCode };
  return {
    status: "ok",
    awardText: formatFullSignAward(obj),
    flowPendingMb: numOrNull(obj.flowPendingMb)
  };
}

async function queryChallengeFloor(account, session) {
  const res = await nactPost(account, session, "initChallengeFloor", {
    reqUrl: "act2510",
    method: "initChallengeFloor",
    operType: "1",
    isJtAPP: "true"
  });
  const obj = validateActObj(res, true);
  if (obj.show !== true) return null;
  const currentDays = numOrNull(obj.currentDays);
  const targetDays = numOrNull(obj.targetDays);
  const rewardAmount = safeAwardName(obj.rewardAmount || obj.rewardName || "");
  if (currentDays === null || targetDays === null) return null;
  return {
    currentDays: currentDays,
    targetDays: targetDays,
    rewardAmount: rewardAmount,
    state: typeof obj.state === "string" ? obj.state.trim() : ""
  };
}

function isConfirmedForDay(page, day) {
  if (!page || page.isSignToday !== true) return false;
  if (page.today && page.today !== day) return false;
  return true;
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function runTask() {
  deadline = Date.now() + BUDGET_MS;
  const day = today();
  const bonusEnabled = prefEnabled("cmcc_js_bonus", true);
  const fullSignEnabled = prefEnabled("cmcc_js_full_sign", true);
  const fullSignWaitBonus = prefEnabled("cmcc_js_full_sign_wait_bonus", true);
  const skipIfDone = prefEnabled("cmcc_js_skip_if_done", true);

  const account = loadAccount();
  const prov = account.tpl && account.tpl.prov !== undefined && account.tpl.prov !== null
    ? String(account.tpl.prov).trim()
    : "";
  if (prov && prov !== JS_PROVINCE_CODE) {
    throw failure("config", "当前模板省份码为 " + safeCode(prov) + "，本脚本仅适用于江苏移动（prov=250）act2510 活动。");
  }

  const state = loadState(day);
  const entry = accountEntry(state, account.fp, day);

  if (skipIfDone && isDayComplete(entry, day, bonusEnabled, fullSignEnabled)) {
    console.log("[江苏移动签到] 今日(" + day + ")签到及附加权益均已确认完成，本轮零请求静默跳过。");
    return;
  }

  let acquired = await acquireNactSession(account, state, day, false);
  let session = acquired.session;
  let fromCache = acquired.fromCache;

  let before;
  try {
    before = await queryIndexPage(account, session);
  } catch (error) {
    if (!fromCache || error.kind !== "auth") throw error;
    clearNactSession(state, account.fp);
    acquired = await acquireNactSession(account, state, day, true);
    session = acquired.session;
    fromCache = false;
    before = await queryIndexPage(account, session);
  }
  storeNactSession(state, account.fp, session);

  if (before.today && before.today !== day) {
    throw failure("day", "服务端活动日期与北京时间不一致，请在 App 核对后再试。");
  }

  const lines = [];
  let signed = isConfirmedForDay(before, day);
  let monthSignCnt = before.monthSignCnt;
  let flowPendingMb = before.flowPendingMb;
  let hasMulti = before.isHasMulti;
  let hasWeekend = before.isShowWeekendGift;
  let signTitle = "";
  let signFailed = false;
  let signExternal = false;
  let unverified = false;
  let todayAward = "";

  if (signed) {
    signTitle = monthSignCnt !== null ? "今日已签到 ✅（本月第 " + monthSignCnt + " 天）" : "今日已签到 ✅";
    lines.push("签到状态：今日已签到" + (monthSignCnt !== null ? "（本月累计 " + monthSignCnt + " 天）" : "") + "，跳过重复提交。");
  } else if (before.isBlack) {
    signFailed = true;
    signTitle = "账号受限，未提交签到";
    lines.push("签到状态：活动页返回受限标记（isBlack=true），已停止提交，请在 App 核对。");
  } else {
    guardAccount(account);
    if (today() !== day) throw failure("day", "任务已跨越北京时间零点，请重新运行确认新一天状态。");
    if (deadline - Date.now() < REQUEST_MS + 2000) {
      throw failure("budget", "剩余时间不足以完成签到与复核，请稍后手动运行。");
    }

    let attempt = null;
    let submitError = null;
    try {
      attempt = await submitDailySign(account, session);
      if (attempt.awardName) todayAward = attempt.awardName;
      if (attempt.isHasMulti) hasMulti = true;
      if (attempt.isShowWeekendGift) hasWeekend = true;
      if (attempt.flowPendingMb !== null) flowPendingMb = attempt.flowPendingMb;
      if (attempt.monthSignCnt !== null) monthSignCnt = attempt.monthSignCnt;
    } catch (error) {
      if (error.kind === "auth") {
        clearNactSession(state, account.fp);
        throw error;
      }
      if (error.kind === "external") {
        signExternal = true;
        signTitle = "签到被限流";
        lines.push("签到状态：" + error.message);
      } else {
        submitError = error;
      }
    }

    if (!signExternal) {
      let verify = null;
      let verifyError = null;
      try {
        verify = await queryIndexPage(account, session);
        storeNactSession(state, account.fp, session);
      } catch (error) {
        if (error.kind === "auth") {
          clearNactSession(state, account.fp);
          throw error;
        }
        verifyError = error;
      }

      if (today() !== day) {
        unverified = true;
        signTitle = "签到结果待确认";
        lines.push("签到状态：任务跨越北京时间零点，请在 App 核对两个日期的签到记录。");
      } else if (verifyError) {
        unverified = true;
        signTitle = "签到结果待确认";
        lines.push("签到状态：签到请求已发出，但复核查询未完成，下一轮自动复核，本次不重发。");
      } else if (isConfirmedForDay(verify, day)) {
        signed = true;
        if (verify.monthSignCnt !== null) monthSignCnt = verify.monthSignCnt;
        if (verify.flowPendingMb !== null) flowPendingMb = verify.flowPendingMb;
        if (verify.isHasMulti) hasMulti = true;
        if (verify.isShowWeekendGift) hasWeekend = true;
        signTitle = monthSignCnt !== null ? "签到成功 ✅（本月第 " + monthSignCnt + " 天）" : "签到成功 ✅";
        lines.push("签到状态：今日签到已确认" + (monthSignCnt !== null ? "（本月累计 " + monthSignCnt + " 天）" : "") + "。");
        if (todayAward) {
          lines.push("本日奖品：" + todayAward + "（到账以 App 为准）。");
        }
      } else {
        signFailed = true;
        const uncertain = submitError && (submitError.kind === "network" || submitError.kind === "server" || submitError.kind === "budget");
        signTitle = uncertain ? "签到结果待确认" : "签到未完成";
        if (uncertain) {
          lines.push("签到状态：提交签到未获明确回执，复核仍显示未签到；请在 App 核对，本次不重发。");
        } else if (submitError) {
          lines.push("签到状态：" + submitError.message);
        } else if (attempt && attempt.alreadySigned) {
          lines.push("签到状态：接口提示当日已签到，但复核仍显示未签到，请在 App 核对。");
        } else if (attempt && attempt.errorCode) {
          lines.push("签到状态：签到未生效（errorCode=" + safeCode(attempt.errorCode) + "），服务端仍显示今日未签到。");
        } else {
          lines.push("签到状态：签到未生效，服务端仍显示今日未签到。");
        }
      }
    }
  }

  if (signed) {
    entry.signed = true;
    if (monthSignCnt !== null) entry.monthSignCnt = monthSignCnt;
    entry.checkedAt = Date.now();
    saveState(state);
  }

  let bonusDone = !bonusEnabled;
  let bonusIncomplete = false;

  if (signed && bonusEnabled) {
    let allBonusSettled = true;
    if (hasMulti) {
      if (deadline - Date.now() < 2500) {
        allBonusSettled = false;
        bonusIncomplete = true;
        lines.push("多天抽奖：任务剩余时间不足，下一轮自动补领。");
      } else {
        try {
          const multi = await claimSignMulti(account, session);
          if (multi.status === "ok") {
            if (multi.flowPendingMb !== null) flowPendingMb = multi.flowPendingMb;
            lines.push("多天抽奖：已领取" + (multi.awardName ? "（" + multi.awardName + "）" : "") + "。");
          } else if (multi.status === "empty") {
            lines.push("多天抽奖：今日无可领机会。");
          } else {
            allBonusSettled = false;
            bonusIncomplete = true;
            lines.push("多天抽奖：暂未领取（code=" + safeCode(multi.code) + "），下一轮可重试。");
          }
        } catch (error) {
          if (error.kind === "auth") clearNactSession(state, account.fp);
          allBonusSettled = false;
          bonusIncomplete = true;
          lines.push("多天抽奖：" + (error.kind === "auth" ? "活动会话已失效" : "领取异常") + "，已保留签到结果。");
        }
      }
    }

    if (hasWeekend) {
      if (deadline - Date.now() < 2500) {
        allBonusSettled = false;
        bonusIncomplete = true;
        lines.push("周末礼：任务剩余时间不足，下一轮自动补领。");
      } else {
        try {
          const wk = await claimWeekendGift(account, session);
          if (wk.status === "ok") {
            if (wk.flowPendingMb !== null) flowPendingMb = wk.flowPendingMb;
            lines.push("周末礼：已领取" + (wk.awardName ? "（" + wk.awardName + "）" : "") + "。");
          } else if (wk.status === "done") {
            lines.push("周末礼：本周已领取。");
          } else {
            allBonusSettled = false;
            bonusIncomplete = true;
            lines.push("周末礼：暂未领取（code=" + safeCode(wk.code) + "），下一轮可重试。");
          }
        } catch (error) {
          if (error.kind === "auth") clearNactSession(state, account.fp);
          allBonusSettled = false;
          bonusIncomplete = true;
          lines.push("周末礼：" + (error.kind === "auth" ? "活动会话已失效" : "领取异常") + "，已保留签到结果。");
        }
      }
    }

    bonusDone = allBonusSettled;
    if (bonusDone) {
      entry.bonusDone = true;
      entry.checkedAt = Date.now();
      saveState(state);
    }
  } else if (signed && !bonusEnabled) {
    lines.push("附加权益：已按 cmcc_js_bonus=false 跳过多天抽奖与周末礼。");
  }

  let fullSignIncomplete = false;
  if (signed && fullSignEnabled) {
    if (deadline - Date.now() < 2500) {
      fullSignIncomplete = true;
      lines.push("满签领奖：任务剩余时间不足，下一轮自动检查。");
    } else {
      try {
        const pendingFull = await queryPendingFullSigns(account, session);
        if (pendingFull.length === 0) {
          entry.fullSignDone = true;
          entry.checkedAt = Date.now();
          saveState(state);
        } else {
          const bj = beijingDateParts();
          const claimedTexts = [];
          let deferredForBonus = 0;
          let deferredNoon = 0;
          let hadRetryableFailure = false;
          let remainingUnprocessed = 0;

          for (let i = 0; i < pendingFull.length; i += 1) {
            const item = pendingFull[i];
            if (fullSignWaitBonus && (item.isThisMonth || bj.dayOfMonth === 1)) {
              deferredForBonus += 1;
              continue;
            }
            if (bj.dayOfMonth === 1 && bj.hour < 12) {
              deferredNoon += 1;
              continue;
            }
            if (claimedTexts.length >= FULL_SIGN_MAX_CLAIMS || deadline - Date.now() < 2500) {
              remainingUnprocessed += 1;
              continue;
            }
            const rec = await receiveFullSign(account, session, item.lotteryCode);
            if (rec.status === "ok") {
              if (rec.flowPendingMb !== null) flowPendingMb = rec.flowPendingMb;
              claimedTexts.push(rec.awardText || item.awardName || "满签奖励");
            } else if (rec.status === "time_window") {
              deferredNoon += 1;
            } else if (rec.status === "empty") {
              // 服务端已无待领记录，视为已结清
            } else {
              hadRetryableFailure = true;
            }
          }

          if (claimedTexts.length > 0) {
            lines.push("满签领奖：已领取 " + claimedTexts.length + " 项（" + claimedTexts.join("、") + "）。");
          }
          if (deferredForBonus > 0) {
            lines.push("满签领奖：发现 " + deferredForBonus + " 项待领满签奖品，为拿满次月 2 日起 +188MB 加赠流量，本次暂留待领。");
          }
          if (deferredNoon > 0) {
            fullSignIncomplete = true;
            lines.push("满签领奖：每月 1 日 0–12 点暂不可领，将在 12 点后兜底班次自动领取。");
          }
          if (hadRetryableFailure || remainingUnprocessed > 0) {
            fullSignIncomplete = true;
            lines.push("满签领奖：尚有待领满签奖品未完成领取，下一轮自动补领。");
          }
          if (!fullSignIncomplete) {
            entry.fullSignDone = true;
            entry.checkedAt = Date.now();
            saveState(state);
          }
        }
      } catch (error) {
        if (error.kind === "auth") clearNactSession(state, account.fp);
        fullSignIncomplete = true;
        lines.push("满签领奖：" + (error.kind === "auth" ? "活动会话已失效" : "查询或领取异常") + "，已保留签到结果。");
      }
    }
  } else if (signed && !fullSignEnabled) {
    lines.push("满签领奖：已按 cmcc_js_full_sign=false 跳过。");
  }

  if (flowPendingMb !== null) {
    lines.push("待提取流量值：" + flowPendingMb + "MB（每月 1–21 日可在活动页提取）。");
  }

  if (signed && deadline - Date.now() >= 2500) {
    try {
      const challenge = await queryChallengeFloor(account, session);
      if (challenge) {
        const rewardText = challenge.rewardAmount ? "（目标 " + challenge.rewardAmount + "）" : "";
        lines.push("限时挑战：已签 " + challenge.currentDays + "/" + challenge.targetDays + " 天" + rewardText + "。");
      }
    } catch (_) {
      /* 限时挑战查询失败不影响已确认的签到结果 */
    }
  }

  if (unchanged(account)) {
    entry.checkedAt = Date.now();
    saveState(state);
  }

  let subtitle = signTitle || "执行完成";
  if (signed && (bonusIncomplete || fullSignIncomplete)) {
    subtitle = "签到已确认，附加权益未领完";
  }

  const openPage = unverified || signFailed || bonusIncomplete || fullSignIncomplete;
  $notify(SCRIPT_NAME, subtitle, lines.join("\n"), openPage ? { "open-url": ACTIVITY_URL } : undefined);
}

/* ------------------------------------------------------------------ */
/* 纯 JS 密码学原语：UTF-8、Base64、AES-128-CBC、MD5                     */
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
  console.log("[江苏移动签到] 脚本版本 " + SCRIPT_VERSION);
  try {
    if (typeof $request !== "undefined") capture();
    else await runTask();
  } catch (error) {
    if (error && error.kind === "capture") {
      console.log("[江苏移动签到] 已忽略抓取请求：" + error.message);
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
