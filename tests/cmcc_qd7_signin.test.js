const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../cmcc_qd7_signin.js"), "utf8");
const conf = fs.readFileSync(path.join(__dirname, "../cmcc_qd7_signin.conf"), "utf8");

const PROFILE = "cmcc_qd7_profile_v1";
const SHARED_PROFILE = "cmcc_signin_profile_v1";
const MANUAL_MINT = "cmcc_qd7_mint_json";
const STATE = "cmcc_qd7_state_v1";

const PHONE = "15100000088"; // 合成测试数据，不使用真实账号
const PHONE2 = "15100000099";
const NATIVE = "https://client.app.coc.10086.cn/biz-orange/LN/uamonekeylogin/autoLogin";
const ORIGIN = "https://dev.coc.10086.cn";
const LOGIN_URL = ORIGIN + "/coc/user/loginCheck";
const GROWTH_URL = ORIGIN + "/coc/activities/growth/query";
const CLOCKIN_QUERY_URL = ORIGIN + "/coc/activities/prize/consecutiveClockInQuery";
const DRAW_NUM_URL = ORIGIN + "/coc/activities/prize/drawDayNum";
const TEMPLATE_PRIZE_URL = ORIGIN + "/coc/activities/prize/templatePrize";
const ORDER_LIST_URL = ORIGIN + "/coc/activities/prize/activityOrderListNew";
const TASK_URL = ORIGIN + "/coc/activities/task/task";

const ACT_NON_V45 = "2125483965567111168";
const ACT_V45 = "2125475757811294208";
const ACT_DRAW = "2125485811118845952";
const SHARE_TASK_ID = "2125493622409601024";
const TOUCH_CODE = "P00000001090";
const NO_PRIZE_SKU = "999999999999";

const TIME = Date.parse("2026-12-04T00:35:00Z"); // 北京时间 2026-12-04 08:35:00
const DAY = "20261204";
const UA = "ChinaMobile/12.5.7 fixture-iOS";
const REQKEY = "tVkdaRWRY0ZkV1Vr";
const RESPKEY = "RYV0hCV1lV25KYVJ";
const IV = "VjFSQ1ZtVkQxRTlQ";
const TOKKEY = "bAIgvwAuA4tbDr9d";
const TOKIV = "9791027341711819";
const UID = "mhrz00112233445566778899aabbccdd";
const UID2 = "mhrz99887766554433221100ffeeddcc";
const USER_TOKEN = "000_0123456789abcdef0123456789abcdef";

function encryptCbc(text, key = REQKEY, iv = IV) {
  const cipher = crypto.createCipheriv("aes-128-cbc", Buffer.from(key), Buffer.from(iv));
  return Buffer.concat([cipher.update(text, "utf8"), cipher.final()]).toString("base64");
}
function decryptCbc(text, key = REQKEY, iv = IV) {
  const cipher = crypto.createDecipheriv("aes-128-cbc", Buffer.from(key), Buffer.from(iv));
  return Buffer.concat([cipher.update(Buffer.from(text, "base64")), cipher.final()]).toString("utf8");
}
function encryptEcb(text, key) {
  const cipher = crypto.createCipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
  return Buffer.concat([cipher.update(text, "utf8"), cipher.final()]).toString("base64");
}
function decryptEcb(text, key) {
  const cipher = crypto.createDecipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
  return Buffer.concat([cipher.update(Buffer.from(text, "base64")), cipher.final()]).toString("utf8");
}
function md5(text) { return crypto.createHash("md5").update(text).digest("hex"); }

function template(phone = PHONE) {
  return {
    tel: phone,
    prov: "571",
    city: "0571",
    cv: "12.5.8",
    xk: "a1b2c3d4".repeat(10),
    reqBody: { cellNum: "fixture-rsa-encrypted-cellnum-" + "z".repeat(120) },
    sv: "18.7",
    marker: "中文模板"
  };
}

function fpOf(phone = PHONE) {
  return md5("phone:" + phone).slice(0, 12);
}

function storedOwnProfile({ phone = PHONE, cookie = "", url = NATIVE, plain } = {}) {
  const p = plain || JSON.stringify(template(phone));
  return {
    [PROFILE]: JSON.stringify({
      version: 1,
      fp: fpOf(phone),
      phone,
      native: { url, plain: p, userAgent: UA, cookie },
      updatedAt: TIME - 1000
    })
  };
}

function storedSharedProfile({ phone = PHONE, cookie = "", url = NATIVE } = {}) {
  return {
    [SHARED_PROFILE]: JSON.stringify({
      version: 1,
      phone,
      native: { url, plain: JSON.stringify(template(phone)), userAgent: UA, cookie }
    })
  };
}

