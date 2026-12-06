/*
  美股融資 (FINRA Margin Statistics) 儀表 — 純函式 (不碰網路 / 檔案)
  ================================================================
  資料：FINRA 每月公布的 margin-statistics.xlsx (百萬美元，月底數字，約晚 3–4 週)。
    Debit Balances in Customers' Securities Margin Accounts = 融資借款
    Free Credit Balances (Cash / Margin Accounts)          = 帳上閒置現金
  美股沒有個股融資餘額，算不出台股那種「大盤維持率」，只能看槓桿總量的變化。

  1997–2026 年增率檢查 (啟發式，非回測)：
    ≥ +40%  → 2000 / 2007 / 2021 頭部附近 (1998、2010 也出現過，之後是大修正)
    從 ≥40% 高點回落 20 個百分點以上 → 槓桿退潮，2000、2007、2021 頭部之後都出現
    ≤ −30%  → 2001、2008–09、2022 深度去槓桿 (2001 還不是最低點，之後又跌了一年)
  月資料太慢，不能抓買賣點，只能看大環境的槓桿溫度。
*/

const zlib = require("node:zlib");

const HOT = 0.4;
const ROLL_DROP = 0.2;
const DELEVER = -0.15;
const FLUSH = -0.3;

const FINRA_ZONES = {
  hot:          { label: "槓桿過熱",   icon: "🔥", action: "融資年增 ≥ 40%：2000 / 2007 / 2021 頭部附近的水準，別加槓桿" },
  rollover:     { label: "過熱後退潮", icon: "↘️", action: "年增率從 40% 以上高點回落：歷史上頭部之後常見，降低曝險" },
  deleveraging: { label: "去槓桿中",   icon: "📉", action: "融資年減 15% 以上：賣壓還在出清，還不是大底" },
  flush:        { label: "深度去槓桿", icon: "🩸", action: "融資年減 ≥ 30%：2002 / 2009 / 2022 大底附近的水準，可開始分批" },
  normal:       { label: "正常",       icon: "·",  action: "槓桿沒有極端變化" },
};

// 讀 zip (xlsx) 裡的單一檔案。只支援 store / deflate，夠用來讀 FINRA 的 xlsx。
function readZipEntry(buf, name) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("不是 zip 檔");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("zip 目錄損毀");
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const fname = buf.toString("utf8", p + 46, p + 46 + nlen);
    if (fname === name) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + csize);
      if (method === 0) return data.toString("utf8");
      if (method === 8) return zlib.inflateRawSync(data).toString("utf8");
      throw new Error(`zip 壓縮法 ${method} 不支援`);
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

