/*
  天氣 — 純函式 (server.js /api/weather、早報、主面板)
  ===================================================
  資料：Open-Meteo (免費、免 key；只送座標)。
  位置：平常用 config/weather.json 的 home；Mac 系統時區換了 (帶 Mac 出國，macOS 依 Wi-Fi 定位
        自動改時區) 才換城市。不用 IP 定位：VPN 會讓 IP 跑到別的國家，國內 IP 也常判到隔壁城市。
*/

// WMO 天氣代碼 → 圖示 / 中文
const WMO = [
  [[0], "☀️", "晴"], [[1, 2], "⛅", "晴時多雲"], [[3], "☁️", "陰"], [[45, 48], "🌫️", "霧"],
  [[51, 53, 55, 56, 57], "🌦️", "毛毛雨"], [[61, 63, 65, 66, 67], "🌧️", "雨"], [[71, 73, 75, 77, 85, 86], "🌨️", "雪"],
  [[80, 81, 82], "🌦️", "陣雨"], [[95, 96, 99], "⛈️", "雷雨"],
];
function describe(code) {
  const hit = WMO.find(([codes]) => codes.includes(code));
  return hit ? { icon: hit[1], text: hit[2] } : { icon: "🌡️", text: "—" };
}

// 常見出差 / 旅行地的時區 → 城市座標；其他時區用時區名稱裡的城市去 geocode
const TZ_CITIES = {
  "Asia/Taipei": { name: "台北", lat: 25.033, lon: 121.565 },
  "Asia/Shanghai": { name: "上海", lat: 31.23, lon: 121.474 },
  "Asia/Hong_Kong": { name: "香港", lat: 22.32, lon: 114.17 },
  "Asia/Seoul": { name: "首爾", lat: 37.566, lon: 126.978 },
  "Asia/Singapore": { name: "新加坡", lat: 1.352, lon: 103.82 },
  "Asia/Bangkok": { name: "曼谷", lat: 13.756, lon: 100.502 },
  "America/New_York": { name: "紐約", lat: 40.713, lon: -74.006 },
  "America/Los_Angeles": { name: "洛杉磯", lat: 34.052, lon: -118.244 },
  "Europe/London": { name: "倫敦", lat: 51.507, lon: -0.128 },
  "Europe/Paris": { name: "巴黎", lat: 48.857, lon: 2.352 },
};