function response(body, statusCode = 200, headers = {}) {
  return { statusCode, headers, body: typeof body === "string" ? body : JSON.stringify(body) };
}

function mintOkResponse(uid = UID) {
  return response(
    encryptCbc(JSON.stringify({ retCode: "000000", retDesc: "" }), RESPKEY),
    200,
    { "Set-Cookie": "JSESSIONID=fixture-jsid-private; Path=/; HttpOnly, UID=" + uid + "; Expires=Wed, 05 Nov 2031 10:00:00 GMT; Path=/; Secure" }
  );
}

function loginOkResponse(token = USER_TOKEN, provinceCode = "571") {
  return response(
    { code: "0", message: "成功", data: { token, provinceCode, cityCode: "574", maskedMobile: "151****0088", userId: "u1" } },
    200,
    { "set-cookie": ["User-Token=" + token + "; Max-Age=1800; Path=/"] }
  );
}

function cachedSessionState(phone = PHONE, extra = {}) {
  const fp = fpOf(phone);
  return {
    version: 1,
    day: DAY,
    accounts: {},
    mint: {},
    sessions: { [fp]: { token: USER_TOKEN, provinceCode: "571", cityCode: "574", createdAt: TIME - 60000 } },
    uids: {},
    ...extra
  };
}

async function execute({ stored: initial = {}, request, responses = [], writable = true, timeoutFast = false, now = TIME } = {}) {
  const stored = { ...initial };
  const calls = [];
  const notices = [];
  const logs = [];
  const timers = new Set();
  let clock = now;
  let doneCount = 0;
  let resolve;
  let reject;
  let unexpected;
  const completed = new Promise((yes, no) => { resolve = yes; reject = no; });

  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }

  const controls = { stored, advance(ms) { clock += ms; } };
  const context = vm.createContext({
    Date: Clock,
    console: { log: (...args) => logs.push(args.join(" ")) },
    $prefs: {
      valueForKey: key => stored[key] || "",
      setValueForKey: (value, key) => {
        if (!writable) return false;
        stored[key] = value;
        return true;
      }
    },
    $notify: (...args) => notices.push(args),
    $done: () => { doneCount += 1; resolve(); },
    $task: {
      fetch: async options => {
        calls.push(options);
        const next = responses[calls.length - 1];
        if (next === undefined) {
          unexpected = new Error("Unexpected request: " + options.url);
          throw unexpected;
        }
        if (next instanceof Error) throw next;
        return typeof next === "function" ? next(options, controls) : next;
      }
    },
    setTimeout: (callback, ms) => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (timeoutFast) clock += ms;
        callback();
      }, timeoutFast ? 2 : Math.min(ms, 5));
      timers.add(timer);
      return timer;
    },
    clearTimeout: timer => { timers.delete(timer); clearTimeout(timer); }
  });
  if (request !== undefined) context.$request = request;

  const guard = setTimeout(() => reject(new Error("Script did not finish")), 2500);
  try {
    vm.runInContext(source, context, { timeout: 1500 });
    await completed;
    if (unexpected) throw unexpected;
    assert.equal(doneCount, 1);

    const output = JSON.stringify({ notices, logs });
    for (const secret of [
      PHONE, PHONE2, UID, UID2, USER_TOKEN, "fixture-jsid-private",
      template(PHONE).xk, template(PHONE).reqBody.cellNum
    ]) {
      assert.ok(!output.includes(secret), "Credential leaked to output: " + secret);
    }
    assert.ok(!JSON.stringify(logs).includes("https://"), "Raw URL leaked to logs");
    for (const options of calls) {
      assert.match(options.url, /^https:\/\/(?:dev\.coc\.10086\.cn\/coc\/|client\.app\.coc\.10086\.cn\/biz-orange\/LN\/(?:uamonekeylogin|uamrandcodelogin)\/autoLogin)/);
      assert.equal(options.opts.redirection, false);
      assert.equal(options.opts["auto-cookie"], false);
    }
    return { stored, calls, notices, logs, context, controls };
  } finally {
    clearTimeout(guard);
    timers.forEach(clearTimeout);
  }
}

function finalText(result) {
  return result.notices.map(n => n.slice(1, 3).join(" ")).join("\n");
}

