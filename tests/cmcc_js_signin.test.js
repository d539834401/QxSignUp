const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../cmcc_js_signin.js"), "utf8");
const conf = fs.readFileSync(path.join(__dirname, "../cmcc_js_signin.conf"), "utf8");

const PROFILE = "cmcc_js_profile_v1";
const SHARED_QD7 = "cmcc_qd7_profile_v1";
const SHARED_CMCC = "cmcc_signin_profile_v1";
const MANUAL_MINT = "cmcc_js_mint_json";
const STATE = "cmcc_js_state_v1";

const PHONE = "15900000088"; // 合成测试数据，不使用真实账号
const PHONE2 = "15900000099";
const NATIVE = "https://client.app.coc.10086.cn/biz-orange/LN/uamonekeylogin/autoLogin";
const BIGNET = "https://client.app.coc.10086.cn/leadeon-abilityopen-biz/BN/obtainToken/getBigNetToken";
const ACTION = "https://wap.js.10086.cn/nact/action.do";
const ACTIVITY_URL = "https://wap.js.10086.cn/nact/resource/2510/html/index.html";

const TIME = Date.parse("2026-12-04T00:47:00Z"); // 北京时间 2026-12-04 08:47:00
const DAY = "20261204";
const UA = "ChinaMobile/12.5.8 fixture-iOS";
const REQKEY = "tVkdaRWRY0ZkV1Vr";
const RESPKEY = "RYV0hCV1lV25KYVJ";
const IV = "VjFSQ1ZtVkQxRTlQ";
const TOKKEY = "bAIgvwAuA4tbDr9d";
const TOKIV = "9791027341711819";

const JSID = "00000000-1111-4222-8333-fixture00001";
const JSID2 = "99999999-1111-4222-8333-fixture00002";
const UID = "mhrz00112233445566778899aabbccdd";
const UID2 = "mhrz99887766554433221100ffeeddcc";
const RAW_GW_COOKIE = `JSESSIONID=${JSID}; UID=${UID}; Comment=SessionServer-unity; Path=/;HTTPOnly; ticketID=POD9; Secure`;
const RAW_GW_COOKIE2 = `JSESSIONID=${JSID2}; UID=${UID2}; Comment=SessionServer-unity; Path=/;HTTPOnly; ticketID=POD9; Secure`;
const JT_TOKEN = "YZsidssolgfixture0123456789abcdef01234567";
const CMTOKEN = "B0919ssoid000000000020261204084700fixture@js.ac.10086.cn";
const NACT_JSID = "FIXTURE0000000000000000000000001.Managed_8007";
const FULL_LOTTERY_CODE = "fixture-fullsign-secret-code-99887766";
const FULL_LOTTERY_CODE2 = "fixture-fullsign-secret-code-55443322";

function encryptCbc(text, key = REQKEY, iv = IV) {
  const cipher = crypto.createCipheriv("aes-128-cbc", Buffer.from(key), Buffer.from(iv));
  return Buffer.concat([cipher.update(text, "utf8"), cipher.final()]).toString("base64");
}
function decryptCbc(text, key = REQKEY, iv = IV) {
  const cipher = crypto.createDecipheriv("aes-128-cbc", Buffer.from(key), Buffer.from(iv));
  return Buffer.concat([cipher.update(Buffer.from(text, "base64")), cipher.final()]).toString("utf8");
}
function md5(text) {
  return crypto.createHash("md5").update(text).digest("hex");
}

function template(phone = PHONE, prov = "250") {
  return {
    tel: phone,
    prov,
    city: "0510",
    cv: "12.5.8",
    sv: "27.0.1",
    nt: "3",
    sn: "iPhone18,3",
    imei: "FIXTUREIMEI00000000000000000001",
    ctid: "FIXTURECTID00000000000000000001F",
    en: "0",
    sp: "1206x2622",
    cid: "1111222233334444555566667777888899990000aaaabbbbccccddddeeeeffff",
    xk: "a1b2c3d4".repeat(9),
    xc: "B2000",
    ak: "AABBCCDDEEFF0011223344556677889900112233",
    sb: "apple",
    st: 2,
    reqBody: { cellNum: "fixture-rsa-encrypted-cellnum-" + "z".repeat(120) }
  };
}

function fpOf(phone = PHONE) {
  return md5("phone:" + phone).slice(0, 12);
}

function expectedMyWay(tpl = template()) {
  const h = md5("js_act2510_fp:" + tpl.cid);
  return h.slice(0, 4) + "a" + h.slice(4, 8) + "b" + h.slice(8);
}

