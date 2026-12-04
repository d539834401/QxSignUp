/**
 * 中国移动 App「7日打卡分百万」（Quantumult X）
 * Version: 20261204.1
 *
 * 合并 cmcc_qd7_reminder.conf。定时任务通知可打开官方活动页，打卡由活动页处理。
 * 可选响应规则只读取活动页返回的打卡日期，确认当天已打卡后静默。
 * 本地只保存已确认的北京时间日期。状态确认适用于同一设备上的单个移动账号。
 */

const SCRIPT_NAME = "中国移动七日打卡";
const SCRIPT_VERSION = "20261204.1";
const STATUS_KEY = "cmcc_qd7_confirmed_day_v1";
const LAST_DAY = "20261231";
const ACTIVITY_URL = "https://dev.coc.10086.cn/coc/web6/dailyLoginEvent/index?channelId=P00000005743";
const ACTIVITY_PAGE = /^https:\/\/dev\.coc\.10086\.cn\/coc\/web6\/dailyLoginEvent(?:\/index)?\/?(?:[?#].*)?$/;
const STATUS_URL = /^https:\/\/dev\.coc\.10086\.cn\/coc\/activities\/prize\/consecutiveClockInQuery(?:\?[^#\s]*)?$/;

function today() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10).replace(/-/g, "");
}

function observeStatus(day) {
  if (!STATUS_URL.test($request.url) || String($request.method).toUpperCase() !== "POST") return;

  const headers = $request.headers || {};
  const referer = Object.keys(headers).find((name) => name.toLowerCase() === "referer");
  if (!referer || !ACTIVITY_PAGE.test(headers[referer])) return;

  const httpStatus = Number($response.statusCode);
  if (!(httpStatus >= 200 && httpStatus < 300)) return;

  let result;
  try { result = JSON.parse($response.body); } catch (_) { return; }
  if (!result || String(result.code) !== "0" || !result.data) return;

  const dates = result.data.clockInDateList;
  if (!Array.isArray(dates) || !dates.some((date) => String(date) === day)) return;

  if ($prefs.valueForKey(STATUS_KEY) !== day && $prefs.setValueForKey(day, STATUS_KEY)) {
    console.log("[中国移动七日打卡] 已确认今日打卡：" + day);
  }
}

function remind(day) {
  if ($prefs.valueForKey(STATUS_KEY) === day) {
    console.log("[中国移动七日打卡] 今日已确认打卡");
    return;
  }
  $notify(SCRIPT_NAME, "今天的打卡尚未确认",
    "点通知打开活动页，或在中国移动 App 进入「网龄 → 瓜分百万」。",
    { "open-url": ACTIVITY_URL });
}

try {
  const day = today();
  if (day <= LAST_DAY) {
    if (typeof $response !== "undefined") {
      observeStatus(day);
    } else {
      console.log("[中国移动七日打卡] 脚本版本 " + SCRIPT_VERSION);
      remind(day);
    }
  }
} finally {
  $done({});
}