test("AES-CBC, AES-ECB, MD5 and RSA-2048 PKCS#1 v1.5 agree with node:crypto", async () => {
  const r = await execute({ request: { method: "OPTIONS" } });
  const aesKey16 = "0123456789abcdef";

  for (const text of ["", "abc", "移动7日打卡🎉", "a".repeat(16), JSON.stringify({ uid: UID, verifyType: 3 }), JSON.stringify(template())]) {
    const cbc = vm.runInContext(`aesEncrypt(${JSON.stringify(text)},${JSON.stringify(REQKEY)},${JSON.stringify(IV)})`, r.context);
    assert.equal(cbc, encryptCbc(text));
    assert.equal(vm.runInContext(`aesDecrypt(${JSON.stringify(cbc)},${JSON.stringify(REQKEY)},${JSON.stringify(IV)})`, r.context), text);

    const ecb = vm.runInContext(`aesEcbEncrypt(${JSON.stringify(text)},${JSON.stringify(aesKey16)})`, r.context);
    assert.equal(ecb, encryptEcb(text, aesKey16));
    assert.equal(vm.runInContext(`aesEcbDecrypt(${JSON.stringify(ecb)},${JSON.stringify(aesKey16)})`, r.context), text);

    assert.equal(vm.runInContext(`md5(${JSON.stringify(text)})`, r.context), md5(text));
  }

  // 验证纯 JS RSA-2048 PKCS#1 v1.5 与 node:crypto 互操作
  const kp = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const spkiB64 = kp.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const enc1 = vm.runInContext(`rsaEncrypt(${JSON.stringify(spkiB64)},${JSON.stringify(aesKey16)})`, r.context);
  const enc2 = vm.runInContext(`rsaEncrypt(${JSON.stringify(spkiB64)},${JSON.stringify(aesKey16)})`, r.context);
  assert.notEqual(enc1, enc2); // 随机非零 PKCS#1 padding
  assert.equal(Buffer.from(enc1, "base64").length, 256);
  const decrypted = crypto.privateDecrypt({ key: kp.privateKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(enc1, "base64")).toString("utf8");
  assert.equal(decrypted, aesKey16);

  // 验证内置生产公钥能正确加密并产出 256 字节密文
  const prodEnc = vm.runInContext(`rsaEncrypt(LOGIN_PUB_KEY, ${JSON.stringify(aesKey16)})`, r.context);
  assert.equal(Buffer.from(prodEnc, "base64").length, 256);
});

test("config uses script-request-body, both autoLogin paths, dual schedule, and only MitM app gateway", () => {
  const rules = conf.split("\n").filter(line => line.startsWith("^"));
  assert.equal(rules.length, 1);
  const scriptUrl = "https://raw.githubusercontent.com/d539834401/QxSignUp/master/cmcc_qd7_signin.js?v=20261204.1";
  for (const url of [NATIVE, NATIVE + "?source=cold", NATIVE.replace("uamonekeylogin", "uamrandcodelogin")]) {
    assert.ok(new RegExp(rules[0].split(" url ")[0]).test(url));
  }
  assert.ok(rules[0].endsWith("script-request-body " + scriptUrl));
  assert.ok(conf.includes("35 8,20 * * * " + scriptUrl + ", tag=中国移动7日打卡, enabled=true"));
  assert.match(conf, /hostname = %APPEND% client\.app\.coc\.10086\.cn/);
});

test("capture decrypts and saves raw autoLogin plaintext without network requests", async () => {
  // 故意含转义斜杠 \/，确认原样保留供 xs 签名
  const rawPlain = JSON.stringify(template()).replace("中文模板", "a\\/b");
  const r = await execute({
    request: { method: "POST", url: NATIVE, headers: { "User-Agent": UA }, body: encryptCbc(rawPlain) }
  });
  assert.equal(r.calls.length, 0);
  assert.match(finalText(r), /参数获取完整/);
  const saved = JSON.parse(r.stored[PROFILE]);
  assert.equal(saved.native.plain, rawPlain);
  assert.equal(saved.fp, fpOf(PHONE));

  // 重复抓取完全相同模板时静默不重复弹窗
  const r2 = await execute({
    stored: r.stored,
    request: { method: "POST", url: NATIVE, headers: { "User-Agent": UA }, body: encryptCbc(rawPlain) }
  });
  assert.equal(r2.notices.length, 0);
});

test("re-capturing a changed template clears stale cached session but preserves mint risk silence", async () => {
  const fp = fpOf(PHONE);
  const st = cachedSessionState(PHONE, {
    mint: { [fp]: { day: DAY, lastTs: Math.floor(TIME / 1000) - 60, count: 1, blockedUntil: Math.floor(TIME / 1000) + 7200, blockedCode: "214100" } },
    uids: { [fp]: { uid: UID, updatedAt: TIME - 1000, failedHash: "deadbeef1234" } }
  });
  const tpl2 = { ...template(), marker: "更新后模板" };
  const r = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(st) },
    request: { method: "POST", url: NATIVE, headers: { "User-Agent": UA }, body: encryptCbc(JSON.stringify(tpl2)) }
  });
  assert.match(finalText(r), /参数获取完整/);
  const newState = JSON.parse(r.stored[STATE]);
  assert.equal(newState.sessions[fp], undefined);
  assert.equal(newState.uids[fp].failedHash, "");
  assert.equal(newState.mint[fp].blockedCode, "214100");
});