function storedOwnProfile({ phone = PHONE, prov = "250", cookie = "", url = NATIVE, plain } = {}) {
  const p = plain || JSON.stringify(template(phone, prov));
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

function storedSharedProfile(key, { phone = PHONE, prov = "250", cookie = "", url = NATIVE } = {}) {
  return {
    [key]: JSON.stringify({
      version: 1,
      phone,
      native: { url, plain: JSON.stringify(template(phone, prov)), userAgent: UA, cookie }
    })
  };
}

function response(body, statusCode = 200, headers = {}) {
  return { statusCode, headers, body: typeof body === "string" ? body : JSON.stringify(body) };
}

function mintOkResponse(rawCookie = RAW_GW_COOKIE) {
  return response(
    encryptCbc(JSON.stringify({ retCode: "000000", retDesc: "SUCCESS", rspBody: { provinceCode: "250" } }), RESPKEY),
    200,
    { "Set-Cookie": rawCookie }
  );
}

function bigNetOkResponse(token = JT_TOKEN) {
  return response(
    encryptCbc(JSON.stringify({ retCode: "000000", retDesc: "SUCCESS", rspBody: { token } }), RESPKEY),
    200
  );
}

function jtLoginOkResponse(cmtoken = CMTOKEN, jsid = NACT_JSID) {
  return response(
    { continue: true, errorCode: "", resultCode: "1", resultMsg: "authLogin success", resultObj: { sc: cmtoken }, success: true },
    200,
    {
      "Set-Cookie": [
        `JSESSIONID=${jsid}; Path=/; HttpOnly`,
        `cmtokenid=${cmtoken}; Domain=10086.cn; Path=/`,
        "CM_ORG_LOG=N!1!3; Domain=.js.10086.cn; Path=/"
      ]
    }
  );
}

function indexPageOkResponse(overrides = {}) {
  return response({
    continue: true,
    errorCode: "",
    resultCode: "1",
    success: true,
    resultObj: {
      isLogin: true,
      isApp: true,
      isBlack: false,
      isSignToday: false,
      today: DAY,
      monthSignCnt: 0,
      flowPendingMb: 0,
      isShowWeekendGift: false,
      isHasMulti: false,
      ...overrides
    }
  });
}

function doSignOkResponse(overrides = {}) {
  return response({
    continue: true,
    errorCode: "",
    resultCode: "1",
    success: true,
    resultObj: {
      isLogin: true,
      isApp: true,
      isSignToday: true,
      today: DAY,
      monthSignCnt: 1,
      flowPendingMb: 275,
      signJumpFlag: true,
      prize: { awardName: "275MB国内通用流量", isWin: "1", lotteryCode: "fixture-lc" },
      ...overrides
    }
  });
}

function challengeOkResponse(overrides = {}) {
  return response({
    continue: true,
    errorCode: "",
    resultCode: "1",
    success: true,
    resultObj: {
      isLogin: true,
      isApp: true,
      show: true,
      currentDays: 1,
      targetDays: 14,
      rewardAmount: "1888MB",
      state: "unreached",
      ...overrides
    }
  });
}

function allPrizeOkResponse(logAllPrizeList = [], overrides = {}) {
  return response({
    continue: true,
    errorCode: "",
    resultCode: "1",
    success: true,
    resultObj: {
      isLogin: true,
      isApp: true,
      hasNotReceiveFullSign: logAllPrizeList.some(item => String(item.type) === "5"),
      hasNotReceiveFullSignCnt: logAllPrizeList.filter(item => String(item.type) === "5").length,
      logAllPrizeList,
      ...overrides
    }
  });
}

function receiveFullSignOkResponse({ fullFlow = 1024, addedFlow = 188, lotteryCode = FULL_LOTTERY_CODE, flowPendingMb, errorCode = "" } = {}) {
  const resultObj = {
    isLogin: true,
    isApp: true,
    errorCode,
    receiveFullPrize: { fullFlow, addedFlow, lotteryCode }
  };
  if (flowPendingMb !== undefined) resultObj.flowPendingMb = flowPendingMb;
  return response({ continue: true, errorCode: "", resultCode: "1", success: true, resultObj });
}

function parseForm(body) {
  const out = {};
  for (const part of String(body || "").split("&")) {
    if (!part) continue;
    const idx = part.indexOf("=");
    if (idx === -1) out[decodeURIComponent(part)] = "";
    else out[decodeURIComponent(part.slice(0, idx))] = decodeURIComponent(part.slice(idx + 1));
  }
  return out;
}

function cachedNactState(phone = PHONE, extra = {}) {
  const fp = fpOf(phone);
  return {
    version: 1,
    day: DAY,
    accounts: {},
    mint: {},
    appSessions: {},
    nactSessions: {
      [fp]: {
        cookies: { JSESSIONID: NACT_JSID, cmtokenid: CMTOKEN, CM_ORG_LOG: "N!1!3" },
        createdAt: TIME - 60000
      }
    },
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
    const tpl = template(PHONE);
    for (const secret of [
      PHONE, PHONE2, JSID, JSID2, UID, UID2, JT_TOKEN, CMTOKEN, NACT_JSID,
      FULL_LOTTERY_CODE, FULL_LOTTERY_CODE2,
      tpl.xk, tpl.reqBody.cellNum, expectedMyWay(tpl)
    ]) {
      assert.ok(!output.includes(secret), "Credential leaked to output: " + secret);
    }
    assert.ok(!JSON.stringify(logs).includes("https://"), "Raw URL leaked to logs");
    for (const options of calls) {
      assert.match(
        options.url,
        /^https:\/\/(?:wap\.js\.10086\.cn\/nact\/action\.do|client\.app\.coc\.10086\.cn\/(?:biz-orange\/LN\/(?:uamonekeylogin|uamrandcodelogin)\/autoLogin|leadeon-abilityopen-biz\/BN\/obtainToken\/getBigNetToken))/
      );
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

test("AES-128-CBC and MD5 agree with node:crypto and mywaytoopen matches act_main format", async () => {
  const r = await execute({ request: { method: "OPTIONS" } });
  for (const text of ["", "abc", "江苏移动2510签到🎉", "a".repeat(16), RAW_GW_COOKIE, JSON.stringify(template())]) {
    const cbc = vm.runInContext(`aesEncrypt(${JSON.stringify(text)},${JSON.stringify(REQKEY)},${JSON.stringify(IV)})`, r.context);
    assert.equal(cbc, encryptCbc(text));
    assert.equal(vm.runInContext(`aesDecrypt(${JSON.stringify(cbc)},${JSON.stringify(REQKEY)},${JSON.stringify(IV)})`, r.context), text);
    assert.equal(vm.runInContext(`md5(${JSON.stringify(text)})`, r.context), md5(text));
  }
  const myway = vm.runInContext(`buildMyWayToOpen({ tpl: ${JSON.stringify(template())}, fp: "0123456789ab" })`, r.context);
  assert.equal(myway.length, 34);
  assert.equal(myway[4], "a");
  assert.equal(myway[9], "b");
  assert.equal(myway, expectedMyWay());
});

test("capture saves valid autoLogin template, ignores invalid/duplicate, and warns on non-JS province", async () => {
  const enc = encryptCbc(JSON.stringify(template()));
  const first = await execute({
    request: { method: "POST", url: NATIVE, headers: { "User-Agent": UA, Cookie: RAW_GW_COOKIE }, body: enc }
  });
  assert.equal(first.notices.length, 1);
  assert.match(finalText(first), /参数获取完整/);
  const saved = JSON.parse(first.stored[PROFILE]);
  assert.equal(saved.phone, PHONE);
  assert.equal(saved.native.cookie, RAW_GW_COOKIE);

  // 重复抓取相同模板不重复通知
  const dup = await execute({
    stored: first.stored,
    request: { method: "POST", url: NATIVE, headers: { "User-Agent": UA, Cookie: RAW_GW_COOKIE }, body: enc }
  });
  assert.equal(dup.notices.length, 0);

  // 无效密文不覆盖已保存配置且静默日志
  const bad = await execute({
    stored: first.stored,
    request: { method: "POST", url: NATIVE, headers: { "User-Agent": UA }, body: "not-valid-base64!!!" }
  });
  assert.equal(bad.notices.length, 0);
  assert.equal(bad.stored[PROFILE], first.stored[PROFILE]);

  // 非江苏省份模板抓取时给出提醒
  const otherProv = await execute({
    request: { method: "POST", url: NATIVE, headers: { "User-Agent": UA }, body: encryptCbc(JSON.stringify(template(PHONE, "571"))) }
  });
  assert.match(finalText(otherProv), /仅适用于江苏移动（250）/);
});

test("rejects non-Jiangsu template before any network request", async () => {
  const r = await execute({ stored: storedOwnProfile({ prov: "571" }) });
  assert.equal(r.calls.length, 0);
  assert.match(finalText(r), /仅适用于江苏移动（prov=250）/);
});

test("full cold-start flow: autoLogin -> getBigNetToken -> jtTokenLogin -> initIndexPage -> doSign -> verify -> challenge", async () => {
  const tpl = template();
  const myway = expectedMyWay(tpl);
  const r = await execute({
    stored: storedOwnProfile(),
    responses: [
      // 1. autoLogin
      opts => {
        assert.equal(opts.url, NATIVE);
        const plain = decryptCbc(opts.body, REQKEY, IV);
        assert.equal(JSON.parse(plain).tel, PHONE);
        assert.equal(opts.headers.xs, md5(NATIVE + "_" + plain + "_Leadeon/SecurityOrganization"));
        const tokPlain = decryptCbc(opts.headers["x-token"], TOKKEY, TOKIV);
        assert.match(tokPlain, new RegExp(`^${tpl.xk}_/biz-orange/LN/uamonekeylogin/autoLogin_\\d+_\\d{8}$`));
        const jsid = opts.headers.Cookie.match(/JSESSIONID=([^;\s]+)/)[1];
        assert.equal(opts.headers["x-sign"], md5(opts.headers["x-token"] + "_" + opts.headers["x-time"] + "_" + opts.headers["x-nonce"] + "_" + jsid));
        return mintOkResponse(RAW_GW_COOKIE);
      },
      // 2. getBigNetToken（精确核验 t=MD5(RAW_GW_COOKIE)、x-sign、xs、reqBody）
      opts => {
        assert.equal(opts.url, BIGNET);
        assert.equal(opts.headers.Cookie, RAW_GW_COOKIE);
        const plain = decryptCbc(opts.body, REQKEY, IV);
        const bodyObj = JSON.parse(plain);
        assert.equal(bodyObj.t, md5(RAW_GW_COOKIE));
        assert.equal(bodyObj.tel, PHONE);
        assert.equal(bodyObj.prov, "250");
        assert.deepEqual(bodyObj.reqBody, {
          sourceid: "039014",
          appId: "",
          url: ACTIVITY_URL,
          cellNum: PHONE
        });
        assert.equal(opts.headers.xs, md5(BIGNET + "_" + plain + "_Leadeon/SecurityOrganization"));
        const tokPlain = decryptCbc(opts.headers["x-token"], TOKKEY, TOKIV);
        assert.match(tokPlain, new RegExp(`^${tpl.xk}_/leadeon-abilityopen-biz/BN/obtainToken/getBigNetToken_\\d+_\\d{8}$`));
        assert.equal(opts.headers["x-sign"], md5(opts.headers["x-token"] + "_" + opts.headers["x-time"] + "_" + opts.headers["x-nonce"] + "_" + JSID));
        return bigNetOkResponse(JT_TOKEN);
      },
      // 3. jtTokenLogin
      opts => {
        assert.equal(opts.url, ACTION);
        assert.equal(opts.headers.hgvhv, myway);
        assert.match(opts.headers["User-Agent"], /leadeon\/12\.5\.8\/CMCCIT/);
        assert.ok(opts.headers.Cookie.includes("mywaytoopen=" + myway));
        const form = parseForm(opts.body);
        assert.equal(form.reqUrl, "wapLogin");
        assert.equal(form.method, "jtTokenLogin");
        assert.equal(form.busiNum, "JTTokenLOGIN");
        assert.equal(form.jtToken, JT_TOKEN);
        assert.equal(form.loginType, "3");
        assert.equal(form.actCode, "2510");
        assert.equal(form.mywaytoopen, myway);
        return jtLoginOkResponse();
      },
      // 4. initIndexPage (未签)
      opts => {
        assert.equal(opts.url, ACTION);
        assert.ok(opts.headers.Cookie.includes("cmtokenid=" + CMTOKEN));
        assert.ok(opts.headers.Cookie.includes("JSESSIONID=" + NACT_JSID));
        const form = parseForm(opts.body);
        assert.equal(form.reqUrl, "act2510");
        assert.equal(form.method, "initIndexPage");
        assert.equal(form.isJtAPP, "true");
        return indexPageOkResponse({ isSignToday: false, monthSignCnt: 0, flowPendingMb: 0 });
      },
      // 5. doSign
      opts => {
        const form = parseForm(opts.body);
        assert.equal(form.reqUrl, "act2510");
        assert.equal(form.method, "doSign");
        assert.equal(form.fxmobile, "");
        return doSignOkResponse();
      },
      // 6. initIndexPage 复核
      opts => {
        const form = parseForm(opts.body);
        assert.equal(form.method, "initIndexPage");
        return indexPageOkResponse({ isSignToday: true, monthSignCnt: 1, flowPendingMb: 275 });
      },
      // 7. doGetAllPrize 检查待领满签
      opts => {
        const form = parseForm(opts.body);
        assert.equal(form.reqUrl, "act2510");
        assert.equal(form.method, "doGetAllPrize");
        assert.equal(form.type, "1");
        return allPrizeOkResponse([]);
      },
      // 8. initChallengeFloor
      opts => {
        const form = parseForm(opts.body);
        assert.equal(form.method, "initChallengeFloor");
        return challengeOkResponse({ currentDays: 1, targetDays: 14, rewardAmount: "1888MB" });
      }
    ]
  });

  assert.equal(r.calls.length, 8);
  const text = finalText(r);
  assert.match(text, /签到成功 ✅（本月第 1 天）/);
  assert.match(text, /275MB国内通用流量/);
  assert.match(text, /待提取流量值：275MB/);
  assert.match(text, /限时挑战：已签 1\/14 天（目标 1888MB）/);

  // 确认持久化了当日完成态、L1 缓存与 L2 缓存
  const state = JSON.parse(r.stored[STATE]);
  const fp = fpOf();
  assert.equal(state.accounts[fp].signed, true);
  assert.equal(state.accounts[fp].bonusDone, true);
  assert.equal(state.accounts[fp].fullSignDone, true);
  assert.equal(state.appSessions[fp].rawCookie, RAW_GW_COOKIE);
  assert.equal(state.nactSessions[fp].cookies.cmtokenid, CMTOKEN);

  // 同日再次执行应零请求、零通知静默跳过
  const second = await execute({ stored: r.stored });
  assert.equal(second.calls.length, 0);
  assert.equal(second.notices.length, 0);
});

test("reuses shared cmcc_qd7_profile_v1 and cmcc_signin_profile_v1 with native cookie (skips autoLogin)", async () => {
  for (const key of [SHARED_QD7, SHARED_CMCC]) {
    const r = await execute({
      stored: storedSharedProfile(key, { cookie: RAW_GW_COOKIE }),
      responses: [
        opts => { assert.equal(opts.url, BIGNET); return bigNetOkResponse(); },
        opts => { assert.equal(parseForm(opts.body).method, "jtTokenLogin"); return jtLoginOkResponse(); },
        opts => { assert.equal(parseForm(opts.body).method, "initIndexPage"); return indexPageOkResponse({ isSignToday: true, monthSignCnt: 5, flowPendingMb: 600 }); },
        opts => { assert.equal(parseForm(opts.body).method, "doGetAllPrize"); return allPrizeOkResponse([]); },
        opts => { assert.equal(parseForm(opts.body).method, "initChallengeFloor"); return challengeOkResponse({ show: false }); }
      ]
    });
    assert.equal(r.calls.length, 5);
    assert.match(finalText(r), /今日已签到 ✅（本月第 5 天）/);
    assert.match(finalText(r), /待提取流量值：600MB/);
  }
});

test("supports manual cmcc_js_mint_json (wrapped mint object) with highest priority", async () => {
  const r = await execute({
    stored: {
      ...storedOwnProfile({ phone: PHONE2 }),
      [MANUAL_MINT]: JSON.stringify({ mint: template(PHONE) }),
      [STATE]: JSON.stringify(cachedNactState(PHONE))
    },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 3, flowPendingMb: 400 }),
      allPrizeOkResponse([]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(r.calls.length, 3);
  assert.match(finalText(r), /今日已签到 ✅（本月第 3 天）/);
});

test("L1 cache auth failure falls back to L2 appSession before minting, and L2 failure falls back to L3 mint", async () => {
  // 场景 A：L1 失效但 L2 有效 -> 不调用 autoLogin
  const fp = fpOf();
  const stateWithL1L2 = cachedNactState(PHONE, {
    appSessions: {
      [fp]: { rawCookie: RAW_GW_COOKIE, jsessionId: JSID, uid: UID, updatedAt: TIME - 120000, failedHash: "" }
    }
  });
  const r1 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(stateWithL1L2) },
    responses: [
      // L1 initIndexPage 返回 isLogin: false
      indexPageOkResponse({ isLogin: false }),
      // 直接走 L2 getBigNetToken
      opts => { assert.equal(opts.url, BIGNET); return bigNetOkResponse(); },
      jtLoginOkResponse(),
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 2, flowPendingMb: 300 }),
      allPrizeOkResponse([]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(r1.calls.length, 6);
  assert.ok(r1.calls.every(c => c.url !== NATIVE), "Should not call autoLogin when L2 appSession works");

  // 场景 B：L2 getBigNetToken 返回会话失效 -> 标记 failedHash 并降级 L3 autoLogin
  const r2 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(stateWithL1L2) },
    responses: [
      indexPageOkResponse({ isLogin: false }),
      // L2 getBigNetToken 失败
      response(encryptCbc(JSON.stringify({ retCode: "400001", retDesc: "session expired" }), RESPKEY)),
      // 降级 L3 autoLogin 拿新网关会话
      mintOkResponse(RAW_GW_COOKIE2),
      // 用新网关会话调 getBigNetToken
      opts => {
        assert.equal(opts.url, BIGNET);
        assert.equal(opts.headers.Cookie, RAW_GW_COOKIE2);
        return bigNetOkResponse();
      },
      jtLoginOkResponse(),
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 2, flowPendingMb: 300 }),
      allPrizeOkResponse([]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(r2.calls.length, 8);
  const st2 = JSON.parse(r2.stored[STATE]);
  assert.equal(st2.appSessions[fp].rawCookie, RAW_GW_COOKIE2);
  assert.equal(st2.appSessions[fp].failedHash, "");
});

test("doSign network error or 500 never retries doSign, only verifies via initIndexPage", async () => {
  // 提交超时后复核发现服务端其实已签到 -> 报签到成功
  const r1 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      indexPageOkResponse({ isSignToday: false }),
      new Error("network timeout"),
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 4, flowPendingMb: 550 }),
      allPrizeOkResponse([]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(r1.calls.filter(c => parseForm(c.body).method === "doSign").length, 1);
  assert.match(finalText(r1), /签到成功 ✅（本月第 4 天）/);

  // 提交 500 后复核仍显示未签到 -> 报签到结果待确认，附带 open-url，且不标记当日完成
  const r2 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      indexPageOkResponse({ isSignToday: false }),
      response("502 Bad Gateway", 502),
      indexPageOkResponse({ isSignToday: false })
    ]
  });
  assert.equal(r2.calls.filter(c => parseForm(c.body).method === "doSign").length, 1);
  assert.match(finalText(r2), /签到结果待确认/);
  assert.equal(r2.notices[0][3]["open-url"], ACTIVITY_URL);
  assert.equal(JSON.parse(r2.stored[STATE]).accounts[fpOf()].signed, false);
});