const unxml = (s) => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function parseSheet(sheetXml, sstXml) {
  const sst = [...sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")));
  const rows = [...sheetXml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((m) => {
    const r = {};
    for (const c of m[1].matchAll(/<c ([^>]*?)(?:\/>|>(?:<f>[\s\S]*?<\/f>)?<v>([\s\S]*?)<\/v><\/c>)/g)) {
      const col = /r="([A-Z]+)/.exec(c[1])?.[1];
      if (!col || c[2] == null) continue;
      r[col] = /t="s"/.test(c[1]) ? sst[+c[2]] : Number(c[2]);
    }
    return r;
  });
  const head = rows.shift() || {};
  const find = (re) => Object.keys(head).find((k) => re.test(String(head[k])));
  const cMonth = find(/Year-Month/i), cDebit = find(/Debit Balances/i);
  const cCash = find(/Free Credit.*Cash/i), cMargin = find(/Free Credit.*Margin/i);
  if (!cMonth || !cDebit) throw new Error("FINRA 表頭變了");
  return rows
    .filter((r) => /^\d{4}-\d{2}$/.test(String(r[cMonth])) && r[cDebit] > 0)
    .map((r) => ({ month: r[cMonth], debit: r[cDebit], freeCash: r[cCash] ?? null, freeMargin: r[cMargin] ?? null }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

const prevYear = (m) => `${+m.slice(0, 4) - 1}${m.slice(4)}`;

// 歷次股災的融資年增率低點 (FINRA 1997–2026 月資料算出來的)。lag = 年增率低點比 S&P 500 底部早 (−) 或晚 (+) 幾個月。
// 大空頭 (2000 / 2008 / 2022) 才會到 −30% 以下；修正型 (2011 / 2015 / 2018) 只到 −11%~−17%。
// 時間點不準：2001 年低點之後股市又跌 18 個月，2022 年則是股市先見底、年增率晚 3 個月才到低點。
const FINRA_HISTORY = [
  { event: "2000 網路泡沫", peakYoy: 0.80, trough: -0.42, month: "2001-03", lag: -18 },
  { event: "2008 金融海嘯", peakYoy: 0.63, trough: -0.47, month: "2009-02", lag: 0 },
  { event: "2022 升息",     peakYoy: 0.72, trough: -0.33, month: "2022-12", lag: 3 },
  { event: "2020 疫情",     peakYoy: 0.34, trough: -0.17, month: "2020-03", lag: 0 },
  { event: "2018 Q4",       peakYoy: 0.21, trough: -0.15, month: "2019-05", lag: 5 },
  { event: "2011 歐債",     peakYoy: 0.42, trough: -0.11, month: "2012-05", lag: 8 },
  { event: "2015–16",       peakYoy: 0.29, trough: -0.11, month: "2016-06", lag: 4 },
];

// 美股買回計畫裡 FINRA 的角色：不是買點，是「槓桿清乾淨了沒」的確認條件
const BUYBACK = {
  positive: { label: "最多第 1 批", action: "融資年增還是正的：槓桿沒清乾淨，美股只買第 1 批、只買大盤 ETF" },
  negative: { label: "可到第 2 批", action: "融資年增轉負：槓桿開始出清，美股可以買第 2 批" },
  flush:    { label: "可到第 3、4 批", action: "融資年減 ≥ 30%：大空頭級的去槓桿，SPY 站回 30 週線就可以加碼個股" },
};
function usBuybackStep(yoy) {
  const step = yoy <= FLUSH ? "flush" : yoy < 0 ? "negative" : "positive";
  return { step, ...BUYBACK[step] };
}

function finraGauge(series) {
  const s = series || [];
  const by = new Map(s.map((p) => [p.month, p]));
  const yoys = s.filter((p) => by.has(prevYear(p.month))).map((p) => ({ month: p.month, yoy: p.debit / by.get(prevYear(p.month)).debit - 1 }));
  if (!yoys.length) return null;
  const now = s[s.length - 1];
  const cur = yoys[yoys.length - 1];
  if (cur.month !== now.month) return null;
  const last12 = yoys.slice(-12);
  const peakYoy = last12.reduce((a, b) => (b.yoy > a.yoy ? b : a));
  const peak = s.reduce((a, b) => (b.debit > a.debit ? b : a));
  const y = cur.yoy;
  let zone = "normal";
  if (y <= FLUSH) zone = "flush";
  else if (y <= DELEVER) zone = "deleveraging";
  else if (y >= HOT) zone = "hot";
  else if (peakYoy.yoy >= HOT && peakYoy.yoy - y >= ROLL_DROP) zone = "rollover";
  return {
    month: now.month, debit: now.debit, yoy: y,
    peakYoy, peak: { month: peak.month, debit: peak.debit }, fromPeak: now.debit / peak.debit - 1,
    netCredit: now.freeCash != null && now.freeMargin != null ? now.freeCash + now.freeMargin - now.debit : null,
    yoySeries: yoys.slice(-24),
    zone, buyback: usBuybackStep(y), thresholds: { hot: HOT, rollDrop: ROLL_DROP, deleveraging: DELEVER, flush: FLUSH },
  };
}

module.exports = { readZipEntry, parseSheet, finraGauge, usBuybackStep, FINRA_ZONES, FINRA_HISTORY };