for (const [label, request] of [
  ["OPTIONS", { method: "OPTIONS", url: NATIVE }],
  ["wrong host", { method: "POST", url: "https://example.com/autoLogin", body: encryptCbc(JSON.stringify(template())) }],
  ["empty body", { method: "POST", url: NATIVE, headers: { "User-Agent": UA }, body: "" }],
  ["bad AES", { method: "POST", url: NATIVE, headers: { "User-Agent": UA }, body: "not-valid-base64" }],
  ["missing cellNum", { method: "POST", url: NATIVE, headers: { "User-Agent": UA }, body: encryptCbc(JSON.stringify({ tel: PHONE, xk: "a1".repeat(40) })) }]
]) {
  test("invalid capture stays silent and preserves stored profile: " + label, async () => {
    const initial = storedOwnProfile();
    const r = await execute({ stored: initial, request });
    assert.equal(r.stored[PROFILE], initial[PROFILE]);
    assert.equal(r.notices.length, 0);
    assert.equal(r.calls.length, 0);
  });
}

test("full automated e2e: autoLogin mint -> loginCheck(verifyType=3) -> growth -> templatePrize clockIn -> verify -> share task -> 2 draws -> orders", async () => {
  const r = await execute({
    stored: storedOwnProfile(),
    responses: [
      options => {
        assert.equal(options.url, NATIVE);
        const h = options.headers;
        assert.equal(h["x-qen"], "14");
        assert.equal(h["User-Agent"], UA);
        assert.equal("coc-aurora" in h, false);
        const plain = decryptCbc(options.body);
        assert.equal(plain, JSON.stringify(template()));
        assert.equal(h.xs, md5(NATIVE + "_" + plain + "_Leadeon/SecurityOrganization"));
        assert.equal(decryptCbc(h["x-token"], TOKKEY, TOKIV), template().xk + "_/biz-orange/LN/uamonekeylogin/autoLogin_" + h["x-time"] + "_" + h["x-nonce"]);
        const jsid = h.Cookie.match(/JSESSIONID=([^;]+)/)[1];
        assert.equal(h["x-sign"], md5(h["x-token"] + "_" + h["x-time"] + "_" + h["x-nonce"] + "_" + jsid));
        return mintOkResponse();
      },
      options => {
        assert.equal(options.url, LOGIN_URL);
        assert.equal(options.headers["coc-en-version"], "1486234121417629696");
        assert.equal(options.headers["coc-aurora-v"], "2");
        assert.equal(Buffer.from(options.headers["coc-aurora"], "base64").length, 256);
        const body = JSON.parse(options.body);
        assert.deepEqual(Object.keys(body), ["cocEnContent"]);
        return loginOkResponse();
      },
      options => {
        assert.equal(options.url, GROWTH_URL);
        assert.equal(options.headers.Cookie, "User-Token=" + USER_TOKEN);
        assert.deepEqual(JSON.parse(options.body), { touchCode: TOUCH_CODE, provinceCode: "571" });
        return response({ code: "0", data: { level: "V4" } });
      },
      options => {
        assert.equal(options.url, CLOCKIN_QUERY_URL);
        assert.deepEqual(JSON.parse(options.body), { activityId: ACT_V45 });
        return response({ code: "0", data: { clockInDateList: ["20261203"], taskCompleted: "1" } });
      },
      options => {
        assert.equal(options.url, TEMPLATE_PRIZE_URL);
        assert.equal("coc-aurora" in options.headers, false);
        const body = JSON.parse(options.body);
        assert.deepEqual(Object.keys(body).sort(), ["activityId", "jsonExtParam", "touchCode"]);
        assert.equal(body.activityId, ACT_V45);
        assert.equal(body.touchCode, TOUCH_CODE);
        assert.equal(JSON.parse(body.jsonExtParam).touchCode, TOUCH_CODE);
        return response({ code: "0", message: "成功", data: {} });
      },
      options => {
        assert.equal(options.url, CLOCKIN_QUERY_URL);
        assert.deepEqual(JSON.parse(options.body), { activityId: ACT_V45 });
        return response({ code: "0", data: { clockInDateList: ["20261203", DAY], taskCompleted: "1" } });
      },
      options => {
        assert.equal(options.url, DRAW_NUM_URL);
        assert.deepEqual(JSON.parse(options.body), { activityId: ACT_DRAW });
        return response({ code: "0", data: { dayRemainNum: 1, shareTaskDone: false } });
      },
      options => {
        assert.equal(options.url, TASK_URL);
        assert.deepEqual(JSON.parse(options.body), { activityId: ACT_DRAW, taskId: SHARE_TASK_ID, extParam: { touchCode: TOUCH_CODE } });
        return response({ code: "0", message: "成功" });
      },
      options => {
        assert.equal(options.url, DRAW_NUM_URL);
        return response({ code: "0", data: { dayRemainNum: 5, shareTaskDone: true } }); // 超过 2 次，应截断为 2 次
      },
      options => {
        assert.equal(options.url, TEMPLATE_PRIZE_URL);
        assert.deepEqual(JSON.parse(options.body), { activityId: ACT_DRAW, touchCode: TOUCH_CODE });
        return response({ code: "0", data: { skuCode: NO_PRIZE_SKU, skuName: "谢谢惠顾" } });
      },
      options => {
        assert.equal(options.url, TEMPLATE_PRIZE_URL);
        assert.deepEqual(JSON.parse(options.body), { activityId: ACT_DRAW, touchCode: TOUCH_CODE });
        return response({ code: "0", data: { skuCode: "SKU_500MB", skuName: "" } });
      },
      options => {
        assert.equal(options.url, ORDER_LIST_URL);
        assert.deepEqual(JSON.parse(options.body), { activityIds: [ACT_V45, ACT_DRAW] });
        return response({ code: "0", data: { total: 2, activityOrderDTO: { [ACT_DRAW]: [{ skuCode: NO_PRIZE_SKU, skuName: "谢谢惠顾" }, { skuCode: "SKU_500MB", skuName: "500MB日包" }] } } });
      }
    ]
  });

  assert.equal(r.calls.length, 12);
  const text = finalText(r);
  assert.match(text, /打卡成功 ✅（第 2\/7 天）/);
  assert.match(text, /网龄等级：V4/);
  assert.match(text, /已抽 2 次（谢谢惠顾、500MB日包）/);
  assert.match(text, /累计 2 件（其中中奖 1 件）/);

  // 20:35 兜底班次：当天已完成，零请求、零通知静默跳过
  const r2 = await execute({ stored: r.stored, now: TIME + 12 * 3600000 });
  assert.equal(r2.calls.length, 0);
  assert.equal(r2.notices.length, 0);
});