test("doSign rate limit (-251010002) and OpenResty limit are classified without false credential invalidation", async () => {
  const r1 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      indexPageOkResponse({ isSignToday: false }),
      doSignOkResponse({ errorCode: "-251010002", isSignToday: false })
    ]
  });
  assert.match(finalText(r1), /签到被限流/);

  const r2 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      response({ limit: "openresty-limit-page-content", page: "<html>busy</html>" })
    ]
  });
  assert.match(finalText(r2), /外部通道或网络暂不可用/);
  assert.match(finalText(r2), /触发限流/);
});

test("claims multi-day lottery and weekend gift when flagged, respects cmcc_js_bonus=false, and isolates bonus failures", async () => {
  // 开启 bonus 且服务端标记可领
  const r1 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      indexPageOkResponse({ isSignToday: false, isShowWeekendGift: true }),
      doSignOkResponse({ isHasMulti: true, isShowWeekendGift: true }),
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 7, flowPendingMb: 700, isHasMulti: true, isShowWeekendGift: true }),
      opts => {
        assert.equal(parseForm(opts.body).method, "doSignMulti");
        return response({ continue: true, resultCode: "1", resultObj: { isLogin: true, isApp: true, flowPendingMb: 1200, prize: { awardName: "500MB国内通用流量" } } });
      },
      opts => {
        assert.equal(parseForm(opts.body).method, "getWeekendGift");
        return response({ continue: true, resultCode: "1", resultObj: { isLogin: true, isApp: true, flowPendingMb: 1500, prize: { awardName: "300MB周末流量" } } });
      },
      allPrizeOkResponse([]),
      challengeOkResponse({ show: false })
    ]
  });
  const text1 = finalText(r1);
  assert.match(text1, /多天抽奖：已领取（500MB国内通用流量）/);
  assert.match(text1, /周末礼：已领取（300MB周末流量）/);
  assert.match(text1, /待提取流量值：1500MB/);
  assert.equal(JSON.parse(r1.stored[STATE]).accounts[fpOf()].bonusDone, true);

  // 关闭 cmcc_js_bonus=false 时不调用 doSignMulti / getWeekendGift
  const r2 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()), cmcc_js_bonus: "false" },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 7, flowPendingMb: 700, isHasMulti: true, isShowWeekendGift: true }),
      allPrizeOkResponse([]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(r2.calls.length, 3);
  assert.match(finalText(r2), /跳过多天抽奖与周末礼/);

  // 附加权益遇到会话失效时不覆盖已确认的每日签到
  const r3 = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()), cmcc_js_full_sign: "false" },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 7, flowPendingMb: 700, isHasMulti: true }),
      response({ continue: true, resultCode: "1", resultObj: { isLogin: false, isApp: true } }),
      challengeOkResponse({ show: false })
    ]
  });
  assert.match(finalText(r3), /签到已确认，附加权益未领完/);
  assert.match(finalText(r3), /已保留签到结果/);
  const st3 = JSON.parse(r3.stored[STATE]);
  assert.equal(st3.accounts[fpOf()].signed, true);
  assert.equal(st3.accounts[fpOf()].bonusDone, false);
});