// tz = Mac 系統時區 (readlink /etc/localtime)。macOS「自動設定時區」用 Wi-Fi 定位，VPN 改不到它，
// 所以比 IP 定位可靠 (VPN 出口在台灣時，IP 會以為你在台灣)。跟家裡同時區 = 在家。
function pickLocation(home, tz) {
  if (!tz || tz === home.tz || !tz.includes("/") || /^Etc\//.test(tz)) return { ...home, auto: false };
  if (TZ_CITIES[tz]) return { ...TZ_CITIES[tz], tz, auto: true };
  const city = tz.split("/").pop().replace(/_/g, " ");
  return { name: city, tz, auto: true, geocode: city };
}

const r = (x) => (Number.isFinite(x) ? Math.round(x) : null);
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

// Open-Meteo hourly (當地時間 "YYYY-MM-DDTHH:00") → 每小時一列
function hoursOf(h) {
  return (h?.time || []).map((time, i) => ({
    time, code: h.weather_code?.[i] ?? null, pop: h.precipitation_probability?.[i] ?? null, mm: h.precipitation?.[i] ?? 0,
    temp: r(h.temperature_2m?.[i]), feels: r(h.apparent_temperature?.[i]), wind: r(h.wind_speed_10m?.[i]),
    ...describe(h.weather_code?.[i]),
  }));
}

// 有雨 = 預報雨量 ≥ 0.1 mm，或「降雨機率 ≥ 50% 而且天氣代碼是降水」。只看機率會把「可能下」當成「在下」。
const PRECIP = (c) => c != null && c >= 51;
const isWet = (x) => x.mm >= 0.1 || (x.pop != null && x.pop >= RAIN && PRECIP(x.code));

// 連續有雨的小時合成一段：start = 第一個有雨的整點，end = 之後第一個沒雨的整點 (放晴)；到預報最後都沒停 → null
function rainWindows(hours) {
  const out = [];
  let cur = null;
  for (const x of hours) {
    if (isWet(x)) {
      if (!cur) cur = { start: x.time, end: null, maxPop: 0, mm: 0, maxCode: 0 };
      cur.maxPop = Math.max(cur.maxPop, x.pop ?? 0);
      cur.mm += x.mm || 0;
      if (PRECIP(x.code)) cur.maxCode = Math.max(cur.maxCode, x.code);
    } else if (cur) {
      cur.end = x.time;
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  // 中間只停一兩個小時的合成一段 (不然陣雨天會切成一堆碎段)
  const merged = [];
  for (const w of out) {
    const prev = merged[merged.length - 1];
    if (prev && prev.end && Date.parse(w.start + ":00Z") - Date.parse(prev.end + ":00Z") < MERGE_GAP_H * 3600000) {
      prev.end = w.end;
      prev.maxPop = Math.max(prev.maxPop, w.maxPop);
      prev.mm += w.mm;
      prev.maxCode = Math.max(prev.maxCode, w.maxCode);
      prev.gaps = true;
    } else merged.push({ ...w, gaps: false });
  }
  return merged.map(({ maxCode, ...w }) => ({ ...w, mm: r1(w.mm), icon: describe(maxCode || 61).icon }));
}
const MERGE_GAP_H = 2;

const DAY_MS = 86400000;
const addDay = (iso, k) => new Date(Date.parse(iso + "T00:00:00Z") + k * DAY_MS).toISOString().slice(0, 10);
function dayLabel(date, today) {
  if (date === today) return "今天";
  if (date === addDay(today, 1)) return "明天";
  return `${+date.slice(5, 7)}/${+date.slice(8, 10)}（${"日一二三四五六"[new Date(date + "T00:00:00Z").getUTCDay()]}）`;
}
const sp = (label) => (label.endsWith("）") ? label : label + " "); // 「今天 07:00」「11/27（五）07:00」
const mmText = (mm) => (mm >= 1 ? `${Math.round(mm)}` : `${mm}`);

function windowText(w, today) {
  const sd = w.start.slice(0, 10), st = w.start.slice(11, 16);
  const head = `${sp(dayLabel(sd, today))}${st} 開始下雨`;
  const tail = `最高 ${w.maxPop}%，約 ${mmText(w.mm)} mm`;
  if (!w.end) return `${head}，預報範圍內還沒停，${tail}`;
  const ed = w.end.slice(0, 10), et = w.end.slice(11, 16);
  return `${head} → ${ed === sd ? "" : sp(dayLabel(ed, today))}${et} 放晴${w.gaps ? "（中間偶爾停）" : ""}，${tail}`;
}

function summarize(om) {
  const c = om.current || {};
  const d = om.daily || {};
  const hours = hoursOf(om.hourly);
  return {
    current: { temp: r(c.temperature_2m), feels: r(c.apparent_temperature), ...describe(c.weather_code) },
    days: (d.time || []).map((date, i) => ({
      date, max: r(d.temperature_2m_max?.[i]), min: r(d.temperature_2m_min?.[i]),
      pop: d.precipitation_probability_max?.[i] ?? null, ...describe(d.weather_code?.[i]),
      ...(d.sunrise ? { sunrise: d.sunrise[i]?.slice(11, 16), sunset: d.sunset?.[i]?.slice(11, 16) } : {}),
      ...(d.uv_index_max ? { uv: r1(d.uv_index_max[i]) } : {}),
      ...(d.precipitation_sum ? { mm: r1(d.precipitation_sum[i]) } : {}),
      ...(d.wind_speed_10m_max ? { wind: r(d.wind_speed_10m_max[i]) } : {}),
    })),
    ...(om.hourly ? { hours, rain: rainWindows(hours) } : {}),
  };
}

function briefLine(s, loc, dayIndex = 0) {
  const d = s.days[dayIndex];
  if (!d) return "";
  const where = loc.auto ? `${loc.name}（📍 自動偵測）` : `${loc.name} `;
  // 這天開始的下雨時段：09:00–18:00；隔天才停或沒停 → 09:00 起
  const spans = (s.rain || []).filter((w) => w.start.slice(0, 10) === d.date).map((w) =>
    w.end && w.end.slice(0, 10) === d.date ? `${w.start.slice(11, 16)}–${w.end.slice(11, 16)}` : `${w.start.slice(11, 16)} 起`);
  const umbrella = d.pop != null && d.pop >= RAIN ? `　☂️ 記得帶傘${spans.length ? `（${spans.join("、")}）` : ""}` : "";
  return `${d.icon} ${where}${d.text} ${d.min}–${d.max}°C，降雨 ${d.pop ?? "—"}%${umbrella}`;
}

const RAIN = 50;
const forecastUrl = ({ lat, lon }) =>
  `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
  "&current=temperature_2m,apparent_temperature,weather_code" +
  "&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m" +
  "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum," +
  "sunrise,sunset,uv_index_max,wind_speed_10m_max&timezone=auto&forecast_days=7";

module.exports = { hoursOf, rainWindows, windowText, dayLabel, TZ_CITIES, describe, pickLocation, summarize, briefLine, forecastUrl, RAIN };