test("read-only reuse of cmcc_signin_profile_v1 and fresh cookie UID avoids autoLogin", async () => {
  const initial = storedSharedProfile({ cookie: "JSESSIONID=fixture-jsid-private; UID=" + UID });
  const r = await execute({
    stored: initial,
    responses: [
      loginOkResponse(),
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } }),
      response({ code: "0", data: { dayRemainNum: 0, shareTaskDone: true } }),
      response({ code: "0", data: { total: 0, activityOrderDTO: {} } })
    ]
  });
  assert.equal(r.calls.length, 5);
  assert.equal(r.calls[0].url, LOGIN_URL);
  assert.equal(r.stored[SHARED_PROFILE], initial[SHARED_PROFILE]); // 绝不改写 cmcc_signin_profile_v1
  assert.match(finalText(r), /今日已打卡 ✅/);
});

test("rejected reusable UID records failedHash and falls back to autoLogin mint", async () => {
  const initial = storedSharedProfile({ cookie: "JSESSIONID=fixture-jsid-private; UID=" + UID });
  const r = await execute({
    stored: initial,
    responses: [
      response({ code: "0110508102", message: "统一门户认证系统异常" }), // 旧 UID 换票被拒
      mintOkResponse(UID2),                                              // 回退现签拿新 UID2
      loginOkResponse(),
      response({ code: "0", data: { level: "V1" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } }),
      response({ code: "0", data: { dayRemainNum: 0 } }),
      response({ code: "0", data: { total: 0, activityOrderDTO: {} } })
    ]
  });
  assert.equal(r.calls[0].url, LOGIN_URL);
  assert.equal(r.calls[1].url, NATIVE);
  assert.equal(r.calls[2].url, LOGIN_URL);
  assert.match(finalText(r), /今日已打卡 ✅/);
  const st = JSON.parse(r.stored[STATE]);
  assert.equal(st.uids[fpOf(PHONE)].uid, UID2);
  assert.equal(st.uids[fpOf(PHONE)].failedHash, "");
});

test("cached User-Token expiry transparently re-mints once on initial query", async () => {
  const r = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()) },
    responses: [
      response({ code: "40", message: "无权限" }),
      mintOkResponse(),
      loginOkResponse(),
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } }),
      response({ code: "0", data: { dayRemainNum: 0 } }),
      response({ code: "0", data: { total: 0, activityOrderDTO: {} } })
    ]
  });
  assert.equal(r.calls[0].url, GROWTH_URL);
  assert.equal(r.calls[1].url, NATIVE);
  assert.equal(r.calls[2].url, LOGIN_URL);
  assert.match(finalText(r), /今日已打卡 ✅/);
});