test("claims full-sign reward on day >= 2 for +188MB bonus, defers this-month/day-1 by default, and supports immediate mode", async () => {
  const fp = fpOf();

  // 场景 1：次月 4 日（dayOfMonth=4）存在上月未领满签（isThisMonth="0"）-> 自动调用 doReceiveFullSign 拿满 +188MB
  const rClaim = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 4, flowPendingMb: 500 }),
      allPrizeOkResponse([
        { type: "4", isThisMonth: "1", awardName: "275MB国内通用流量", lotteryCode: "ignored-daily" },
        { type: "5", isThisMonth: "0", awardName: "1024MB国内通用流量", lotteryCode: FULL_LOTTERY_CODE },
        { type: "5", isThisMonth: "0", awardName: "1024MB国内通用流量", lotteryCode: FULL_LOTTERY_CODE } // 重复去重
      ]),
      opts => {
        const form = parseForm(opts.body);
        assert.equal(form.reqUrl, "act2510");
        assert.equal(form.method, "doReceiveFullSign");
        assert.equal(form.lotteryCode, FULL_LOTTERY_CODE);
        return receiveFullSignOkResponse({ fullFlow: 1024, addedFlow: 188, lotteryCode: FULL_LOTTERY_CODE });
      },
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(rClaim.calls.filter(c => parseForm(c.body).method === "doReceiveFullSign").length, 1);
  assert.match(finalText(rClaim), /满签领奖：已领取 1 项（1024MB流量\+188MB加赠流量）/);
  assert.equal(JSON.parse(rClaim.stored[STATE]).accounts[fp].fullSignDone, true);

  // 场景 2：默认 wait_bonus=true 时，当月满签（isThisMonth="1"）暂留待次月 2 日领取 +188MB
  const rDeferThisMonth = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 31, flowPendingMb: 2000 }),
      allPrizeOkResponse([
        { type: "5", isThisMonth: "1", awardName: "1024MB国内通用流量", lotteryCode: FULL_LOTTERY_CODE }
      ]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(rDeferThisMonth.calls.filter(c => parseForm(c.body).method === "doReceiveFullSign").length, 0);
  assert.match(finalText(rDeferThisMonth), /为拿满次月 2 日起 \+188MB 加赠流量，本次暂留待领/);
  assert.equal(JSON.parse(rDeferThisMonth.stored[STATE]).accounts[fp].fullSignDone, true);

  // 场景 3：每月 1 日 08:47（北京时间），即使 wait_bonus=false 也避开 0-12 点禁领窗，且不标记 fullSignDone（留待 20:47 补领）
  const day1Morning = Date.parse("2026-12-01T00:47:00Z"); // 北京时间 2026-12-01 08:47
  const stateDay1Morning = {
    ...cachedNactState(PHONE),
    day: "20261201",
    nactSessions: { [fp]: { cookies: { JSESSIONID: NACT_JSID, cmtokenid: CMTOKEN }, createdAt: day1Morning - 60000 } }
  };
  const rNoonGuard = await execute({
    now: day1Morning,
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(stateDay1Morning), cmcc_js_full_sign_wait_bonus: "false" },
    responses: [
      indexPageOkResponse({ isSignToday: true, today: "20261201", monthSignCnt: 1, flowPendingMb: 200 }),
      allPrizeOkResponse([
        { type: "5", isThisMonth: "0", awardName: "1024MB国内通用流量", lotteryCode: FULL_LOTTERY_CODE }
      ]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(rNoonGuard.calls.filter(c => parseForm(c.body).method === "doReceiveFullSign").length, 0);
  assert.match(finalText(rNoonGuard), /每月 1 日 0–12 点暂不可领/);
  assert.equal(JSON.parse(rNoonGuard.stored[STATE]).accounts[fp].fullSignDone, false);

  // 场景 4：每月 1 日 20:47（北京时间），wait_bonus=false 时自动领取（+88MB）
  const day1Evening = Date.parse("2026-12-01T12:47:00Z"); // 北京时间 2026-12-01 20:47
  const stateDay1Evening = {
    ...cachedNactState(PHONE),
    day: "20261201",
    nactSessions: { [fp]: { cookies: { JSESSIONID: NACT_JSID, cmtokenid: CMTOKEN }, createdAt: day1Evening - 60000 } }
  };
  const rDay1Evening = await execute({
    now: day1Evening,
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(stateDay1Evening), cmcc_js_full_sign_wait_bonus: "false" },
    responses: [
      indexPageOkResponse({ isSignToday: true, today: "20261201", monthSignCnt: 1, flowPendingMb: 200 }),
      allPrizeOkResponse([
        { type: "5", isThisMonth: "0", awardName: "1024MB国内通用流量", lotteryCode: FULL_LOTTERY_CODE2 }
      ]),
      receiveFullSignOkResponse({ fullFlow: 1024, addedFlow: 88, lotteryCode: FULL_LOTTERY_CODE2 }),
      challengeOkResponse({ show: false })
    ]
  });
  assert.match(finalText(rDay1Evening), /满签领奖：已领取 1 项（1024MB流量\+88MB加赠流量）/);
  assert.equal(JSON.parse(rDay1Evening.stored[STATE]).accounts[fp].fullSignDone, true);

  // 场景 5：doReceiveFullSign 繁忙(-251040003) 时不覆盖已确认的每日签到，且留待下一轮补领
  const rBusy = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 4, flowPendingMb: 500 }),
      allPrizeOkResponse([
        { type: "5", isThisMonth: "0", awardName: "1024MB国内通用流量", lotteryCode: FULL_LOTTERY_CODE }
      ]),
      receiveFullSignOkResponse({ errorCode: "-251040003" }),
      challengeOkResponse({ show: false })
    ]
  });
  assert.match(finalText(rBusy), /签到已确认，附加权益未领完/);
  assert.match(finalText(rBusy), /尚有待领满签奖品未完成领取/);
  const stBusy = JSON.parse(rBusy.stored[STATE]);
  assert.equal(stBusy.accounts[fp].signed, true);
  assert.equal(stBusy.accounts[fp].fullSignDone, false);

  // 场景 6：cmcc_js_full_sign=false 跳过 doGetAllPrize
  const rOff = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()), cmcc_js_full_sign: "false" },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 4, flowPendingMb: 500 }),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(rOff.calls.filter(c => parseForm(c.body).method === "doGetAllPrize").length, 0);
  assert.match(finalText(rOff), /满签领奖：已按 cmcc_js_full_sign=false 跳过/);
});