test("manual cmcc_qd7_mint_json wrapper works without capture", async () => {
  const r = await execute({
    stored: {
      [MANUAL_MINT]: JSON.stringify({ mint: template(PHONE), label: "主号" }),
      cmcc_qd7_draw: "false"
    },
    responses: [
      mintOkResponse(),
      loginOkResponse(),
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } })
    ]
  });
  assert.equal(r.calls.length, 4);
  assert.match(finalText(r), /今日已打卡 ✅/);
  assert.match(finalText(r), /已按 cmcc_qd7_draw=false 跳过抽奖/);
});

test("mint gates block without requests: interval, daily cap, risk silence; stale non-risk silence is cleared", async () => {
  const fp = fpOf(PHONE);
  const nowSec = Math.floor(TIME / 1000);

  for (const [label, patch, pattern] of [
    ["10min interval", { lastTs: nowSec - 120, count: 1 }, /不足 10 分钟/],
    ["daily cap 3", { lastTs: nowSec - 3600, count: 3 }, /已达上限 3 次/],
    ["risk 214103 silence", { blockedUntil: nowSec + 3600, blockedCode: "214103" }, /风控静默期/]
  ]) {
    const st = { version: 1, day: DAY, accounts: {}, mint: { [fp]: { day: DAY, lastTs: 0, count: 0, blockedUntil: 0, blockedCode: "", ...patch } }, sessions: {}, uids: {} };
    const r = await execute({ stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(st) } });
    assert.equal(r.calls.length, 0, label);
    assert.match(finalText(r), pattern, label);
  }

  // 历史非风控码 213245 不应阻塞，会被自动清除
  const staleSt = { version: 1, day: DAY, accounts: {}, mint: { [fp]: { day: DAY, lastTs: 0, count: 0, blockedUntil: nowSec + 3600, blockedCode: "213245" } }, sessions: {}, uids: {} };
  const rCleared = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(staleSt), cmcc_qd7_draw: "false" },
    responses: [mintOkResponse(), loginOkResponse(), response({ code: "0", data: { level: "V2" } }), response({ code: "0", data: { clockInDateList: [DAY] } })]
  });
  assert.equal(rCleared.calls[0].url, NATIVE);
  assert.equal(JSON.parse(rCleared.stored[STATE]).mint[fp].blockedUntil, 0);
});

test("mint risk code 214103 writes 24h cross-day silence and does not retry", async () => {
  const fp = fpOf(PHONE);
  const r = await execute({
    stored: storedOwnProfile(),
    responses: [response(encryptCbc(JSON.stringify({ retCode: "214103" }), RESPKEY))]
  });
  assert.equal(r.calls.length, 1);
  assert.match(finalText(r), /现签限频静默/);
  const st = JSON.parse(r.stored[STATE]);
  assert.equal(st.mint[fp].blockedCode, "214103");
  assert.ok(st.mint[fp].blockedUntil >= Math.floor(TIME / 1000) + 86400 - 5);

  // 次日零点之后 accounts 重置，但 214103 静默窗口仍跨日生效！
  const nextDay = execute({ stored: r.stored, now: TIME + 20 * 3600000 });
  const rNext = await nextDay;
  assert.equal(rNext.calls.length, 0);
  assert.match(finalText(rNext), /风控静默期/);
});

for (const [code, pattern] of [["213245", /通道临时不可用/], ["110001", /网络\/设备绑定/]]) {
  test("mint external code " + code + " does not retry, does not write silence, and keeps template", async () => {
    const r = await execute({
      stored: storedOwnProfile(),
      responses: [response(encryptCbc(JSON.stringify({ retCode: code }), RESPKEY))]
    });
    assert.equal(r.calls.length, 1);
    assert.match(finalText(r), pattern);
    assert.match(finalText(r), /模板无需重抓/);
    assert.equal(JSON.parse(r.stored[STATE]).mint[fpOf(PHONE)].blockedUntil, 0);
  });
}

test("mint transient 502 retries 3 times then rolls back daily quota", async () => {
  const r = await execute({
    stored: storedOwnProfile(),
    responses: [response("<html>502</html>", 502), response("<html>502</html>", 502), response("<html>502</html>", 502)]
  });
  assert.equal(r.calls.length, 3);
  assert.match(finalText(r), /瞬时不可用/);
  const ms = JSON.parse(r.stored[STATE]).mint[fpOf(PHONE)];
  assert.equal(ms.count, 0);
  assert.equal(ms.lastTs, 0);
});

test("clock-in truth comes only from verification query: timeout does not retry, empty verify fails, 1000007074 explains tier", async () => {
  // 1) 提交超时但不重发，复核已签则判成功
  const rTimeout = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_draw: "false" },
    timeoutFast: true,
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [] } }),
      () => new Promise(() => {}),
      response({ code: "0", data: { clockInDateList: [DAY] } })
    ]
  });
  assert.equal(rTimeout.calls.filter(c => c.url === TEMPLATE_PRIZE_URL).length, 1);
  assert.match(finalText(rTimeout), /打卡成功 ✅/);

  // 2) 提交返回 0 但复核仍为空 → 判未完成，不记 signed
  const rEmpty = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_draw: "false" },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [] } }),
      response({ code: "0", data: {} }),
      response({ code: "0", data: { clockInDateList: [] } })
    ]
  });
  assert.match(finalText(rEmpty), /打卡未完成/);
  assert.equal(JSON.parse(rEmpty.stored[STATE]).accounts[fpOf(PHONE)].signed, false);

  // 3) 提交返回 1000007074 + 复核为空 → 点出网龄档位不符
  const rNotElig = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_draw: "false" },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [] } }),
      response({ code: "1000007074", message: "不符合条件" }),
      response({ code: "0", data: { clockInDateList: [] } })
    ]
  });
  assert.match(finalText(rNotElig), /不符合当前网龄档位/);

  // 4) 复核查询失败 → 打卡结果待确认，不记 signed
  const rVerifyFail = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_draw: "false" },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [] } }),
      response({ code: "0", data: {} }),
      response("<html>error</html>", 503)
    ]
  });
  assert.match(finalText(rVerifyFail), /打卡结果待确认/);
  assert.equal(JSON.parse(rVerifyFail.stored[STATE]).accounts[fpOf(PHONE)].signed, false);
});

test("share task failure does not block drawing; draw 203 preserves confirmed clock-in", async () => {
  const rShareFail = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()) },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } }),
      response({ code: "0", data: { dayRemainNum: 1, shareTaskDone: false } }),
      response({ code: "500", message: "失败" }),
      response({ code: "0", data: { skuCode: NO_PRIZE_SKU, skuName: "谢谢惠顾" } }),
      response({ code: "0", data: { total: 1, activityOrderDTO: {} } })
    ]
  });
  assert.match(finalText(rShareFail), /今日已打卡 ✅/);
  assert.match(finalText(rShareFail), /已抽 1 次（谢谢惠顾）/);
  assert.match(finalText(rShareFail), /分享任务未完成/);

  const rDraw203 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()) },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } }),
      response({ code: "0", data: { dayRemainNum: 1, shareTaskDone: true } }),
      response({ code: "203", message: "活动太火爆" })
    ]
  });
  assert.match(finalText(rDraw203), /打卡已确认，抽奖未完成/);
  const entry = JSON.parse(rDraw203.stored[STATE]).accounts[fpOf(PHONE)];
  assert.equal(entry.signed, true);
  assert.equal(entry.drawDone, false);
});

test("cmcc_qd7_clockin=false skips clock-in write and never marks day complete", async () => {
  const r = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_clockin: "false" },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [] } }),
      response({ code: "0", data: { dayRemainNum: 0, shareTaskDone: true } }),
      response({ code: "0", data: { total: 0, activityOrderDTO: {} } })
    ]
  });
  assert.equal(r.calls.filter(c => c.url === TEMPLATE_PRIZE_URL).length, 0);
  assert.match(finalText(r), /已按 cmcc_qd7_clockin=false 跳过打卡/);
  assert.equal(JSON.parse(r.stored[STATE]).accounts[fpOf(PHONE)].signed, false);
});

test("profile change during execution or Beijing midnight rollover aborts write safely", async () => {
  const fresh = storedOwnProfile({ phone: PHONE2 })[PROFILE];
  const rChanged = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_draw: "false" },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      (_opts, controls) => {
        controls.stored[PROFILE] = fresh;
        return response({ code: "0", data: { clockInDateList: [] } });
      }
    ]
  });
  assert.equal(rChanged.calls.filter(c => c.url === TEMPLATE_PRIZE_URL).length, 0);
  assert.match(finalText(rChanged), /登录模板已变化/);

  const rMidnight = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_draw: "false" },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      (_opts, controls) => {
        controls.advance(16 * 3600000);
        return response({ code: "0", data: { clockInDateList: [] } });
      }
    ]
  });
  assert.equal(rMidnight.calls.filter(c => c.url === TEMPLATE_PRIZE_URL).length, 0);
  assert.match(finalText(rMidnight), /跨越北京时间零点/);
});

test("skip_if_done=false forces a fresh query even after day completion", async () => {
  const fp = fpOf(PHONE);
  const doneState = cachedSessionState(PHONE, {
    accounts: { [fp]: { day: DAY, signed: true, signedDays: 3, drawDone: true, drawn: 2, checkedAt: TIME - 1000 } }
  });
  const rSkipped = await execute({ stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(doneState) } });
  assert.equal(rSkipped.calls.length, 0);
  assert.equal(rSkipped.notices.length, 0);

  const rForced = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(doneState), cmcc_qd7_skip_if_done: "false", cmcc_qd7_draw: "false" },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: ["20261202", "20261203", DAY] } })
    ]
  });
  assert.equal(rForced.calls.length, 2);
  assert.match(finalText(rForced), /今日已打卡 ✅（第 3\/7 天）/);
});