test("stops safely when isBlack=true or date crosses midnight", async () => {
  const rBlack = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [indexPageOkResponse({ isSignToday: false, isBlack: true })]
  });
  assert.equal(rBlack.calls.length, 1);
  assert.match(finalText(rBlack), /账号受限，未提交签到/);

  const rDay = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [indexPageOkResponse({ isSignToday: false, today: "20261205" })]
  });
  assert.equal(rDay.calls.length, 1);
  assert.match(finalText(rDay), /活动日期与北京时间不一致/);
});

test("mint rate limits: 10-minute cooldown, daily max 3, risk silence window, and transient rollback", async () => {
  const fp = fpOf();

  // 10 分钟冷却
  const coolState = {
    version: 1, day: DAY, accounts: {}, appSessions: {}, nactSessions: {},
    mint: { [fp]: { day: DAY, lastTs: Math.floor(TIME / 1000) - 120, count: 1, blockedUntil: 0, blockedCode: "" } }
  };
  const rCool = await execute({ stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(coolState) } });
  assert.equal(rCool.calls.length, 0);
  assert.match(finalText(rCool), /现签限频静默/);
  assert.match(finalText(rCool), /不足 10 分钟/);

  // 每日上限 3 次
  const maxState = {
    version: 1, day: DAY, accounts: {}, appSessions: {}, nactSessions: {},
    mint: { [fp]: { day: DAY, lastTs: Math.floor(TIME / 1000) - 3600, count: 3, blockedUntil: 0, blockedCode: "" } }
  };
  const rMax = await execute({ stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(maxState) } });
  assert.equal(rMax.calls.length, 0);
  assert.match(finalText(rMax), /今日现签已达上限 3 次/);

  // 风险码 214100 自动静默 2 小时
  const rRisk = await execute({
    stored: storedOwnProfile(),
    responses: [response(encryptCbc(JSON.stringify({ retCode: "214100", retDesc: "risk" }), RESPKEY))]
  });
  assert.match(finalText(rRisk), /已静默 120 分钟/);
  const stRisk = JSON.parse(rRisk.stored[STATE]);
  assert.equal(stRisk.mint[fp].blockedCode, "214100");
  assert.ok(stRisk.mint[fp].blockedUntil > Math.floor(TIME / 1000) + 7000);

  // 瞬时故障重试后全败 -> 自动回滚现签额度
  const rRollback = await execute({
    stored: storedOwnProfile(),
    responses: [new Error("net1"), new Error("net2"), new Error("net3")]
  });
  assert.equal(rRollback.calls.length, 3);
  assert.match(finalText(rRollback), /已回滚本次现签额度/);
  assert.equal(JSON.parse(rRollback.stored[STATE]).mint[fp].count, 0);
});