test("growth query failure falls back to V0-V3 activity; 1000007038 and 10 both defer to verification", async () => {
  const r = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_draw: "false" },
    responses: [
      response({ code: "500", message: "服务波动" }),
      options => {
        assert.deepEqual(JSON.parse(options.body), { activityId: ACT_NON_V45 });
        return response({ code: "0", data: { clockInDateList: [] } });
      },
      options => {
        assert.equal(JSON.parse(options.body).activityId, ACT_NON_V45);
        return response({ code: "1000007038", message: "已打卡" });
      },
      response({ code: "0", data: { clockInDateList: [DAY] } })
    ]
  });
  assert.match(finalText(r), /按 V0-V3 活动处理/);
  assert.match(finalText(r), /打卡成功 ✅/);
  assert.match(finalText(r), /已随打卡下发/);

  const rCode10 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()), cmcc_qd7_draw: "false" },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [] } }),
      response({ code: "10", message: "领取失败" }),
      response({ code: "0", data: { clockInDateList: [DAY] } })
    ]
  });
  assert.match(finalText(rCode10), /打卡成功 ✅/);
  assert.doesNotMatch(finalText(rCode10), /已随打卡下发/);
});

test("clock-in 203 rate-limit, draw 1000007041 done, draw budget cutoff, mint 420000 and prize text sanitization", async () => {
  // 1) 打卡 203 限流
  const r203 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()) },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [] } }),
      response({ code: "203", message: "活动太火爆" })
    ]
  });
  assert.equal(r203.calls.length, 3);
  assert.match(finalText(r203), /打卡被限流/);
  assert.equal(JSON.parse(r203.stored[STATE]).accounts[fpOf(PHONE)].signed, false);

  // 2) 抽奖 1000007041 当日无机会 → 正常标 drawDone=true；且对含凭据形态的奖品名做安全收口
  const rDrawDone = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()) },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } }),
      response({ code: "0", data: { dayRemainNum: 2, shareTaskDone: true } }),
      response({ code: "0", data: { skuCode: "SKU_X", skuName: "User-Token=" + USER_TOKEN } }),
      response({ code: "1000007041", message: "当日已无参与机会" }),
      response({ code: "0", data: { total: 1, activityOrderDTO: {} } })
    ]
  });
  assert.match(finalText(rDrawDone), /今日已打卡 ✅/);
  assert.match(finalText(rDrawDone), /已抽 1 次（奖品）/);
  assert.equal(JSON.parse(rDrawDone.stored[STATE]).accounts[fpOf(PHONE)].drawDone, true);

  // 3) 抽奖中途时间预算不足 → 副标题提示抽奖未完成，不标 drawDone
  const rDrawBudget = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedSessionState()) },
    responses: [
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } }),
      response({ code: "0", data: { dayRemainNum: 2, shareTaskDone: true } }),
      (_opts, controls) => {
        controls.advance(48500);
        return response({ code: "0", data: { skuCode: NO_PRIZE_SKU, skuName: "谢谢惠顾" } });
      }
    ]
  });
  assert.match(finalText(rDrawBudget), /打卡已确认，抽奖未完成/);
  assert.equal(JSON.parse(rDrawBudget.stored[STATE]).accounts[fpOf(PHONE)].drawDone, false);

  // 4) autoLogin 返回 420000 → 登录态已失效
  const r420 = await execute({
    stored: storedOwnProfile(),
    responses: [response(encryptCbc(JSON.stringify({ retCode: "420000" }), RESPKEY))]
  });
  assert.match(finalText(r420), /登录态已失效/);
  assert.match(finalText(r420), /其它设备会话占用/);
});

test("account loading priority is manual > own > shared", async () => {
  const manualTpl = template(PHONE2);
  const r = await execute({
    stored: {
      ...storedOwnProfile({ phone: PHONE }),
      ...storedSharedProfile({ phone: PHONE }),
      [MANUAL_MINT]: JSON.stringify(manualTpl),
      cmcc_qd7_draw: "false"
    },
    responses: [
      options => {
        assert.equal(decryptCbc(options.body), JSON.stringify(manualTpl));
        return mintOkResponse();
      },
      loginOkResponse(),
      response({ code: "0", data: { level: "V2" } }),
      response({ code: "0", data: { clockInDateList: [DAY] } })
    ]
  });
  assert.match(finalText(r), /今日已打卡 ✅/);
});