test("handles guardAccount mutation, skip_if_done=false, gateway special codes, protocol drift, and settled bonus codes", async () => {
  // 1. 运行期间本机模板被改写 -> 立即中止不发后续请求
  const rMut = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      (_opts, controls) => {
        controls.stored[PROFILE] = JSON.stringify({ version: 1, fp: fpOf(PHONE2), phone: PHONE2, native: { url: NATIVE, plain: JSON.stringify(template(PHONE2)), userAgent: UA, cookie: "" } });
        return indexPageOkResponse({ isSignToday: false });
      }
    ]
  });
  assert.equal(rMut.calls.length, 1);
  assert.match(finalText(rMut), /本机登录模板已变化/);

  // 2. skip_if_done=false 时强制重查
  const fp = fpOf();
  const doneState = cachedNactState(PHONE, {
    accounts: { [fp]: { day: DAY, signed: true, bonusDone: true, fullSignDone: true, monthSignCnt: 8 } }
  });
  const rForce = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(doneState), cmcc_js_skip_if_done: "false" },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 8, flowPendingMb: 900 }),
      allPrizeOkResponse([]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.equal(rForce.calls.length, 3);
  assert.match(finalText(rForce), /今日已签到 ✅（本月第 8 天）/);

  // 3. 网关特定错误码分类：213245 / 110001 / 420000
  for (const [code, pattern] of [
    ["213245", /一键登录通道临时不可用/],
    ["110001", /切换手机蜂窝网络/],
    ["420000", /其它设备会话占用/]
  ]) {
    const rCode = await execute({
      stored: storedOwnProfile(),
      responses: [response(encryptCbc(JSON.stringify({ retCode: code, retDesc: "err" }), RESPKEY))]
    });
    assert.match(finalText(rCode), pattern);
  }

  // 4. 协议变化（缺 isSignToday 或 isApp=false）时不盲目提交签到
  const rDrift = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [response({ continue: true, resultCode: "1", resultObj: { isLogin: true, isApp: true, today: DAY } })]
  });
  assert.equal(rDrift.calls.length, 1);
  assert.match(finalText(rDrift), /缺少布尔值 isSignToday/);

  const rNotApp = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [indexPageOkResponse({ isApp: false })]
  });
  assert.equal(rNotApp.calls.length, 1);
  assert.match(finalText(rNotApp), /未识别为 App 环境/);

  // 5. 多天无机会(-251030001) 与 周末礼已领(-2510120004) 视为已结清
  const rSettled = await execute({
    stored: { ...storedOwnProfile(), [STATE]: JSON.stringify(cachedNactState()) },
    responses: [
      indexPageOkResponse({ isSignToday: true, monthSignCnt: 10, flowPendingMb: 1000, isHasMulti: true, isShowWeekendGift: true }),
      response({ continue: true, resultCode: "1", resultObj: { isLogin: true, isApp: true, errorCode: "-251030001" } }),
      response({ continue: true, resultCode: "1", resultObj: { isLogin: true, isApp: true, errorCode: "-2510120004" } }),
      allPrizeOkResponse([]),
      challengeOkResponse({ show: false })
    ]
  });
  assert.match(finalText(rSettled), /多天抽奖：今日无可领机会/);
  assert.match(finalText(rSettled), /周末礼：本周已领取/);
  assert.equal(JSON.parse(rSettled.stored[STATE]).accounts[fp].bonusDone, true);
  assert.equal(JSON.parse(rSettled.stored[STATE]).accounts[fp].fullSignDone, true);
});

test("cmcc_js_signin.conf points to master with matching version and staggered cron", () => {
  const versionMatch = source.match(/const SCRIPT_VERSION = "([^"]+)"/);
  assert.ok(versionMatch);
  const version = versionMatch[1];
  const expectedUrl = `https://raw.githubusercontent.com/d539834401/QxSignUp/master/cmcc_js_signin.js?v=${version}`;
  assert.ok(conf.includes(`url script-request-body ${expectedUrl}`));
  assert.ok(conf.includes(`47 8,20 * * * ${expectedUrl}, tag=江苏移动签到, enabled=true`));
  assert.ok(conf.includes("hostname = %APPEND% client.app.coc.10086.cn"));
});
