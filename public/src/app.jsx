function App() {
  useLang(); // 切語言時整個重畫 (不重新載入，音樂不會斷)
  const [prices, setPrices] = useState({});
  const [currencies, setCurrencies] = useState({});
  const [fx, setFx] = useState({ jpyusd: null, twdusd: null, krwusd: null });
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState("");
  const [updated, setUpdated] = useState(null);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [logs, setLogs] = useState([]);
  const [autoRefresh, setAutoRefresh] = useState(false);

  // New state
  const [benchmarks, setBenchmarks] = useState({});
  const [history, setHistory] = useState({});
  const [previousCloses, setPreviousCloses] = useState({});
  const [startFxRates, setStartFxRates] = useState({
    jpyusd: null,
    twdusd: null,
    krwusd: null,
  });
  const [indicatorsLoading, setIndicatorsLoading] = useState(false);
  const [benchmarkHistory, setBenchmarkHistory] = useState({});
  const [activeView, setActiveView] = useState("market");
  // 子頁：主面板 / 股票 / 支出 / 新聞 / 行程 / 待辦 (網址 #stocks 之類，可以直接開、上一頁也能用)
  const [section, setSectionState] = useState(sectionFromHash);
  useEffect(() => {
    const on = () => setSectionState(sectionFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // 鍵盤 1–9 切子頁 (在輸入框打字、或按著 Cmd / Ctrl / Alt 時不算)
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const n = Number(e.key);
      if (n >= 1 && n <= SECTIONS.length) go(SECTIONS[n - 1][0]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const go = (k) => {
    if (location.hash !== "#" + k) location.hash = k;
    setSectionState(k);
    window.scrollTo(0, 0);
  }; // "market" | "all" | "watchlist"
  // 長線 / 短線分帳：整個儀表板 (By Market / All / MA Alert / RS) 只看選中那本帳。
  // 持股的 trade 欄位由 server 依 metadata.json 掛上 (lib/book.js)；沒標 = 長線。
  const [book, setBookState] = useState(() => {
    try {
      const v = localStorage.getItem("book");
      return BOOK_META[v] ? v : "long";
    } catch {
      return "long";
    }
  });
  const setBook = (v) => {
    setBookState(v);
    try { localStorage.setItem("book", v); } catch {}
  };
  // 面板上切換單檔長短線：POST /api/trade 改寫 metadata.json，成功後就地改
  // EQUITY 裡的 trade (compute 會 spread 原物件)，再 bump 一次讓畫面重算。
  const [, setTradeRev] = useState(0);
  const [tradeBusy, setTradeBusy] = useState(null);
  const switchTrade = async (st) => {
    const cur = tradeOfHolding(st);
    const next = cur === "swing" ? "long" : "swing";
    const warn = cur === "swing"
      ? t("{ticker} 改成長線？\n\n之後不再發硬停損 / 保本 / 移動停損 / 分批停利通知，只看 Weinstein 30WMA 與回落防呆。", { ticker: st.ticker })
      : t("{ticker} 改成短線？\n\n之後套用硬停損 (成本 −8%) 與移動停損，可能馬上收到停損通知。", { ticker: st.ticker });
    if (!window.confirm(warn)) return;
    setTradeBusy(st.ticker);
    try {
      const r = await fetch("/api/trade", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker: st.ticker, trade: next }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.status !== "ok") throw new Error(j.error || "HTTP " + r.status);
      for (const m of MARKETS) for (const s of EQUITY[m]) if (s.ticker === st.ticker) s.trade = j.trade;
      setTradeRev((x) => x + 1);
    } catch (e) {
      window.alert(t("{ticker} 切換失敗：{err}", { ticker: st.ticker, err: e.message }));
    } finally {
      setTradeBusy(null);
    }
  };
  // ── 觀察名單增刪 (POST /api/watchlist → public/data/watchlist.json) ──
  // 成功後就地替換全域 WATCHLIST (doFetch / loadIndicators 都讀它)，再 bump 重算；
  // 新增的那一檔另外單獨抓報價與指標，不用整頁重抓。
  const [, setWatchRev] = useState(0);
  const [wlCode, setWlCode] = useState("");
  const [wlMarket, setWlMarket] = useState("US");
  const [wlGroup, setWlGroup] = useState("");
  const [wlBusy, setWlBusy] = useState(false);
  const [wlMsg, setWlMsg] = useState(null); // { ok, text }
  // 新增時預設跟著目前的帳 (長線帳 → 左側；短線/全部 → 右側)，可在下拉改
  const [wlTrade, setWlTrade] = useState(book === "long" ? "long" : "swing");
  useEffect(() => setWlTrade(book === "long" ? "long" : "swing"), [book]);
  // 觀察名單的技術指標明細 (MA 排列…YTD 10 欄) 可收合；預設收起，只看結論
  const [showWatchDetail, setShowWatchDetailState] = useState(() => {
    try { return localStorage.getItem("watchDetail") === "1"; } catch { return false; }
  });
  const setShowWatchDetail = (v) => {
    setShowWatchDetailState(v);
    try { localStorage.setItem("watchDetail", v ? "1" : "0"); } catch {}
  };
  const postWatch = async (body) => {
    const r = await fetch("/api/watchlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.status !== "ok") throw new Error(j.error || "HTTP " + r.status);
    WATCHLIST.splice(0, WATCHLIST.length, ...j.list);
    setWatchRev((x) => x + 1);
    return j;
  };
  const loadOneSymbol = async (entry) => {
    const y = encodeURIComponent(entry.yahoo);
    const [bR, hR] = await Promise.all([
      fetch("/api/batch?symbols=" + y),
      fetch("/api/history?symbols=" + y + "&range=1y&weekly=1&watch=" + y),
    ]);
    const b = (await bR.json())[entry.yahoo];
    if (b && typeof b.price === "number") {
      setPrices((p) => ({ ...p, [entry.ticker]: b.price }));
      if (b.previousClose != null) setPreviousCloses((p) => ({ ...p, [entry.ticker]: b.previousClose }));
      if (b.currency) setCurrencies((p) => ({ ...p, [entry.ticker]: b.currency }));
    }
    const d = (await hR.json())[entry.yahoo];
    if (d && !d.error && d.prices && d.prices.length) setHistory((h) => ({ ...h, [entry.ticker]: toHist(d) }));
  };
  const addWatch = async () => {
    if (!wlCode.trim() || wlBusy) return;
    setWlBusy(true);
    setWlMsg(null);
    try {
      const j = await postWatch({ action: "add", code: wlCode, market: wlMarket, group: wlGroup, trade: wlTrade });
      setWlMsg({ ok: true, text: t("已加入 {ticker} {name}", { ticker: j.added.ticker, name: j.added.name }) });
      setWlCode("");
      await loadOneSymbol(j.added);
    } catch (e) {
      setWlMsg({ ok: false, text: e.message });
    } finally {
      setWlBusy(false);
    }
  };
  const removeWatch = async (s) => {
    if (!window.confirm(t("把 {ticker} {name} 移出觀察名單？", { ticker: s.ticker, name: s.name }))) return;
    try {
      await postWatch({ action: "remove", yahoo: s.yahoo });
      setWlMsg({ ok: true, text: t("已移除 {ticker}", { ticker: s.ticker }) });
    } catch (e) {
      setWlMsg({ ok: false, text: e.message });
    }
  };
  const editWatch = async (s, field) => {
    const label = field === "notes" ? t("備註") : t("族群");
    const v = window.prompt(t("{ticker} 的{label}：", { ticker: s.ticker, label }), s[field] || "");
    if (v == null) return;
    try {
      await postWatch({ action: "update", yahoo: s.yahoo, [field]: v });
    } catch (e) {
      setWlMsg({ ok: false, text: e.message });
    }
  };

  // 觀察名單的長短線切換 — 只影響用哪套進場判斷，不牽涉停損，所以不跳確認
  const watchTradeToggle = (s) => {
    const bm = BOOK_META[s.trade];
    const next = s.trade === "long" ? "swing" : "long";
    return (
      <button
        onClick={() => postWatch({ action: "update", yahoo: s.yahoo, trade: next }).catch((e) => setWlMsg({ ok: false, text: e.message }))}
        title={t("目前{book} ({side})，點一下切換", { book: t(bm.label), side: s.trade === "long" ? t("左側承接") : t("右側確認") })}
        style={{
          marginLeft: 6, padding: "0 5px", fontSize: 11, lineHeight: "16px",
          borderRadius: 4, border: `1px solid ${bm.color}55`, background: "transparent",
          color: bm.color, cursor: "pointer", fontFamily: "inherit", verticalAlign: "middle",
        }}
      >
        {bm.icon}
      </button>
    );
  };

  const tradeToggle = (st) => {
    const bm = BOOK_META[tradeOfHolding(st)];
    const busy = tradeBusy === st.ticker;
    const disabled = busy || st.isNew;
    return (
      <button
        onClick={(e) => { e.stopPropagation(); if (!disabled) switchTrade(st); }}
        disabled={disabled}
        title={st.isNew ? t("metadata.json 尚未分類，先補 group / posType 才能切換") : t("目前{book}，點一下切換", { book: t(bm.label) })}
        style={{
          marginLeft: 6, padding: "0 5px", fontSize: 11, lineHeight: "16px",
          borderRadius: 4, border: `1px solid ${bm.color}55`, background: "transparent",
          color: bm.color, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.4 : 1,
          fontFamily: "inherit", verticalAlign: "middle",
        }}
      >
        {busy ? "…" : bm.icon}
      </button>
    );
  };
  const [showMaDetail, setShowMaDetail] = useState(false); // MA Alert：收合技術明細，只看結論膠囊
  const [ytdReal, setYtdReal] = useState(null); // returns.json (money-weighted YTD)
  const [ytdBusy, setYtdBusy] = useState(false); // recompute in progress
  const [ytdMsg, setYtdMsg] = useState(null); // skipped / error feedback for 🔄 重算
  const [netWorthHistory, setNetWorthHistory] = useState([]);
  const [sentiment, setSentiment] = useState(null); // public/data/sentiment.json (scripts/sentiment.js)
  const [margin, setMargin] = useState(null); // public/data/margin.json (scripts/margin.js)
  const [semis, setSemis] = useState(null); // public/data/semis.json (scripts/semis.js)
  const [scorecard, setScorecard] = useState(null); // /api/scorecard (lib/scorecard.js)
  const [finra, setFinra] = useState(null); // public/data/finra.json (scripts/finra.js)
  const [credit, setCredit] = useState(null); // public/data/credit.json (scripts/credit.js)
  const [ndc, setNdc] = useState(null); // public/data/ndc.json (scripts/ndc.js)
  const [cap, setCap] = useState(null); // public/data/capitulation.json (scripts/capitulation.js)
  const [netWorthSnapshotKey, setNetWorthSnapshotKey] = useState("");

  const doFetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    const logArr = [];

    try {
      const allStocks = [...PORTFOLIO.US, ...PORTFOLIO.JPN, ...PORTFOLIO.TW, ...PORTFOLIO.KOR];
      const yahooSymbols = [
        ...allStocks.map((s) => s.yahoo),
        ...WATCHLIST.map((s) => s.yahoo),
        "JPY=X",
        "TWD=X",
        "KRW=X",
      ];
      const benchSymbols = Object.values(META).map((m) => m.benchmark);

      setStep("Fetching " + yahooSymbols.length + " symbols...");
      logArr.push(
        "Fetching " + yahooSymbols.length + " symbols via local proxy...",
      );

      // Fetch prices and benchmark YTD data in parallel
      const [resp, benchResp] = await Promise.all([
        fetch("/api/batch?symbols=" + yahooSymbols.join(",")),
        fetch("/api/history?symbols=" + benchSymbols.join(",") + "&range=ytd"),
      ]);
      const [data, benchData] = await Promise.all([
        resp.json(),
        benchResp.json(),
      ]);

      // Process prices (portfolio + watchlist)
      const newPrices = {};
      const newPrevCloses = {};
      const newCurrencies = {};
      let ok = 0,
        fail = 0;
      for (const s of [...allStocks, ...WATCHLIST]) {
        const r = data[s.yahoo];
        if (r && typeof r.price === "number") {
          newPrices[s.ticker] = r.price;
          if (r.previousClose != null)
            newPrevCloses[s.ticker] = r.previousClose;
          if (r.currency) newCurrencies[s.ticker] = r.currency;
          ok++;
        } else {
          fail++;
          logArr.push(
            "❌ " + s.yahoo + " (" + s.name + "): " + (r?.error || "no price"),
          );
        }
      }

      // Process FX
      const newFx = { jpyusd: null, twdusd: null, krwusd: null };
      const jpyR = data["JPY=X"];
      if (jpyR && typeof jpyR.price === "number") {
        newFx.jpyusd = 1 / jpyR.price;
        logArr.push("✅ USD/JPY = " + fmt(jpyR.price, 2));
      } else {
        logArr.push("❌ JPY=X: " + (jpyR?.error || "failed"));
      }
      const twdR = data["TWD=X"];
      if (twdR && typeof twdR.price === "number") {
        newFx.twdusd = 1 / twdR.price;
        logArr.push("✅ USD/TWD = " + fmt(twdR.price, 2));
      } else {
        logArr.push("❌ TWD=X: " + (twdR?.error || "failed"));
      }
      const krwR = data["KRW=X"];
      if (krwR && typeof krwR.price === "number") {
        newFx.krwusd = 1 / krwR.price;
        logArr.push("✅ USD/KRW = " + fmt(krwR.price, 2));
      } else {
        logArr.push("❌ KRW=X: " + (krwR?.error || "failed"));
      }

      // Process benchmarks
      const newBenchmarks = {};
      for (const [market, m] of Object.entries(META)) {
        const d = benchData[m.benchmark];
        if (d && !d.error && d.ytdReturn != null) {
          newBenchmarks[market] = {
            ytdReturn: d.ytdReturn,
            name: m.benchmarkName,
          };
          logArr.push("✅ " + m.benchmarkName + " YTD: " + fmtPct(d.ytdReturn));
        } else {
          logArr.push(
            "❌ Benchmark " + m.benchmark + ": " + (d?.error || "failed"),
          );
        }
      }

      logArr.push("✅ " + ok + " prices loaded, " + fail + " failed");

      setPrices(newPrices);
      setPreviousCloses(newPrevCloses);
      setCurrencies(newCurrencies);
      setFx(newFx);
      setBenchmarks(newBenchmarks);
      setUpdated(new Date());
      if (fail > 0) setError(fail + " symbols failed. Check debug log.");
    } catch (e) {
      logArr.push("FATAL: " + e.message);
      setError("Failed to connect. Is the server running? (node server.js)");
    } finally {
      setLogs(logArr);
      setLoading(false);
      setStep("");
    }
  }, []);

  // Load MA25 + YTD start prices for all stocks.
  // Uses range=ytd which gives ~60 trading days (Jan→now), enough for MA25.
  // Also fetches start-of-year FX rates for accurate portfolio YTD in JPY/TWD.
  const loadIndicators = useCallback(async () => {
    setIndicatorsLoading(true);
    try {
      // 現金等價不做技術分析 (EQUITY 已排除)，只在 doFetch 抓報價算市值。
      const allStocks = [...EQUITY.US, ...EQUITY.JPN, ...EQUITY.TW, ...EQUITY.KOR];
      const benchSymbols = Object.values(META).map((m) => m.benchmark);
      const symbols = [
        ...allStocks.map((s) => s.yahoo),
        ...WATCHLIST.map((s) => s.yahoo),
        "JPY=X",
        "TWD=X",
        "KRW=X",
        ...benchSymbols,
      ].join(",");
      // watch= 讓 server 知道哪些是「觀察名單」(未持有) — 只對它們出買訊，
      // 否則沒持有的標的也會收到減碼/出場建議，那是雜訊。
      const watchParam = WATCHLIST.map((s) => s.yahoo).join(",");
      const resp = await fetch(
        "/api/history?symbols=" + symbols + "&range=1y&weekly=1&watch=" + watchParam,
      );
      const data = await resp.json();

      const newHistory = {};
      for (const s of [...allStocks, ...WATCHLIST]) {
        const d = data[s.yahoo];
        if (d && !d.error && d.prices.length > 0) {
          newHistory[s.ticker] = toHist(d);
        }
      }
      setHistory(newHistory);

      // Benchmark period returns (for market-adjusted RS) + MA values for trend display
      const newBenchHistory = {};
      for (const [market, m] of Object.entries(META)) {
        const d = data[m.benchmark];
        if (d && !d.error && d.currentPrice != null) {
          newBenchHistory[market] = {
            ret20d:    d.price20dAgo  != null ? (d.currentPrice - d.price20dAgo)  / d.price20dAgo  : null,
            ret60d:    d.price60dAgo  != null ? (d.currentPrice - d.price60dAgo)  / d.price60dAgo  : null,
            ret120d:   d.price120dAgo != null ? (d.currentPrice - d.price120dAgo) / d.price120dAgo : null,
            ytdReturn: d.ytdReturn ?? null,
            currentPrice: d.currentPrice,
            ma5:      d.ma5    ?? null,
            ma20:     d.ma20   ?? null,
            ma60:     d.ma60   ?? null,
            ma20prev: d.ma20prev ?? null,
          };
        }
      }
      setBenchmarkHistory(newBenchHistory);

      // Start-of-year FX = prior-year close (server ytdStartPrice). NOT prices[0]:
      // the API only returns the last 5 closes, so that was a 5-days-ago rate.
      const fx0 = (d) => (d && !d.error && d.ytdStartPrice ? 1 / d.ytdStartPrice : null);
      setStartFxRates({
        jpyusd: fx0(data["JPY=X"]),
        twdusd: fx0(data["TWD=X"]),
        krwusd: fx0(data["KRW=X"]),
      });
    } catch (e) {
      // silent — user can retry
    } finally {
      setIndicatorsLoading(false);
    }
  }, []);

  // Auto-refresh
  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(doFetch, 60000);
    return () => clearInterval(id);
  }, [autoRefresh, doFetch]);

  // Real (money-weighted, incl. dividends) YTD return from returns.json.
  const loadReturns = useCallback(async () => {
    try {
      const r = await fetch("/data/returns.json?_=" + Date.now());
      if (r.ok) setYtdReal(await r.json());
    } catch (e) {
      /* no returns.json yet — card just won't show */
    }
  }, []);

  const loadNetWorthHistory = useCallback(async () => {
    try {
      const r = await fetch("/data/net_worth_history.json?_=" + Date.now());
      if (r.ok) {
        const rows = await r.json();
        if (Array.isArray(rows)) setNetWorthHistory(rows);
      }
    } catch (e) {
      /* no history yet — it starts after the next broker refresh */
    }
  }, []);

  // Recompute on demand (runs returns.py on the server; ~30-60s).
  const recomputeReturns = useCallback(async () => {
    if (ytdBusy) return;
    setYtdBusy(true);
    setYtdMsg(null);
    try {
      const r = await (await fetch("/api/returns")).json();
      if (r.status === "skipped") setYtdMsg(t("{n} 分鐘前剛算過，10 分鐘內不重算", { n: Math.ceil(r.sinceMs / 60000) }));
      else if (r.status === "error") setYtdMsg(t("重算失敗：{err}", { err: (r.error || "").trim().split("\n").pop() }));
      await loadReturns();
    } catch (e) {
      setYtdMsg(t("重算失敗：{err}", { err: e.message }));
    } finally {
      setYtdBusy(false);
    }
  }, [ytdBusy, loadReturns]);

  // Auto-fetch on load
  useEffect(() => {
    doFetch();
    loadIndicators(); // 技術指標開頁就載入 — 觀察名單的進場判斷靠它
    fetch("/data/sentiment.json?_=" + Date.now())
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSentiment(Array.isArray(d) ? d : null))
      .catch(() => setSentiment(null));
    fetch("/data/margin.json?_=" + Date.now())
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setMargin(d && d.gauge ? d : null))
      .catch(() => setMargin(null));
    fetch("/data/credit.json?_=" + Date.now())
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setCredit(d && d.gauge ? d : null))
      .catch(() => setCredit(null));
    fetch("/data/ndc.json?_=" + Date.now())
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setNdc(d && d.gauge ? d : null))
      .catch(() => setNdc(null));
    fetch("/data/finra.json?_=" + Date.now())
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setFinra(d && d.gauge ? d : null))
      .catch(() => setFinra(null));
    if (window.FEATURES?.trading) fetch("/api/scorecard") // 長線計分卡是私人模組
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setScorecard(d && d.rows ? d : null))
      .catch(() => setScorecard(null));
    fetch("/data/semis.json?_=" + Date.now())
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSemis(d && d.gauge ? d : null))
      .catch(() => setSemis(null));
    fetch("/data/capitulation.json?_=" + Date.now())
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setCap(d && d.items ? d : null))
      .catch(() => setCap(null));
    loadReturns();
    loadNetWorthHistory();
  }, []);

  const compute = (stock, market) => {
    const p = prices[stock.ticker];
    const has = p != null;
    let costUSD, valUSD;
    if (market === "US") {
      costUSD = stock.costBasis;
      valUSD = has ? stock.qty * p : null;
    } else {
      const rate = market === "JPN" ? fx.jpyusd : market === "KOR" ? fx.krwusd : fx.twdusd;
      costUSD = rate ? stock.qty * stock.avgCost * rate : null;
      valUSD = has && rate ? stock.qty * p * rate : null;
    }
    const gl = valUSD != null && costUSD != null ? valUSD - costUSD : null;
    const glPct = gl != null && costUSD > 0 ? gl / costUSD : null;
    const hist = history[stock.ticker];
    const ma25 = hist?.ma25 ?? null;
    const ma5 = hist?.ma5 ?? null;
    const ma20 = hist?.ma20 ?? null;
    const ma60 = hist?.ma60 ?? null;
    const ma20prev = hist?.ma20prev ?? null;
    const volMA5 = hist?.volMA5 ?? null;
    const volMA20 = hist?.volMA20 ?? null;
    const latestVol = hist?.latestVol ?? null;
    const volStatus = getVolStatus(volMA5, volMA20, hist?.prices5);
    const reclaim20 = hist?.reclaim20 ?? null;
    const reclaim60 = hist?.reclaim60 ?? null;
    const structure = hist?.structure ?? null;
    const bollinger = hist?.bollinger ?? null;
    const weinstein = hist?.weinstein ?? null;
    const slope = hist?.slope ?? null;
    const swingSignals = hist?.swingSignals ?? [];
    const startLocalPrice = hist?.startPrice ?? null;
    // vsMA25: how far current price is from MA25 (positive = above = bullish)
    const vsMA25 = ma25 != null && p != null ? (p - ma25) / ma25 : null;
    // ytdReturn: stock's own YTD return in local currency
    const ytdReturn =
      startLocalPrice != null && p != null
        ? (p - startLocalPrice) / startLocalPrice
        : null;
    const maSignal = getMASignal(p, ma5, ma20, ma60, ma20prev);
    const price20dAgo  = hist?.price20dAgo  ?? null;
    const price60dAgo  = hist?.price60dAgo  ?? null;
    const price120dAgo = hist?.price120dAgo ?? null;
    const ret20d  = price20dAgo  != null && p != null ? (p - price20dAgo)  / price20dAgo  : null;
    const ret60d  = price60dAgo  != null && p != null ? (p - price60dAgo)  / price60dAgo  : null;
    const ret120d = price120dAgo != null && p != null ? (p - price120dAgo) / price120dAgo : null;
    const prevClose = previousCloses[stock.ticker];
    const dayChg = p != null && prevClose != null ? (p - prevClose) / prevClose : null;
    let dayImpactUSD = null;
    if (p != null && prevClose != null) {
      const localMove = (p - prevClose) * stock.qty;
      if (market === "US") {
        dayImpactUSD = localMove;
      } else {
        const rate = market === "JPN" ? fx.jpyusd : market === "KOR" ? fx.krwusd : fx.twdusd;
        if (rate) dayImpactUSD = localMove * rate;
      }
    }
    return {
      ...stock,
      localPrice: p,
      costUSD,
      valUSD,
      gl,
      glPct,
      ma25,
      vsMA25,
      startLocalPrice,
      ytdReturn,
      ma5,
      ma20,
      ma60,
      ma20prev,
      volMA5,
      volMA20,
      latestVol,
      volStatus,
      reclaim20,
      reclaim60,
      structure,
      bollinger,
      weinstein,
      slope,
      swingSignals,
      maSignal,
      ret20d,
      ret60d,
      ret120d,
      dayChg,
      dayImpactUSD,
    };
  };

  // 先算全帳戶 (總資產、淨值快照要用)，再算目前選中那本帳 (畫面上的股票統計)。
  const computedByMkt = {};
  for (const m of MARKETS) computedByMkt[m] = EQUITY[m].map((s) => compute(s, m));
  let acctStockUSD = 0;
  for (const m of MARKETS) acctStockUSD += computedByMkt[m].reduce((a, s) => a + (s.valUSD || 0), 0);
  const bookCounts = { long: 0, swing: 0, all: 0 };
  for (const m of MARKETS)
    for (const s of computedByMkt[m]) { bookCounts[tradeOfHolding(s)] += 1; bookCounts.all += 1; }

  const mkts = {};
  let gT = 0,
    gC = 0,
    gTstart = 0;
  for (const m of MARKETS) {
    const stocks = computedByMkt[m].filter((s) => inBook(book, s));
    const tv = stocks.reduce((a, s) => a + (s.valUSD || 0), 0);
    const tc = stocks.reduce((a, s) => a + (s.costUSD || 0), 0);

    // Portfolio YTD: what was this market worth on Jan 1?
    let tvStart = 0;
    let ytdOk = true;
    for (const s of stocks) {
      if (s.startLocalPrice == null) {
        ytdOk = false;
        break;
      }
      if (m === "US") {
        tvStart += s.qty * s.startLocalPrice;
      } else {
        const startRate =
          m === "JPN" ? startFxRates.jpyusd
          : m === "KOR" ? startFxRates.krwusd
          : startFxRates.twdusd;
        if (startRate == null) {
          ytdOk = false;
          break;
        }
        tvStart += s.qty * s.startLocalPrice * startRate;
      }
    }
    const mYTD = ytdOk && tvStart > 0 ? (tv - tvStart) / tvStart : null;

    mkts[m] = { stocks, tv, tc, tvStart: ytdOk ? tvStart : 0, mYTD };
    gT += tv;
    gC += tc;
    if (ytdOk) gTstart += tvStart;
  }
  const gGL = gT - gC,
    gPct = gC > 0 ? gGL / gC : 0;
  const gYTD = gTstart > 0 ? (gT - gTstart) / gTstart : null;

  const gTjpy = gT > 0 && fx.jpyusd ? gT / fx.jpyusd : null;
  const gTtwd = gT > 0 && fx.twdusd ? gT / fx.twdusd : null;

  // ── Cash & Total Assets ──────────────────────────────────────────────────────
  const cashUSD = {};
  let totalCashUSD = 0;
  for (const [broker, currencies] of Object.entries(CASH)) {
    let v = currencies.USD || 0;
    if (currencies.JPY && fx.jpyusd) v += currencies.JPY * fx.jpyusd;
    if (currencies.TWD && fx.twdusd) v += currencies.TWD * fx.twdusd;
    if (currencies.KRW && fx.krwusd) v += currencies.KRW * fx.krwusd;
    cashUSD[broker] = v;
    totalCashUSD += v;
  }
  // 現金等價 (BOXX 等短債 ETF)：用即時報價算市值，但獨立於股票之外。
  const cashEquivHoldings = CASH_EQUIV.map((s) => compute(s, s.market));
  const cashEquivUSD = cashEquivHoldings.reduce(
    (a, s) => a + (s.valUSD || 0),
    0,
  );

  const totalAssetsUSD = acctStockUSD + cashEquivUSD + totalCashUSD;
  const stockAllocPct = totalAssetsUSD > 0 ? acctStockUSD / totalAssetsUSD : null;
  const cashEquivAllocPct =
    totalAssetsUSD > 0 ? cashEquivUSD / totalAssetsUSD : null;
  const cashAllocPct =
    totalAssetsUSD > 0 ? totalCashUSD / totalAssetsUSD : null;

  useEffect(() => {
    if (!Number.isFinite(totalAssetsUSD) || totalAssetsUSD <= 0) return;
    if (!Object.keys(prices).length || !fx.jpyusd || !fx.twdusd || !fx.krwusd) return;
    const now = new Date();
    const localDate = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    const key = [
      localDate,
      Math.round(totalAssetsUSD * 100),
    ].join(":");
    if (key === netWorthSnapshotKey) return;
    fetch("/api/net-worth-snapshot", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stock_usd: acctStockUSD,
        cash_usd: totalCashUSD,
        cash_equiv_usd: cashEquivUSD,
        total_assets_usd: totalAssetsUSD,
        date: localDate,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.row) return;
        setNetWorthSnapshotKey(key);
        setNetWorthHistory((rows) => {
          const kept = (rows || []).filter((r) => r.date !== d.row.date);
          return [...kept, d.row].sort((a, b) =>
            String(a.date).localeCompare(String(b.date)),
          );
        });
      })
      .catch(() => {});
  }, [
    totalAssetsUSD,
    acctStockUSD,
    cashEquivUSD,
    totalCashUSD,
    prices,
    fx.jpyusd,
    fx.twdusd,
    fx.krwusd,
    netWorthSnapshotKey,
  ]);

  // Flat list of all holdings sorted by value (for "All Holdings" tab)
  const allHoldings = ["US", "JPN", "TW", "KOR"]
    .flatMap((market) => mkts[market].stocks.map((s) => ({ ...s, market })))
    .sort((a, b) => (b.valUSD || 0) - (a.valUSD || 0));

  const groupAllocations = Object.entries(
    allHoldings.reduce((acc, s) => {
      const group = s.group || "Unclassified";
      if (!acc[group]) acc[group] = { value: 0, count: 0 };
      acc[group].value += s.valUSD || 0;
      acc[group].count += 1;
      return acc;
    }, {}),
  )
    .map(([group, data]) => ({
      group,
      value: data.value,
      count: data.count,
      pct: gT > 0 ? data.value / gT : 0,
    }))
    .filter((g) => g.value > 0)
    .sort((a, b) => b.value - a.value);

  // Today's portfolio P&L
  let totalDayImpactUSD = 0;
  let totalDayReady = false;
  for (const s of allHoldings) {
    if (s.dayImpactUSD != null) {
      totalDayImpactUSD += s.dayImpactUSD;
      totalDayReady = true;
    }
  }

  // 主面板：全部持股 (不分長短線本帳) 今天的損益
  let homeDayUSD = 0, homeDayReady = false;
  for (const m of MARKETS) for (const x of computedByMkt[m]) if (x.dayImpactUSD != null) { homeDayUSD += x.dayImpactUSD; homeDayReady = true; }

  const indicatorsLoaded = Object.keys(history).length > 0;

  // RS Score: percentile rank of excess return (stock − benchmark) across all holdings
  function pctRank(arr, val) {
    const valid = arr.filter(v => v != null);
    if (!valid.length || val == null) return null;
    return valid.filter(v => v < val).length / valid.length; // 0–1
  }
  const hasBench = Object.keys(benchmarkHistory).length > 0;
  // RS 百分位對「全帳戶」排名再篩到這本帳 — 短線只有幾檔，只在帳內排名會失真。
  const acctHoldings = MARKETS.flatMap((market) => computedByMkt[market].map((s) => ({ ...s, market })));
  const holdingsForRS = acctHoldings.map(s => {
    const b = benchmarkHistory[s.market];
    return {
      ...s,
      ex20d:  (s.ret20d  != null && b?.ret20d  != null) ? s.ret20d  - b.ret20d  : null,
      ex60d:  (s.ret60d  != null && b?.ret60d  != null) ? s.ret60d  - b.ret60d  : null,
      ex120d: (s.ret120d != null && b?.ret120d != null) ? s.ret120d - b.ret120d : null,
      exYTD:  (s.ytdReturn != null && b?.ytdReturn != null) ? s.ytdReturn - b.ytdReturn : null,
    };
  });
  const allEx20  = holdingsForRS.map(s => s.ex20d);
  const allEx60  = holdingsForRS.map(s => s.ex60d);
  const allEx120 = holdingsForRS.map(s => s.ex120d);
  const allExYTD = holdingsForRS.map(s => s.exYTD);
  const allHoldingsWithRS = holdingsForRS.map(s => {
    const p20  = pctRank(allEx20,  s.ex20d);
    const p60  = pctRank(allEx60,  s.ex60d);
    const p120 = pctRank(allEx120, s.ex120d);
    const pYTD = pctRank(allExYTD, s.exYTD);
    let rsScore = null;
    if (p20 != null || p60 != null) {
      let score = 0, w = 0;
      if (p20  != null) { score += 0.35 * p20  * 100; w += 0.35; }
      if (p60  != null) { score += 0.35 * p60  * 100; w += 0.35; }
      if (p120 != null) { score += 0.20 * p120 * 100; w += 0.20; }
      if (pYTD != null) { score += 0.10 * pYTD * 100; w += 0.10; }
      rsScore = w > 0 ? score / w : null;
    }
    return { ...s, rsScore };
  }).filter((s) => inBook(book, s));

  // Watchlist enrichment — same indicators as holdings, plus excess return vs the
  // stock's own market index (ex20d = 1-month, ex60d = 3-month "贏大盤幾 %").
  const watchlistComputed = WATCHLIST.map((s) => {
    const market = marketFromYahoo(s.yahoo);
    const p = prices[s.ticker] ?? null;
    const prevClose = previousCloses[s.ticker] ?? null;
    const hist = history[s.ticker];
    const ma25 = hist?.ma25 ?? null;
    const ma5 = hist?.ma5 ?? null;
    const ma20 = hist?.ma20 ?? null;
    const ma60 = hist?.ma60 ?? null;
    const ma20prev = hist?.ma20prev ?? null;
    const startLocalPrice = hist?.startPrice ?? null;
    const structure = hist?.structure ?? null;
    const bollinger = hist?.bollinger ?? null;
    const volMA5 = hist?.volMA5 ?? null;
    const volMA20 = hist?.volMA20 ?? null;
    const volStatus = getVolStatus(volMA5, volMA20, hist?.prices5);
    const weinstein = hist?.weinstein ?? null;
    const price20dAgo = hist?.price20dAgo ?? null;
    const price60dAgo = hist?.price60dAgo ?? null;
    const price120dAgo = hist?.price120dAgo ?? null;
    const vsMA25 = ma25 != null && p != null ? (p - ma25) / ma25 : null;
    const ytdReturn = startLocalPrice != null && p != null ? (p - startLocalPrice) / startLocalPrice : null;
    const ret20d = price20dAgo != null && p != null ? (p - price20dAgo) / price20dAgo : null;
    const ret60d = price60dAgo != null && p != null ? (p - price60dAgo) / price60dAgo : null;
    const ret120d = price120dAgo != null && p != null ? (p - price120dAgo) / price120dAgo : null;
    const dayChg = p != null && prevClose != null ? (p - prevClose) / prevClose : null;
    const maSignal = getMASignal(p, ma5, ma20, ma60, ma20prev);
    const b = benchmarkHistory[market];
    return {
      ...s, market, localPrice: p, ma25, vsMA25, ma5, ma20, ma60, ma20prev, weinstein,
      // 沒標的當短線 (右側) — 名單原本的判斷就是右側邏輯
      trade: s.trade === "long" ? "long" : "swing",
      entry: (s.trade === "long" ? hist?.entryLeft : hist?.entry) ?? null,
      structure, bollinger, volMA5, volMA20, volStatus,
      ytdReturn, ret20d, ret60d, ret120d, dayChg, maSignal,
      ex20d:  (ret20d  != null && b?.ret20d  != null) ? ret20d  - b.ret20d  : null,
      ex60d:  (ret60d  != null && b?.ret60d  != null) ? ret60d  - b.ret60d  : null,
      ex120d: (ret120d != null && b?.ret120d != null) ? ret120d - b.ret120d : null,
      exYTD:  (ytdReturn != null && b?.ytdReturn != null) ? ytdReturn - b.ytdReturn : null,
    };
  });
  // 有指標後照進場判斷排序 (可進場在最上、別碰在最下)，同級維持名單原順序
  const watchlistSorted = watchlistComputed
    .filter((s) => inBook(book, s))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (a.s.entry?.rank ?? 9) - (b.s.entry?.rank ?? 9) || a.i - b.i)
    .map((x) => x.s);
  const watchGroups = [...new Set(WATCHLIST.map((s) => s.group).filter(Boolean))].sort();
  const totalPositions = allHoldings.length;

  const transactionRows = Object.entries(TRANSACTIONS || {})
    .flatMap(([broker, rows]) => rows.map((tx) => ({ broker, ...tx })))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const transactionStats = Object.entries(TRANSACTIONS || {}).map(
    ([broker, rows]) => {
      const cashFlow = rows.reduce((sum, tx) => sum + (tx.amount || 0), 0);
      const tradeCount = rows.filter((tx) => tx.type === "Buy" || tx.type === "Sell").length;
      const income = rows.reduce((sum, tx) => {
        const t = tx.type || "";
        return /Dividend|Interest|Payment in Lieu/i.test(t)
          ? sum + (tx.amount || 0)
          : sum;
      }, 0);
      const feesAndTax = rows.reduce((sum, tx) => {
        const t = tx.type || "";
        return /Fee|Tax|Withholding|Interest/i.test(t) && (tx.amount || 0) < 0
          ? sum + (tx.amount || 0)
          : sum;
      }, 0);
      const withdrawals = rows.reduce((sum, tx) => {
        const t = tx.type || "";
        return /Withdrawal|Wire Sent|MoneyLink Transfer|Disbursement/i.test(t)
          ? sum + (tx.amount || 0)
          : sum;
      }, 0);
      const deposits = rows.reduce((sum, tx) => {
        const t = tx.type || "";
        return /Deposit|Wire Received|Electronic Fund Transfer/i.test(t) && (tx.amount || 0) > 0
          ? sum + (tx.amount || 0)
          : sum;
      }, 0);
      return { broker, count: rows.length, cashFlow, tradeCount, income, feesAndTax, deposits, withdrawals };
    },
  );

  // MA Signal alerts — only meaningful after indicators are loaded
  const ALERT_SIGNALS = ["BEARISH", "TURNING", "WEAKENING"];
  const maAlertStocks = indicatorsLoaded
    ? allHoldings.filter((s) => ALERT_SIGNALS.includes(s.maSignal))
    : [];
  const alertCount = maAlertStocks.length;

  return (
    <div style={{ padding: "20px 24px", maxWidth: 1200, margin: "0 auto" }}>
      {/* ── 子頁切換 ── */}
      <div style={{ display: "flex", gap: 6, marginBottom: 18, flexWrap: "wrap", position: "sticky", top: 0, zIndex: 20,
        background: "#0a0e1a", padding: "8px 0", borderBottom: "1px solid #1e293b" }}>
        {SECTIONS.map(([k, label], i) => (
          <button key={k} onClick={() => go(k)} title={t("快捷鍵 {n}", { n: i + 1 })}
            style={{ padding: "8px 16px", borderRadius: 8, border: "none", fontFamily: "inherit", fontSize: 14, fontWeight: 600, cursor: "pointer",
              background: section === k ? "#3b82f6" : "#1e293b", color: section === k ? "#fff" : "#94a3b8" }}>
            {t(label)}
          </button>
        ))}
        <div style={{ marginLeft: "auto", display: "flex", gap: 4, alignItems: "center" }}>
          {QUICK_LINKS.map(([icon, name, url, invert]) => (
            <a key={name} href={url} target="_blank" rel="noopener noreferrer" title={t(name)}
              style={{ display: "flex", width: 34, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 8, transition: "background .15s" }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "#1e293b")} onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
              <img src={`/icons/${icon}.png`} alt={t(name)} width={22} height={22}
                style={{ borderRadius: 5, filter: invert ? "invert(1)" : "none", opacity: 0.92 }} />
            </a>
          ))}
          {/* 介面語言：中文 / English (存在這台瀏覽器) */}
          <button onClick={() => setLang(LANG === "zh" ? "en" : "zh")} title={LANG === "zh" ? "Switch to English" : "切換成中文"}
            style={{ marginLeft: 6, padding: "6px 10px", borderRadius: 8, border: "1px solid #334155", background: "transparent",
              color: "#94a3b8", fontFamily: "inherit", fontSize: 12, fontWeight: 600, cursor: "pointer" }}>
            {LANG === "zh" ? "EN" : "中文"}
          </button>
        </div>
      </div>

      {section === "home" && (
        <HomeView go={go} assets={{
          totalUSD: totalAssetsUSD, stockPct: stockAllocPct, cashEquivPct: cashEquivAllocPct, cashPct: cashAllocPct,
          dayUSD: homeDayUSD, dayReady: homeDayReady, ytd: ytdReal?.ytd_return ?? null,
        }} />
      )}
      {section === "spending" && <SpendingView />}
      {section === "news" && <NewsView />}
      {section === "calendar" && <CalendarCard days={14} />}
      {section === "weather" && <WeatherView />}
      {section === "todos" && <TodoCard />}
      {section === "mail" && <MailView />}
      {section === "quotes" && <QuotesView />}
      {section === "residency" && <ResidencyView />}

      {section === "stocks" && (<>
      {/* ── 股票頁的標題列 (MA25 / Refresh / 自動更新)：只在股票頁 ── */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          marginBottom: 12,
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        {/* 左邊：匯率 + 券商資料異常 (例：Schwab 授權過期) 的提醒；標題已由頁籤「📈 股票」表示，不另外顯示 */}
        <div>
        {updated && (
          <div
            style={{
              display: "flex",
              gap: 20,
              marginTop: 8,
              fontSize: 12,
              color: "#94a3b8",
              flexWrap: "wrap",
            }}
          >
            <span>
              💱 1 USD ={" "}
              <strong style={{ color: "#f1f5f9", ...mono }}>
                {fx.jpyusd ? fmt(1 / fx.jpyusd, 2) : "—"}
              </strong>{" "}
              JPY
            </span>
            <span>
              💱 1 USD ={" "}
              <strong style={{ color: "#f1f5f9", ...mono }}>
                {fx.twdusd ? fmt(1 / fx.twdusd, 2) : "—"}
              </strong>{" "}
              TWD
            </span>
            <span>
              💱 1 USD ={" "}
              <strong style={{ color: "#f1f5f9", ...mono }}>
                {fx.krwusd ? fmt(1 / fx.krwusd, 0) : "—"}
              </strong>{" "}
              KRW
            </span>
          </div>
        )}
          <FeedAlerts alerts={typeof FEED_ALERTS !== "undefined" ? FEED_ALERTS : []} />
        </div>
        <div
          style={{
            textAlign: "right",
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              onClick={loadIndicators}
              disabled={indicatorsLoading || loading}
              style={{
                padding: "10px 16px",
                borderRadius: 8,
                border: "1px solid #334155",
                fontFamily: "inherit",
                background: indicatorsLoaded ? "#0f2a1a" : "#1e293b",
                color: indicatorsLoaded ? "#4ade80" : "#94a3b8",
                fontWeight: 600,
                fontSize: 13,
                cursor: indicatorsLoading ? "wait" : "pointer",
              }}
            >
              {indicatorsLoading
                ? "⏳ Loading..."
                : indicatorsLoaded
                  ? "📊 MA25 ✓"
                  : "📊 Load MA25"}
            </button>
            <button
              onClick={doFetch}
              disabled={loading}
              style={{
                padding: "10px 28px",
                borderRadius: 8,
                border: "none",
                fontFamily: "inherit",
                background: loading
                  ? "#1e293b"
                  : "linear-gradient(135deg,#3b82f6,#1d4ed8)",
                color: "#fff",
                fontWeight: 600,
                fontSize: 14,
                cursor: loading ? "wait" : "pointer",
                boxShadow: loading
                  ? "none"
                  : "0 4px 20px rgba(59,130,246,0.35)",
              }}
            >
              {loading ? "⏳ " + step : "🔄 Refresh"}
            </button>
            <label
              style={{
                fontSize: 11,
                color: "#64748b",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 4,
              }}
            >
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                style={{ accentColor: "#3b82f6" }}
              />
              Auto 60s
            </label>
          </div>
          {updated && (
            <p style={{ fontSize: 11, color: "#475569" }}>
              {updated.toLocaleTimeString()} • {Object.keys(prices).length}/
              {totalPositions} prices
            </p>
          )}
        </div>
      </div>

      {error && (
        <div
          style={{
            background: "#450a0a",
            border: "1px solid #7f1d1d",
            borderRadius: 10,
            padding: "12px 16px",
            marginBottom: 16,
            fontSize: 13,
            color: "#fca5a5",
          }}
        >
          ⚠️ {error}
        </div>
      )}


      {/* ── Market Trend (大盤 MA 趨勢) ── */}
      {Object.keys(benchmarkHistory).length > 0 && (
        <div
          style={{
            background: "#111827",
            borderRadius: 12,
            border: "1px solid #1e293b",
            padding: "12px 20px",
            marginBottom: 16,
            display: "flex",
            gap: 12,
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <span style={{ fontSize: 11, color: "#475569", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1, marginRight: 4 }}>{t("大盤趨勢")}</span>
          {Object.entries(META).map(([market, m]) => {
            const b = benchmarkHistory[market];
            if (!b) return null;
            const sig = getMASignal(b.currentPrice, b.ma5, b.ma20, b.ma60, b.ma20prev);
            const sm = sig ? MA_SIGNAL_META[sig] : null;
            return (
              <div
                key={market}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  background: sm ? sm.bg : "#0f172a",
                  border: "1px solid " + (sm ? sm.border : "#1e293b"),
                  borderRadius: 8,
                  padding: "6px 12px",
                  flex: "1 1 auto",
                  minWidth: 200,
                }}
              >
                <span style={{ fontSize: 16 }}>{m.flag}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: m.color }}>{m.benchmarkName}</span>
                    {sig && sm && (
                      <span style={{ fontSize: 11, fontWeight: 700, color: sm.color }}>
                        {sm.icon} {t(sm.label)}
                      </span>
                    )}
                    {!sig && <span style={{ fontSize: 11, color: "#475569" }}>{t("載入中…")}</span>}
                  </div>
                  {sig && sm && (
                    <div style={{ fontSize: 10, color: "#64748b", marginTop: 2 }}>{t(sm.desc)}</div>
                  )}
                  {b.ma5 != null && b.ma20 != null && (
                    <div style={{ fontSize: 10, color: "#475569", marginTop: 3, ...mono }}>
                      MA5 {fmt(b.ma5, 0)}
                      {" · "}
                      MA20 {fmt(b.ma20, 0)}
                      {b.ma60 != null && <span>{" · "}MA60 {fmt(b.ma60, 0)}</span>}
                      {b.ytdReturn != null && (
                        <span style={{ marginLeft: 8, color: b.ytdReturn >= 0 ? "#4ade80" : "#f87171" }}>
                          YTD {fmtPct(b.ytdReturn)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── 長線計分卡 (預設收合) ── */}
      {window.FEATURES?.trading && typeof ScorecardCard !== "undefined" && <ScorecardCard data={scorecard} onUpdate={setScorecard} />}

      {/* ── 散戶情緒 ── */}
      <SentimentPanel rows={sentiment} book={book} margin={margin} semis={semis} cap={cap} finra={finra} credit={credit} ndc={ndc} />

      {/* ── Grand Total ── */}
      <div
        style={{
          background: "linear-gradient(160deg,#141c2e,#0f172a)",
          borderRadius: 16,
          padding: "24px 28px",
          marginBottom: 20,
          border: "1px solid #1e293b",
          boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            flexWrap: "wrap",
            gap: 20,
          }}
        >
          <div>
            <p
              style={{
                fontSize: 11,
                color: "#64748b",
                textTransform: "uppercase",
                letterSpacing: 1.5,
                fontWeight: 600,
              }}
            >
              {book === "all" ? "Total Portfolio Value" : t("{book}部位市值", { book: t(BOOK_META[book].label) })}
            </p>
            <p
              style={{
                fontSize: 38,
                fontWeight: 700,
                marginTop: 4,
                ...mono,
                color: "#f1f5f9",
              }}
            >
              {gT > 0 ? fmtUSD(gT) : "Loading..."}
            </p>
            {gTjpy != null && (
              <p
                style={{
                  fontSize: 14,
                  color: "#94a3b8",
                  marginTop: 6,
                  ...mono,
                }}
              >
                <span style={{ color: "#ef4444", marginRight: 4 }}>¥</span>
                {fmt(gTjpy, 0)} JPY
              </p>
            )}
            {gTtwd != null && (
              <p
                style={{
                  fontSize: 14,
                  color: "#94a3b8",
                  marginTop: 2,
                  ...mono,
                }}
              >
                <span style={{ color: "#22c55e", marginRight: 4 }}>NT$</span>
                {fmt(gTtwd, 0)} TWD
              </p>
            )}
          </div>
          {gT > 0 && (
            <div style={{ textAlign: "right" }}>
              <p
                style={{
                  fontSize: 11,
                  color: "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: 1.5,
                  fontWeight: 600,
                }}
              >
                Total Gain / Loss
              </p>
              <p
                style={{
                  fontSize: 26,
                  fontWeight: 700,
                  marginTop: 4,
                  ...mono,
                  color: gGL >= 0 ? "#4ade80" : "#f87171",
                }}
              >
                {gGL >= 0 ? "+" : ""}
                {fmtUSD(gGL)}
              </p>
              <p
                style={{
                  fontSize: 15,
                  marginTop: 2,
                  ...mono,
                  color: gPct >= 0 ? "#4ade80" : "#f87171",
                }}
              >
                {fmtPct(gPct)}
              </p>
              {totalDayReady && gT > totalDayImpactUSD && (
                <p style={{ fontSize: 12, marginTop: 6, color: "#64748b" }}>
                  Today:{" "}
                  <span style={{ ...mono, fontWeight: 600, color: totalDayImpactUSD >= 0 ? "#4ade80" : "#f87171" }}>
                    {fmtPct(totalDayImpactUSD / (gT - totalDayImpactUSD))}
                  </span>
                </p>
              )}
              {/* returns.json 的資金加權 YTD 是全帳戶算的，拆不到單一本帳 → 只在「全部」顯示 */}
              {book === "all" && ytdReal && ytdReal.ytd_return != null && (
                <div style={{ marginTop: 8 }}>
                  <p style={{ fontSize: 12, color: "#64748b" }}>
                    {t("YTD 持股報酬")}{" "}
                    <span
                      style={{
                        ...mono,
                        fontWeight: 700,
                        fontSize: 15,
                        color: ytdReal.ytd_return >= 0 ? "#4ade80" : "#f87171",
                      }}
                    >
                      {fmtPct(ytdReal.ytd_return)}
                    </span>
                    <span style={{ marginLeft: 6, color: "#475569", fontSize: 10 }}>
                      {(ytdReal.coverage?.included_brokers || []).map((b) => ({ "Interactive Brokers": "IB", "Charles Schwab": "Schwab", "玉山證券": t("玉山") }[b] || b)).join("+")}{t("·含股息·不含現金")}
                    </span>
                  </p>
                  {ytdReal.total_assets?.return != null && (
                    <p style={{ fontSize: 12, marginTop: 2, color: "#64748b" }}
                      title={t("年初現金 {cash} · 外部資金進出 {flows}", { cash: Object.entries(ytdReal.total_assets.start_cash_by_broker || {}).map(([k, v]) => `${t(k)} ${fmtUSD(v)}`).join(" / "), flows: fmtUSD(ytdReal.total_assets.external_flows_usd) })}>
                      {t("YTD 總資產報酬")}{" "}
                      <span style={{ ...mono, fontWeight: 700, fontSize: 15, color: ytdReal.total_assets.return >= 0 ? "#4ade80" : "#f87171" }}>
                        {fmtPct(ytdReal.total_assets.return)}
                      </span>
                      <span style={{ marginLeft: 6, color: "#475569", fontSize: 10 }}>
                        {t("含現金 · 年初 {v}", { v: fmtUSD(ytdReal.total_assets.start_usd) })}
                        {ytdReal.total_assets.esun_start_inferred && <span style={{ color: "#fbbf24" }}> · {t("玉山年初現金為推估")}</span>}
                      </span>
                    </p>
                  )}
                  {ytdReal.total_assets?.asset_change_pct != null && !ytdReal.total_assets.esun_start_inferred && (
                    <p style={{ fontSize: 11, marginTop: 2, color: "#64748b" }}>
                      {t("資產實際增減")}{" "}
                      <span style={{ ...mono, fontWeight: 700, color: ytdReal.total_assets.asset_change_pct >= 0 ? "#4ade80" : "#f87171" }}>
                        {fmtPct(ytdReal.total_assets.asset_change_pct)}
                      </span>
                      {" "}<span style={mono}>{fmtUSD(ytdReal.total_assets.asset_change_usd)}</span>
                      <span style={{ marginLeft: 6, color: "#475569", fontSize: 10 }}>
                        {t("已扣生活費等流出 {v}", { v: fmtUSD(ytdReal.total_assets.external_flows_usd) })}
                      </span>
                    </p>
                  )}
                  <p style={{ fontSize: 11, marginTop: 2, color: "#64748b" }}>
                    {t("損益")}{" "}
                    <span style={{ ...mono, color: ytdReal.pnl_usd >= 0 ? "#4ade80" : "#f87171" }}>
                      {fmtUSD(ytdReal.pnl_usd)}
                    </span>
                    {" · " + t("股息") + " "}
                    <span style={mono}>{fmtUSD(ytdReal.dividends_usd)}</span>
                  </p>
                  {ytdReal.coverage && ytdReal.coverage.excluded_brokers?.length > 0 && (
                    <p style={{ fontSize: 10, marginTop: 2, color: "#fbbf24" }}>
                      {t("未含 {list}", { list: ytdReal.coverage.excluded_brokers.map((b) => t(b)).join(" / ") })}
                    </p>
                  )}
                  <p style={{ fontSize: 10, marginTop: 3, color: "#475569" }}>
                    {t("算於 {time}", { time: (ytdReal.computed_at || "").slice(0, 16).replace("T", " ") })}
                    <button
                      onClick={recomputeReturns}
                      disabled={ytdBusy}
                      style={{
                        marginLeft: 8,
                        fontSize: 10,
                        cursor: ytdBusy ? "default" : "pointer",
                        background: "#1e293b",
                        color: "#e2e8f0",
                        border: "1px solid #334155",
                        borderRadius: 6,
                        padding: "2px 8px",
                      }}
                    >
                      {ytdBusy ? t("重算中…") : t("🔄 重算")}
                    </button>
                  </p>
                  {ytdMsg && <p style={{ fontSize: 10, marginTop: 2, color: "#fbbf24" }}>{ytdMsg}</p>}
                </div>
              )}
            </div>
          )}
        </div>
        {gT > 0 && (
          <div style={{ marginTop: 20 }}>
            <div
              style={{
                display: "flex",
                borderRadius: 6,
                overflow: "hidden",
                height: 8,
              }}
            >
              {["US", "JPN", "TW", "KOR"].map((m) => {
                const p = mkts[m].tv / gT;
                return p > 0 ? (
                  <div
                    key={m}
                    style={{ width: p * 100 + "%", background: META[m].color }}
                  />
                ) : null;
              })}
            </div>
            <div
              style={{
                display: "flex",
                gap: 24,
                marginTop: 8,
                flexWrap: "wrap",
              }}
            >
              {["US", "JPN", "TW", "KOR"].filter((m) => book === "all" || mkts[m].stocks.length > 0).map((m) => (
                <span key={m} style={{ fontSize: 12, color: "#94a3b8" }}>
                  <span
                    style={{
                      display: "inline-block",
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      background: META[m].color,
                      marginRight: 6,
                    }}
                  />
                  {META[m].flag} {fmt((mkts[m].tv / gT) * 100, 1)}%
                  <span style={{ color: "#475569", marginLeft: 4 }}>
                    ({fmtUSD(mkts[m].tv)})
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
        {groupAllocations.length > 0 && (
          <div
            style={{
              marginTop: 16,
              paddingTop: 16,
              borderTop: "1px solid #1e293b",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                gap: 12,
                marginBottom: 8,
              }}
            >
              <p
                style={{
                  fontSize: 10,
                  color: "#64748b",
                  textTransform: "uppercase",
                  letterSpacing: 1.2,
                  fontWeight: 600,
                  margin: 0,
                }}
              >
                Group Allocation
              </p>
              <span style={{ fontSize: 11, color: "#475569" }}>
                Stocks only · by market value
              </span>
            </div>
            <div
              style={{
                display: "flex",
                borderRadius: 6,
                overflow: "hidden",
                height: 8,
                background: "#1e293b",
              }}
            >
              {groupAllocations.map((g, i) => (
                <div
                  key={g.group}
                  title={`${g.group} ${fmt(g.pct * 100, 1)}%`}
                  style={{
                    width: g.pct * 100 + "%",
                    background: getGroupColor(g.group, i),
                  }}
                />
              ))}
            </div>
            <div
              style={{
                display: "flex",
                gap: 10,
                marginTop: 10,
                flexWrap: "wrap",
              }}
            >
              {groupAllocations.map((g, i) => (
                <span
                  key={g.group}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    color: "#94a3b8",
                    padding: "4px 8px",
                    borderRadius: 6,
                    background: "#0f172a",
                    border: "1px solid #1e293b",
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      background: getGroupColor(g.group, i),
                    }}
                  />
                  <span style={{ color: "#cbd5e1", fontWeight: 600 }}>
                    {g.group}
                  </span>
                  <span style={{ ...mono }}>{fmt(g.pct * 100, 1)}%</span>
                  <span style={{ color: "#475569" }}>
                    {fmtUSD(g.value)} · {g.count}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
        {gT > 0 && (
          <div
            style={{
              marginTop: 16,
              paddingTop: 16,
              borderTop: "1px solid #1e293b",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                flexWrap: "wrap",
                gap: 16,
              }}
            >
              <div>
                <p
                  style={{
                    fontSize: 10,
                    color: "#64748b",
                    textTransform: "uppercase",
                    letterSpacing: 1.2,
                    fontWeight: 600,
                    marginBottom: 4,
                  }}
                >
                  Total Assets (Stocks + Cash Equiv + Cash)
                </p>
                <p
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    ...mono,
                    color: "#f1f5f9",
                    marginBottom: 4,
                  }}
                >
                  {fmtUSD(totalAssetsUSD)}
                </p>
                <p style={{ fontSize: 12, color: "#94a3b8", marginBottom: 4 }}>
                  Stocks{" "}
                  <span style={{ ...mono, color: "#f1f5f9", fontWeight: 600 }}>
                    {stockAllocPct != null
                      ? fmt(stockAllocPct * 100, 1) + "%"
                      : "—"}
                  </span>
                  {cashEquivUSD > 0 && (
                    <>
                      {"  ·  "}
                      Cash Equiv{" "}
                      <span style={{ ...mono, color: "#2dd4bf", fontWeight: 600 }}>
                        {cashEquivAllocPct != null
                          ? fmt(cashEquivAllocPct * 100, 1) + "%"
                          : "—"}
                      </span>
                    </>
                  )}
                  {"  ·  "}
                  Cash{" "}
                  <span style={{ ...mono, color: "#f59e0b", fontWeight: 600 }}>
                    {cashAllocPct != null
                      ? fmt(cashAllocPct * 100, 1) + "%"
                      : "—"}
                  </span>
                </p>
                {fx.jpyusd && (
                  <p style={{ fontSize: 14, color: "#94a3b8", marginTop: 2, ...mono }}>
                    <span style={{ color: "#ef4444", marginRight: 4 }}>¥</span>
                    {fmt(totalAssetsUSD / fx.jpyusd, 0)} JPY
                  </p>
                )}
                {fx.twdusd && (
                  <p style={{ fontSize: 14, color: "#94a3b8", marginTop: 2, ...mono }}>
                    <span style={{ color: "#22c55e", marginRight: 4 }}>NT$</span>
                    {fmt(totalAssetsUSD / fx.twdusd, 0)} TWD
                  </p>
                )}
              </div>
              <div style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
                {cashEquivUSD > 0 && (
                  <div style={{ textAlign: "right" }}>
                    <p
                      style={{
                        fontSize: 10,
                        color: "#64748b",
                        fontWeight: 600,
                        margin: 0,
                        textTransform: "uppercase",
                        letterSpacing: 0.8,
                      }}
                    >
                      Cash Equivalents
                    </p>
                    <p
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        ...mono,
                        color: "#2dd4bf",
                        margin: "2px 0",
                      }}
                    >
                      {fmtUSD(cashEquivUSD)}
                    </p>
                    {cashEquivHoldings.map((s) => (
                      <p
                        key={s.ticker}
                        style={{
                          fontSize: 10,
                          color: "#475569",
                          margin: 0,
                          ...mono,
                        }}
                      >
                        {s.ticker} {fmt(s.qty, 0)} @ {s.broker}
                      </p>
                    ))}
                  </div>
                )}
                {Object.entries(CASH).map(([broker, currencies]) => {
                  const usd = cashUSD[broker] || 0;
                  return (
                    <div key={broker} style={{ textAlign: "right" }}>
                      <p
                        style={{
                          fontSize: 10,
                          color: "#64748b",
                          fontWeight: 600,
                          margin: 0,
                          textTransform: "uppercase",
                          letterSpacing: 0.8,
                        }}
                      >
                        {broker}
                      </p>
                      <p
                        style={{
                          fontSize: 13,
                          fontWeight: 600,
                          ...mono,
                          color: usd > 0 ? "#f1f5f9" : "#475569",
                          margin: "2px 0",
                        }}
                      >
                        {fmtUSD(usd)}
                      </p>
                      {(currencies.JPY || 0) > 0 && (
                        <p
                          style={{
                            fontSize: 10,
                            color: "#475569",
                            margin: 0,
                            ...mono,
                          }}
                        >
                          ¥{fmt(currencies.JPY, 0)}
                        </p>
                      )}
                      {(currencies.TWD || 0) > 0 && (
                        <p
                          style={{
                            fontSize: 10,
                            color: "#475569",
                            margin: 0,
                            ...mono,
                          }}
                        >
                          NT${fmt(currencies.TWD, 0)}
                        </p>
                      )}
                      {currencies.KRW != null && currencies.KRW !== 0 && (
                        <p
                          style={{
                            fontSize: 10,
                            color: "#475569",
                            margin: 0,
                            ...mono,
                          }}
                        >
                          ₩{fmt(currencies.KRW, 0)}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div
              style={{
                marginTop: 10,
                borderRadius: 6,
                overflow: "hidden",
                height: 6,
                display: "flex",
                background: "#1e293b",
              }}
            >
              <div
                style={{
                  width: (stockAllocPct || 0) * 100 + "%",
                  background: "#3b82f6",
                }}
              />
              <div
                style={{
                  width: (cashEquivAllocPct || 0) * 100 + "%",
                  background: "#14b8a6",
                }}
              />
              <div
                style={{
                  width: (cashAllocPct || 0) * 100 + "%",
                  background: "#f59e0b",
                }}
              />
            </div>
            <div style={{ display: "flex", gap: 16, marginTop: 5 }}>
              <span style={{ fontSize: 11, color: "#94a3b8" }}>
                <span
                  style={{
                    display: "inline-block",
                    width: 8,
                    height: 8,
                    borderRadius: 2,
                    background: "#3b82f6",
                    marginRight: 5,
                  }}
                />
                Stocks
              </span>
              {cashEquivUSD > 0 && (
                <span style={{ fontSize: 11, color: "#94a3b8" }}>
                  <span
                    style={{
                      display: "inline-block",
                      width: 8,
                      height: 8,
                      borderRadius: 2,
                      background: "#14b8a6",
                      marginRight: 5,
                    }}
                  />
                  Cash Equivalents
                </span>
              )}
              <span style={{ fontSize: 11, color: "#94a3b8" }}>
                <span
                  style={{
                    display: "inline-block",
                    width: 8,
                    height: 8,
                    borderRadius: 2,
                    background: "#f59e0b",
                    marginRight: 5,
                  }}
                />
                Cash · Edit in portfolio.js
              </span>
            </div>
            <NetWorthChart rows={netWorthHistory} />
          </div>
        )}
      </div>

      {/* ── Book Toggle：長線 / 短線分帳 ── */}
      <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
        {["long", "swing", "all"].map((b) => {
          const bm = BOOK_META[b];
          const on = book === b;
          return (
            <button
              key={b}
              onClick={() => setBook(b)}
              style={{
                padding: "8px 18px",
                borderRadius: 8,
                border: `1px solid ${on ? bm.color : "#334155"}`,
                fontFamily: "inherit",
                background: on ? "#0f172a" : "transparent",
                color: on ? bm.color : "#64748b",
                fontWeight: 700,
                fontSize: 13,
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              {bm.icon} {t(bm.label)}{" "}
              <span style={{ ...mono, fontWeight: 600 }}>({bookCounts[b]})</span>
              <span style={{ display: "block", fontSize: 10, fontWeight: 500, color: on ? "#94a3b8" : "#475569" }}>
                {t(bm.sub)}
              </span>
            </button>
          );
        })}
      </div>

      {/* ── View Toggle ── */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16, flexWrap: "wrap" }}>
        {[
          ["market", "📋 By Market", false],
          ["all", "🌐 All Holdings", false],
          ["watchlist", "👀 Watchlist", false],
          ["transactions", "🧾 Transactions", false],
          ["maalert", alertCount > 0 ? `📉 MA Alert (${alertCount})` : "📉 MA Alert", alertCount > 0],
          ["rs", "💪 RS Rank", false],
        ].map(([v, label, hasAlert]) => (
          <button
            key={v}
            onClick={() => setActiveView(v)}
            style={{
              padding: "8px 20px",
              borderRadius: 8,
              border: hasAlert && activeView !== v ? "1px solid #7f1d1d" : "none",
              fontFamily: "inherit",
              background: activeView === v
                ? hasAlert ? "#dc2626" : "#3b82f6"
                : hasAlert ? "#450a0a" : "#1e293b",
              color: activeView === v ? "#fff" : hasAlert ? "#fca5a5" : "#94a3b8",
              fontWeight: 600,
              fontSize: 13,
              cursor: "pointer",
            }}
          >
            {t(label)}
          </button>
        ))}
      </div>


      {/* ── Transactions View ── */}
      {activeView === "transactions" && (
        <div style={{ marginBottom: 20 }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
              marginBottom: 14,
            }}
          >
            {transactionStats.map((s) => (
              <div
                key={s.broker}
                style={{
                  background: "#111827",
                  borderRadius: 12,
                  border: "1px solid #1e293b",
                  padding: "14px 16px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                  <div>
                    <p style={{ fontSize: 11, color: "#64748b", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1 }}>
                      {s.broker}
                    </p>
                    <p style={{ fontSize: 22, fontWeight: 700, color: "#f1f5f9", ...mono }}>
                      {s.count}
                    </p>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <p style={{ fontSize: 11, color: "#64748b" }}>Net Amount</p>
                    <p style={{ fontSize: 14, fontWeight: 700, ...mono, color: s.cashFlow >= 0 ? "#4ade80" : "#f87171" }}>
                      {s.cashFlow >= 0 ? "+" : ""}{fmtUSD(s.cashFlow)}
                    </p>
                  </div>
                </div>
                <div style={{ marginTop: 10, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, fontSize: 11, color: "#94a3b8" }}>
                  <span>Trades <strong style={{ color: "#cbd5e1", ...mono }}>{s.tradeCount}</strong></span>
                  <span>Income <strong style={{ color: "#4ade80", ...mono }}>{fmtUSD(s.income)}</strong></span>
                  <span>Deposits <strong style={{ color: "#4ade80", ...mono }}>{fmtUSD(s.deposits)}</strong></span>
                  <span>Withdrawals <strong style={{ color: "#f87171", ...mono }}>{fmtUSD(s.withdrawals)}</strong></span>
                </div>
              </div>
            ))}
          </div>

          {BROKER_PERFORMANCE?.Schwab && (
            <div
              style={{
                background: "#0f172a",
                borderRadius: 12,
                border: "1px solid #1e293b",
                padding: "12px 16px",
                marginBottom: 14,
                display: "flex",
                gap: 18,
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600, textTransform: "uppercase", letterSpacing: 1 }}>
                Schwab reported performance
              </span>
              <span style={{ fontSize: 12, color: "#94a3b8" }}>
                YTD{" "}
                <strong style={{ color: "#4ade80", ...mono }}>
                  {fmtPct(BROKER_PERFORMANCE.Schwab.ytd.return)}
                </strong>
              </span>
              <span style={{ fontSize: 12, color: "#94a3b8" }}>
                Since {BROKER_PERFORMANCE.Schwab.since.from}{" "}
                <strong style={{ color: "#4ade80", ...mono }}>
                  {fmtPct(BROKER_PERFORMANCE.Schwab.since.annualizedReturn)}
                </strong>{" "}
                annualized
              </span>
              <span style={{ fontSize: 12, color: "#94a3b8" }}>
                Ending value{" "}
                <strong style={{ color: "#f1f5f9", ...mono }}>
                  {fmtUSD(BROKER_PERFORMANCE.Schwab.ytd.endingValue)}
                </strong>
              </span>
            </div>
          )}

          <div
            style={{
              background: "#111827",
              borderRadius: 14,
              border: "1px solid #1e293b",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "14px 24px",
                borderBottom: "1px solid #1e293b",
                display: "flex",
                alignItems: "center",
                gap: 12,
              }}
            >
              <h2 style={{ fontSize: 15, fontWeight: 700, color: "#f1f5f9", margin: 0 }}>
                Transaction Ledger
              </h2>
              <span style={{ fontSize: 12, color: "#64748b" }}>
                {transactionRows.length} rows · edit in portfolio.js
              </span>
            </div>
            <div style={{ overflowX: "auto", maxHeight: 620 }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, minWidth: 980 }}>
                <thead style={{ position: "sticky", top: 0, background: "#111827", zIndex: 1 }}>
                  <tr style={{ color: "#64748b", fontSize: 10, textTransform: "uppercase", letterSpacing: 0.8 }}>
                    {["Date", "Broker", "Type", "Symbol", "Description", "Qty", "Price", "Fees", "Amount"].map((h, i) => (
                      <th key={h} style={{ padding: "8px 10px", textAlign: i < 5 ? "left" : "right", fontWeight: 600 }}>
                        {t(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {transactionRows.map((tx, i) => (
                    <tr key={tx.broker + tx.date + tx.type + i} style={{ borderTop: "1px solid #1e293b", background: i % 2 ? "#0d111d" : "transparent" }}>
                      <td style={{ padding: "7px 10px", ...mono, color: "#94a3b8", whiteSpace: "nowrap" }}>
                        {tx.date}
                        {tx.asOf && <span style={{ color: "#475569", marginLeft: 4 }}>as of {tx.asOf}</span>}
                      </td>
                      <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>
                        <span style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, background: "#1e293b", color: "#94a3b8" }}>
                          {tx.broker}
                        </span>
                      </td>
                      <td style={{ padding: "7px 10px", color: "#cbd5e1", whiteSpace: "nowrap" }}>{tx.type}</td>
                      <td style={{ padding: "7px 10px", ...mono, fontWeight: 700, color: tx.symbol ? "#38bdf8" : "#475569" }}>
                        {tx.symbol || "—"}
                      </td>
                      <td style={{ padding: "7px 10px", color: "#94a3b8", maxWidth: 300, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {tx.description || "—"}
                      </td>
                      <td style={{ padding: "7px 10px", textAlign: "right", ...mono, color: tx.quantity != null ? "#cbd5e1" : "#475569" }}>
                        {tx.quantity != null ? fmt(tx.quantity, tx.quantity % 1 !== 0 ? 4 : 0) : "—"}
                      </td>
                      <td style={{ padding: "7px 10px", textAlign: "right", ...mono, color: tx.price != null ? "#cbd5e1" : "#475569" }}>
                        {tx.price != null ? fmt(tx.price, tx.price >= 1000 ? 0 : 4) : "—"}
                      </td>
                      <td style={{ padding: "7px 10px", textAlign: "right", ...mono, color: tx.fees != null ? "#f87171" : "#475569" }}>
                        {tx.fees != null ? fmtUSD(tx.fees) : "—"}
                      </td>
                      <td style={{ padding: "7px 10px", textAlign: "right", ...mono, fontWeight: 700, color: tx.amount != null ? tx.amount >= 0 ? "#4ade80" : "#f87171" : "#475569" }}>
                        {tx.amount != null ? (tx.amount >= 0 ? "+" : "") + fmtUSD(tx.amount) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── All Holdings View ── */}
      {activeView === "all" && (
        <div
          style={{
            background: "#111827",
            borderRadius: 14,
            border: "1px solid #1e293b",
            overflow: "hidden",
            marginBottom: 20,
          }}
        >
          <div
            style={{
              padding: "14px 24px",
              borderBottom: "1px solid #1e293b",
              display: "flex",
              alignItems: "center",
              gap: 12,
            }}
          >
            <h2
              style={{
                fontSize: 15,
                fontWeight: 700,
                color: "#f1f5f9",
                margin: 0,
              }}
            >
              All Holdings
            </h2>
            <span style={{ fontSize: 12, color: "#64748b" }}>
              {allHoldings.length} positions · sorted by value
            </span>
            {!indicatorsLoaded && (
              <span
                style={{ fontSize: 11, color: "#475569", marginLeft: "auto" }}
              >
                Click "📊 Load MA25" above to see technical indicators
              </span>
            )}
          </div>
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 12,
                minWidth: indicatorsLoaded ? 1200 : 1040,
              }}
            >
              <thead>
                <tr
                  style={{
                    color: "#64748b",
                    fontSize: 10,
                    textTransform: "uppercase",
                    letterSpacing: 0.8,
                  }}
                >
                  {[
                    "Market",
                    "Ticker",
                    "Name",
                    "Group",
                    "Qty",
                    "Local Price",
                    "Day %",
                    "Value (USD)",
                    "Cost (USD)",
                    "G/L (USD)",
                    "Return",
                    "% Total",
                    ...(indicatorsLoaded ? [tk("乖離率 (MA25)")] : []),
                    "Acct",
                  ].map((h, i) => (
                    <th
                      key={h}
                      style={{
                        padding: "8px 10px",
                        textAlign: i < 4 ? "left" : "right",
                        fontWeight: 600,
                      }}
                    >
                      {t(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {allHoldings.map((st, i) => {
                  const m = META[st.market];
                  const pT = gT > 0 && st.valUSD ? st.valUSD / gT : null;
                  const hasP = st.localPrice != null;
                  const isUS = st.market === "US";
                  return (
                    <tr
                      key={st.ticker + st.market}
                      style={{
                        borderTop: "1px solid #1e293b",
                        background: i % 2 ? "#0d111d" : "transparent",
                      }}
                    >
                      <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>
                        <span style={{ fontSize: 14, marginRight: 5 }}>
                          {m.flag}
                        </span>
                        <span
                          style={{
                            fontSize: 10,
                            color: m.color,
                            fontWeight: 600,
                          }}
                        >
                          {st.market}
                        </span>
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          fontWeight: 600,
                          ...mono,
                          color: m.color,
                        }}
                      >
                        {st.ticker}
                        {tradeToggle(st)}
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          color: "#cbd5e1",
                          maxWidth: 160,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {st.name}
                      </td>
                      <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>
                        <span
                          style={{
                            fontSize: 10,
                            padding: "2px 6px",
                            borderRadius: 4,
                            background: "#172033",
                            color: "#cbd5e1",
                            border: "1px solid #263244",
                          }}
                        >
                          {st.group || "Unclassified"}
                        </span>
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          textAlign: "right",
                          ...mono,
                        }}
                      >
                        {fmt(st.qty, st.qty % 1 !== 0 ? 4 : 0)}
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          textAlign: "right",
                          ...mono,
                          color: hasP ? "#f1f5f9" : "#ef4444",
                        }}
                      >
                        {hasP ? fmt(st.localPrice, isUS ? 2 : 0) : "—"}
                        <span
                          style={{
                            fontSize: 9,
                            color: "#475569",
                            marginLeft: 3,
                          }}
                        >
                          {m.cur}
                        </span>
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          textAlign: "right",
                          ...mono,
                          fontWeight: 600,
                          color: st.dayChg != null ? (st.dayChg >= 0 ? "#4ade80" : "#f87171") : "#475569",
                        }}
                      >
                        {st.dayChg != null ? (st.dayChg >= 0 ? "+" : "") + fmt(st.dayChg * 100, 2) + "%" : "—"}
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          textAlign: "right",
                          ...mono,
                          fontWeight: 600,
                        }}
                      >
                        {st.valUSD != null ? fmtUSD(st.valUSD) : "—"}
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          textAlign: "right",
                          ...mono,
                          color: "#94a3b8",
                        }}
                      >
                        {st.costUSD != null ? fmtUSD(st.costUSD) : "—"}
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          textAlign: "right",
                          ...mono,
                          color:
                            st.gl != null
                              ? st.gl >= 0
                                ? "#4ade80"
                                : "#f87171"
                              : "#475569",
                        }}
                      >
                        {st.gl != null
                          ? (st.gl >= 0 ? "+" : "") + fmtUSD(st.gl)
                          : "—"}
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          textAlign: "right",
                          ...mono,
                          fontWeight: 600,
                          color:
                            st.glPct != null
                              ? st.glPct >= 0
                                ? "#4ade80"
                                : "#f87171"
                              : "#475569",
                        }}
                      >
                        {st.glPct != null ? fmtPct(st.glPct) : "—"}
                      </td>
                      <td
                        style={{
                          padding: "7px 10px",
                          textAlign: "right",
                          ...mono,
                          color: "#94a3b8",
                        }}
                      >
                        {pT != null ? fmt(pT * 100, 1) + "%" : "—"}
                      </td>
                      {indicatorsLoaded && (
                        <td
                          style={{
                            padding: "7px 10px",
                            textAlign: "right",
                            ...mono,
                            color:
                              st.vsMA25 != null
                                ? st.vsMA25 >= 0
                                  ? "#4ade80"
                                  : "#f87171"
                                : "#475569",
                          }}
                        >
                          {st.vsMA25 != null
                            ? (st.vsMA25 >= 0 ? "▲ +" : "▼ ") +
                              fmt(st.vsMA25 * 100, 1) +
                              "%"
                            : "—"}
                        </td>
                      )}
                      <td style={{ padding: "7px 10px", textAlign: "right" }}>
                        <span
                          style={{
                            fontSize: 10,
                            padding: "2px 6px",
                            borderRadius: 4,
                            background: "#1e293b",
                            color: "#94a3b8",
                          }}
                        >
                          {st.broker}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Watchlist View ── */}
      {activeView === "watchlist" && (
        <div
          style={{
            background: "#111827",
            borderRadius: 14,
            border: "1px solid #1e293b",
            overflow: "hidden",
            marginBottom: 20,
          }}
        >
          <div
            style={{
              padding: "14px 24px",
              borderBottom: "1px solid #1e293b",
              display: "flex",
              alignItems: "center",
              gap: 12,
            }}
          >
            <h2
              style={{
                fontSize: 15,
                fontWeight: 700,
                color: "#f1f5f9",
                margin: 0,
              }}
            >
              Watchlist
            </h2>
            <span style={{ fontSize: 12, color: "#64748b" }}>
              {book !== "all"
                ? t("{n} 檔（{book} · {side}） · 依進場判斷排序", { n: watchlistSorted.length, book: t(BOOK_META[book].label), side: book === "long" ? t("左側：趁拉回分批承接") : t("右側：等訊號確認再進") })
                : t("{n} 檔 · 依進場判斷排序", { n: watchlistSorted.length })}
            </span>
            <button
              onClick={() => setShowWatchDetail(!showWatchDetail)}
              style={{
                marginLeft: "auto", padding: "5px 12px", borderRadius: 6,
                border: "1px solid #334155", background: showWatchDetail ? "#1e293b" : "transparent",
                color: "#94a3b8", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "inherit",
              }}
            >
              {showWatchDetail ? t("▾ 收起技術明細") : t("▸ 展開技術明細")}
            </button>
          </div>
          {/* ── 新增到觀察名單 ── */}
          <div
            style={{
              padding: "10px 24px",
              borderBottom: "1px solid #1e293b",
              display: "flex",
              gap: 8,
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            {(() => {
              const box = {
                padding: "6px 10px", borderRadius: 6, border: "1px solid #334155",
                background: "#0f172a", color: "#e2e8f0", fontSize: 12, fontFamily: "inherit",
              };
              return (
                <>
                  <input
                    value={wlCode}
                    onChange={(e) => setWlCode(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addWatch()}
                    placeholder={t("代號：AAPL / 2330 / 6857 / 005930")}
                    style={{ ...box, width: 220, ...mono }}
                  />
                  <select value={wlMarket} onChange={(e) => setWlMarket(e.target.value)} style={box}>
                    <option value="US">{t("🇺🇸 美股")}</option>
                    <option value="TW">{t("🇹🇼 台股")}</option>
                    <option value="JPN">{t("🇯🇵 日股")}</option>
                    <option value="KOR">{t("🇰🇷 韓股")}</option>
                  </select>
                  <input
                    value={wlGroup}
                    onChange={(e) => setWlGroup(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addWatch()}
                    placeholder={t("族群 (可留空)")}
                    list="watch-groups"
                    style={{ ...box, width: 150 }}
                  />
                  <select value={wlTrade} onChange={(e) => setWlTrade(e.target.value)} style={box} title={t("長線用左側判斷 (趁拉回承接)；短線用右側判斷 (等訊號確認)")}>
                    <option value="swing">{t("⚡ 短線 · 右側")}</option>
                    <option value="long">{t("🐢 長線 · 左側")}</option>
                  </select>
                  <datalist id="watch-groups">
                    {watchGroups.map((g) => <option key={g} value={g} />)}
                  </datalist>
                  <button
                    onClick={addWatch}
                    disabled={wlBusy || !wlCode.trim()}
                    style={{
                      ...box, border: "none", background: wlBusy || !wlCode.trim() ? "#1e293b" : "#3b82f6",
                      color: "#fff", fontWeight: 600, cursor: wlBusy ? "wait" : "pointer",
                    }}
                  >
                    {wlBusy ? t("查詢中…") : t("＋ 加入")}
                  </button>
                  {wlMsg && (
                    <span style={{ fontSize: 12, color: wlMsg.ok ? "#4ade80" : "#f87171" }}>
                      {wlMsg.ok ? "✓ " : "✗ "}{wlMsg.text}
                    </span>
                  )}
                </>
              );
            })()}
          </div>
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 12,
                minWidth: indicatorsLoaded ? (showWatchDetail ? 1900 : 1100) : 700,
              }}
            >
              <thead>
                <tr
                  style={{
                    color: "#64748b",
                    fontSize: 10,
                    textTransform: "uppercase",
                    letterSpacing: 0.8,
                  }}
                >
                  {[
                    "Ticker",
                    "Name",
                    tk("族群"),
                    "Price",
                    "Day Change",
                    ...(indicatorsLoaded
                      ? [tk("進場判斷"), tk("防守 / 風險"), tk("目標 / 空間"), tk("距52週高"),
                         ...(showWatchDetail
                           ? [tk("MA 排列"), tk("階段 (30週)"), tk("MACD(週)"), tk("復甦分數"), tk("布林 (超買/賣)"), "MA5 / 20 / 60", tk("乖離率 (MA25)"), tk("超額 1月"), tk("超額 3月"), "YTD"]
                           : [])]
                      : []),
                    "Notes",
                    "",
                  ].map((h, i) => (
                    <th
                      key={h}
                      style={{
                        padding: "8px 14px",
                        textAlign:
                          i < 2 || h === "Notes" || h === "進場判斷" || h === "MA 排列" || h === "族群" || h === "階段 (30週)" || h === "MACD(週)" || h === "復甦分數" || h === "布林 (超買/賣)"
                            ? "left"
                            : "right",
                        fontWeight: 600,
                      }}
                    >
                      {t(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {watchlistSorted.map((s, i) => {
                  const p = s.localPrice;
                  const cur = currencies[s.ticker];
                  const dayChg = s.dayChg;
                  const ma25 = s.ma25;
                  const vsMA25 = s.vsMA25;
                  const ytdReturn = s.ytdReturn;
                  const sm = s.maSignal ? MA_SIGNAL_META[s.maSignal] : null;
                  const maDigits = cur === "JPY" || cur === "KRW" || cur === "TWD" ? 0 : 2;
                  const isUSD = !cur || cur === "USD";
                  const priceLabel = isUSD
                    ? p != null ? fmtUSD(p) : "—"
                    : p != null ? fmt(p, maDigits) + " " + cur : "—";
                  return (
                    <tr
                      key={s.ticker}
                      style={{
                        borderTop: "1px solid #1e293b",
                        background: i % 2 ? "#0d111d" : "transparent",
                      }}
                    >
                      <td
                        style={{
                          padding: "10px 14px",
                          fontWeight: 700,
                          ...mono,
                          color: "#f59e0b",
                          fontSize: 13,
                        }}
                      >
                        {s.ticker}
                        {watchTradeToggle(s)}
                      </td>
                      <td style={{ padding: "10px 14px", color: "#cbd5e1" }}>
                        {s.name}
                      </td>
                      <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                        {s.group ? (
                          <span
                            onClick={() => editWatch(s, "group")}
                            title={t("點一下修改族群")}
                            style={{
                              cursor: "pointer",
                              padding: "2px 8px",
                              borderRadius: 6,
                              background: "#1e293b",
                              border: "1px solid #334155",
                              color: "#cbd5e1",
                              fontSize: 11,
                              fontWeight: 600,
                            }}
                          >
                            {s.group}
                          </span>
                        ) : (
                          <span onClick={() => editWatch(s, "group")} title={t("點一下設定族群")} style={{ color: "#475569", cursor: "pointer" }}>—</span>
                        )}
                      </td>
                      <td
                        style={{
                          padding: "10px 14px",
                          textAlign: "right",
                          ...mono,
                          fontWeight: 600,
                          color: p != null ? "#f1f5f9" : "#ef4444",
                          fontSize: 13,
                        }}
                      >
                        {priceLabel}
                      </td>
                      <td
                        style={{
                          padding: "10px 14px",
                          textAlign: "right",
                          ...mono,
                          fontWeight: 600,
                          color:
                            dayChg != null
                              ? dayChg >= 0
                                ? "#4ade80"
                                : "#f87171"
                              : "#475569",
                        }}
                      >
                        {dayChg != null
                          ? (dayChg >= 0 ? "+" : "") +
                            fmt(dayChg * 100, 2) +
                            "%"
                          : "—"}
                      </td>
                      {indicatorsLoaded && (
                        <>
                          {/* 進場判斷 — server entryVerdict 收斂週線階段 / 結構 / 斜率買訊 */}
                          <td style={{ padding: "10px 14px", minWidth: 200, maxWidth: 260 }}>
                            {s.entry ? (() => {
                              const es = ENTRY_STYLE[s.entry.key] || ENTRY_STYLE.WATCH;
                              return (
                                <>
                                  <span
                                    title={s.entry.reason}
                                    style={{
                                      display: "inline-block", padding: "3px 8px", borderRadius: 6,
                                      background: es.bg, border: "1px solid " + es.border, color: es.color,
                                      fontSize: 11, fontWeight: 700, whiteSpace: "nowrap",
                                    }}
                                  >
                                    {s.entry.icon} {t(s.entry.label)}
                                  </span>
                                  <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 4, lineHeight: 1.4 }}>
                                    {s.entry.reason}
                                  </div>
                                </>
                              );
                            })() : <span style={{ color: "#475569" }}>—</span>}
                          </td>
                          {/* 停損參考 = 最近波段低點；風險 = 現價到停損的距離 */}
                          <td style={{ padding: "10px 14px", textAlign: "right", ...mono, whiteSpace: "nowrap" }}>
                            {s.entry?.stop != null ? (
                              <>
                                <div style={{ color: "#cbd5e1" }}>{fmt(s.entry.stop, maDigits)}</div>
                                <div
                                  style={{ fontSize: 11, fontWeight: 600, color: s.entry.riskPct > WIDE_STOP ? "#f97316" : "#f87171" }}
                                  title={s.entry.riskPct > WIDE_STOP ? t("停損太遠 — 要進場的話部位得縮小") : s.trade === "long" ? t("跌破週線平台下緣 = 底部失敗") : t("跌到最近波段低點的距離")}
                                >
                                  −{fmt(s.entry.riskPct * 100, 1)}%{s.entry.riskPct > WIDE_STOP ? " ⚠" : ""}
                                </div>
                              </>
                            ) : <span style={{ color: "#475569" }}>—</span>}
                          </td>
                          {/* 壓力 = 最近波段高點；空間 = 漲到那裡還有多少 */}
                          <td style={{ padding: "10px 14px", textAlign: "right", ...mono, whiteSpace: "nowrap" }}>
                            {s.entry?.target != null ? (
                              <>
                                <div style={{ color: "#cbd5e1" }} title={s.trade === "long" ? t("回到近 52 週高點") : t("最近波段高點 (上方壓力)")}>{fmt(s.entry.target, maDigits)}</div>
                                <div style={{ fontSize: 11, fontWeight: 600, color: "#4ade80" }}>
                                  +{fmt(s.entry.upsidePct * 100, 1)}%
                                  {s.entry.riskPct > 0 && (
                                    <span style={{ color: "#64748b", fontWeight: 500 }} title={t("風報比 = 空間 ÷ 風險")}>
                                      {" "}· {fmt(s.entry.upsidePct / s.entry.riskPct, 1)}R
                                    </span>
                                  )}
                                </div>
                              </>
                            ) : s.entry ? (
                              <span style={{ fontSize: 11, color: "#4ade80" }} title={t("現價已在最近波段高點之上")}>{t("新高區")}</span>
                            ) : <span style={{ color: "#475569" }}>—</span>}
                          </td>
                          {/* 距近 52 週高點 */}
                          <td style={{ padding: "10px 14px", textAlign: "right", ...mono, fontWeight: 600, color: "#94a3b8" }}>
                            {s.entry?.drawdown != null
                              ? s.entry.drawdown < 0.005 ? <span style={{ color: "#4ade80" }}>{t("新高")}</span> : "−" + fmt(s.entry.drawdown * 100, 1) + "%"
                              : "—"}
                          </td>
                          {showWatchDetail && (<>
                          {/* MA 排列 (trend arrangement) */}
                          <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                            {sm ? (
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 5,
                                  padding: "3px 8px",
                                  borderRadius: 6,
                                  background: sm.bg,
                                  border: "1px solid " + sm.border,
                                  color: sm.color,
                                  fontSize: 11,
                                  fontWeight: 600,
                                }}
                                title={t(sm.desc)}
                              >
                                {sm.icon} {t(sm.label)}
                              </span>
                            ) : (
                              <span style={{ color: "#475569" }}>—</span>
                            )}
                          </td>
                          {/* 階段 (30週 Weinstein) */}
                          <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                            <WeinsteinBadge w={s.weinstein} />
                          </td>
                          {/* MACD (週線動能) */}
                          <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                            <MacdBadge w={s.weinstein} />
                          </td>
                          {/* 復甦分數 (Recovery Score) */}
                          <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                            <RecoveryBadge w={s.weinstein} />
                          </td>
                          {/* 布林通道 (超買/超賣) */}
                          <td style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                            <BollingerBadge bb={s.bollinger} maSignal={s.maSignal} structure={getStructStatus(s.structure)} volStatus={s.volStatus} />
                          </td>
                          {/* MA5 / MA20 / MA60 values */}
                          <td
                            style={{
                              padding: "10px 14px",
                              textAlign: "right",
                              ...mono,
                              fontSize: 11,
                              color: "#94a3b8",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {s.ma5 != null && s.ma20 != null ? (
                              <>
                                {fmt(s.ma5, maDigits)}
                                <span style={{ color: "#475569" }}> · </span>
                                {fmt(s.ma20, maDigits)}
                                {s.ma60 != null && (
                                  <>
                                    <span style={{ color: "#475569" }}> · </span>
                                    {fmt(s.ma60, maDigits)}
                                  </>
                                )}
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                          {/* 乖離率 (MA25) */}
                          <td
                            style={{
                              padding: "10px 14px",
                              textAlign: "right",
                              ...mono,
                              fontWeight: 600,
                              color:
                                vsMA25 != null
                                  ? vsMA25 >= 0
                                    ? "#4ade80"
                                    : "#f87171"
                                  : "#475569",
                            }}
                          >
                            {vsMA25 != null
                              ? (vsMA25 >= 0 ? "▲ +" : "▼ ") +
                                fmt(vsMA25 * 100, 1) +
                                "%"
                              : "—"}
                          </td>
                          {/* 超額報酬 (贏大盤幾 %) — 1月 (20d) 與 3月 (60d) */}
                          {[s.ex20d, s.ex60d].map((ex, k) => (
                            <td
                              key={k}
                              style={{
                                padding: "10px 14px",
                                textAlign: "right",
                                ...mono,
                                fontWeight: 700,
                                color:
                                  ex != null
                                    ? ex >= 0
                                      ? "#4ade80"
                                      : "#f87171"
                                    : "#475569",
                              }}
                            >
                              {ex != null
                                ? (ex >= 0 ? "+" : "") + fmt(ex * 100, 1) + "%"
                                : "—"}
                            </td>
                          ))}
                          {/* YTD */}
                          <td
                            style={{
                              padding: "10px 14px",
                              textAlign: "right",
                              ...mono,
                              fontWeight: 600,
                              color:
                                ytdReturn != null
                                  ? ytdReturn >= 0
                                    ? "#4ade80"
                                    : "#f87171"
                                  : "#475569",
                            }}
                          >
                            {ytdReturn != null ? fmtPct(ytdReturn) : "—"}
                          </td>
                          </>)}
                        </>
                      )}
                      <td
                        style={{
                          padding: "10px 14px",
                          color: "#64748b",
                          fontSize: 11,
                          fontStyle: "italic",
                          cursor: "pointer",
                          minWidth: 80,
                        }}
                        onClick={() => editWatch(s, "notes")}
                        title={t("點一下修改備註")}
                      >
                        {s.notes || <span style={{ color: "#334155" }}>{t("＋備註")}</span>}
                      </td>
                      <td style={{ padding: "10px 10px", textAlign: "center" }}>
                        <button
                          onClick={() => removeWatch(s)}
                          title={t("移出觀察名單")}
                          style={{
                            background: "transparent", border: "1px solid #334155", borderRadius: 4,
                            color: "#64748b", cursor: "pointer", fontSize: 11, padding: "1px 6px",
                          }}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!indicatorsLoaded && (
            <div
              style={{
                padding: "10px 14px",
                fontSize: 11,
                color: "#475569",
                borderTop: "1px solid #1e293b",
              }}
            >
              {t("Click \"📊 Load MA25\" above to see MA 排列 (trend), MA5/20/60, 乖離率, 超額報酬 (1月/3月), and YTD.")}
            </div>
          )}
        </div>
      )}

      {/* ── RS Rank View ── */}
      {activeView === "rs" && (
        <div style={{ background: "#111827", borderRadius: 14, border: "1px solid #1e293b", overflow: "hidden", marginBottom: 20 }}>
          <div style={{ padding: "14px 24px", borderBottom: "1px solid #1e293b" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: hasBench ? 8 : 0 }}>
              <h2 style={{ fontSize: 15, fontWeight: 700, color: "#f1f5f9", margin: 0 }}>💪 Relative Strength Ranking</h2>
              <span style={{ fontSize: 12, color: "#64748b" }}>
                {!indicatorsLoaded ? "Load MA25 to compute RS scores"
                  : hasBench ? t("超額報酬排名 (vs 各市場指數) · 20d 35% + 60d 35% + 120d 20% + YTD 10%")
                  : t("載入中…")}
              </span>
            </div>
            {hasBench && (
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                {Object.entries(META).map(([market, m]) => {
                  const b = benchmarkHistory[market];
                  return b ? (
                    <span key={market} style={{ fontSize: 11, color: "#475569" }}>
                      <span style={{ marginRight: 4 }}>{m.flag}</span>
                      <span style={{ color: "#64748b" }}>{m.benchmarkName}:</span>
                      {" "}
                      <span style={{ ...mono, color: "#94a3b8" }}>
                        20d {b.ret20d != null ? (b.ret20d >= 0 ? "+" : "") + fmt(b.ret20d * 100, 1) + "%" : "—"}
                        {" · "}
                        60d {b.ret60d != null ? (b.ret60d >= 0 ? "+" : "") + fmt(b.ret60d * 100, 1) + "%" : "—"}
                        {" · "}
                        YTD {b.ytdReturn != null ? (b.ytdReturn >= 0 ? "+" : "") + fmt(b.ytdReturn * 100, 1) + "%" : "—"}
                      </span>
                    </span>
                  ) : null;
                })}
              </div>
            )}
          </div>
          {!indicatorsLoaded ? (
            <div style={{ padding: 32, textAlign: "center", color: "#475569", fontSize: 13 }}>
              {t("請先點擊上方「📊 Load MA25」按鈕載入均線資料")}
            </div>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, minWidth: 860 }}>
                <thead>
                  <tr style={{ color: "#64748b", fontSize: 10, textTransform: "uppercase", letterSpacing: 0.8 }}>
                    {["Rank", "Grade", "Market", "Ticker", "Name", "RS Score", tk("超額 20d"), tk("超額 60d"), tk("超額 120d"), tk("超額 YTD")].map((h, i) => (
                      <th key={h} style={{ padding: "8px 12px", textAlign: i < 5 ? "left" : "right", fontWeight: 600 }}>{t(h)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...allHoldingsWithRS]
                    .filter(s => s.rsScore != null)
                    .sort((a, b) => b.rsScore - a.rsScore)
                    .map((st, i) => {
                      const m = META[st.market];
                      const rs = st.rsScore;
                      const grade = rs >= 80 ? { icon: "🟢", label: "Strong",    color: "#4ade80" }
                                  : rs >= 60 ? { icon: "🟡", label: "Above avg", color: "#eab308" }
                                  : rs >= 40 ? { icon: "⚪", label: "Average",   color: "#94a3b8" }
                                  : rs >= 20 ? { icon: "🟠", label: "Below avg", color: "#f97316" }
                                  :            { icon: "🔴", label: "Weak",      color: "#ef4444" };
                      const exCell = (v) => (
                        <td style={{ padding: "8px 12px", textAlign: "right", ...mono, fontWeight: 600,
                          color: v != null ? (v >= 0 ? "#4ade80" : "#f87171") : "#475569" }}>
                          {v != null ? (v >= 0 ? "+" : "") + fmt(v * 100, 1) + "%" : "—"}
                        </td>
                      );
                      return (
                        <tr key={st.ticker + st.market} style={{ borderTop: "1px solid #1e293b", background: i % 2 ? "#0d111d" : "transparent" }}>
                          <td style={{ padding: "8px 12px", ...mono, color: "#475569", fontWeight: 700 }}>#{i + 1}</td>
                          <td style={{ padding: "8px 12px", whiteSpace: "nowrap" }}>
                            <span style={{ fontSize: 11, color: grade.color, fontWeight: 600 }}>{grade.icon} {grade.label}</span>
                          </td>
                          <td style={{ padding: "8px 12px" }}>
                            <span style={{ fontSize: 14, marginRight: 4 }}>{m.flag}</span>
                            <span style={{ fontSize: 10, color: m.color, fontWeight: 600 }}>{st.market}</span>
                          </td>
                          <td style={{ padding: "8px 12px", fontWeight: 700, ...mono, color: m.color }}>{st.ticker}</td>
                          <td style={{ padding: "8px 12px", color: "#cbd5e1", maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{st.name}</td>
                          <td style={{ padding: "8px 12px", textAlign: "right", ...mono, fontWeight: 700, fontSize: 14, color: grade.color }}>{fmt(rs, 1)}</td>
                          {exCell(st.ex20d)}
                          {exCell(st.ex60d)}
                          {exCell(st.ex120d)}
                          {exCell(st.exYTD)}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── MA Alert View ── */}
      {activeView === "maalert" && (
        <div style={{ marginBottom: 20 }}>
          {/* Legend */}
          <div
            style={{
              background: "#111827",
              borderRadius: 12,
              border: "1px solid #1e293b",
              padding: "14px 20px",
              marginBottom: 14,
            }}
          >
            <p style={{ fontSize: 12, fontWeight: 700, color: "#f1f5f9", marginBottom: 10 }}>
              {t("三均線轉空流程 — 訊號說明")}
            </p>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {["WEAKENING", "TURNING", "BEARISH", "BULLISH"].map((sig) => {
                const m = MA_SIGNAL_META[sig];
                return (
                  <div key={sig} style={{ fontSize: 11, color: "#94a3b8" }}>
                    <span style={{ marginRight: 4 }}>{m.icon}</span>
                    <strong style={{ color: m.color }}>{t(m.label)}</strong>
                    <span style={{ color: "#475569", marginLeft: 4 }}>— {t(m.desc)}</span>
                  </div>
                );
              })}
            </div>
            <p style={{ fontSize: 12, fontWeight: 700, color: "#f1f5f9", margin: "14px 0 10px" }}>
              {t("季線攻防 — 站回 / 站不回 判斷")}
            </p>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {[
                { icon: "🟢", color: "#4ade80", label: tk("站穩季線"), desc: tk("現價站上 MA60，趨勢健康") },
                { icon: "🔵", color: "#38bdf8", label: tk("剛站回"), desc: tk("近期曾跌破 MA60、現價剛站回 — 待確認能否守住") },
                { icon: "🟠", color: "#f97316", label: tk("季線攻防"), desc: tk("跌破 MA60 但乖離 ≤5% — 季線爭奪區") },
                { icon: "🔴", color: "#ef4444", label: tk("站不回 / 跌破待確認"), desc: tk("反彈被 MA60 壓回，或跌破 5–10% — 右側出場警訊") },
                { icon: "⚫", color: "#cbd5e1", label: tk("明顯轉弱"), desc: tk("低於 MA60 逾 10% — 結構轉弱，偏汰弱") },
              ].map((m) => (
                <div key={m.label} style={{ fontSize: 11, color: "#94a3b8" }}>
                  <span style={{ marginRight: 4 }}>{m.icon}</span>
                  <strong style={{ color: m.color }}>{t(m.label)}</strong>
                  <span style={{ color: "#475569", marginLeft: 4 }}>— {t(m.desc)}</span>
                </div>
              ))}
            </div>
            <p style={{ fontSize: 12, fontWeight: 700, color: "#f1f5f9", margin: "14px 0 10px" }}>
              {t("持有目的 — 同樣訊號，不同動作（在 portfolio.js 以 posType 設定）")}
            </p>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {[
                { icon: "🛡️", color: "#60a5fa", label: tk("Core 核心"), desc: tk("不可替代的長線複利資產 — 右側只決定加減碼，不決定清倉") },
                { icon: "🛰️", color: "#c084fc", label: tk("Satellite 衛星"), desc: tk("跟隨產業循環的趨勢部位 — 右側決定去留（汰弱留強）") },
                { icon: "⚡", color: "#fbbf24", label: tk("Trade 交易"), desc: tk("純題材 / 短線部位 — 右側嚴格停損，市場不炒就走") },
              ].map((m) => (
                <div key={m.label} style={{ fontSize: 11, color: "#94a3b8" }}>
                  <span style={{ marginRight: 4 }}>{m.icon}</span>
                  <strong style={{ color: m.color }}>{t(m.label)}</strong>
                  <span style={{ color: "#475569", marginLeft: 4 }}>— {t(m.desc)}</span>
                </div>
              ))}
            </div>
            <p style={{ fontSize: 12, fontWeight: 700, color: "#f1f5f9", margin: "14px 0 10px" }}>
              {t("量能 — 近5日均量 vs 近20日均量（量能不是賣訊，是「需要更多觀察」）")}
            </p>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              {[
                { icon: "⚠️", color: "#fbbf24", label: tk("價漲量縮"), desc: tk("近5日漲、量卻縮逾10% — 動能可能轉弱，提高警覺（不等於賣出）") },
                { icon: "🔴", color: "#f87171", label: tk("價跌放量"), desc: tk("下跌且放量逾15% — 殺盤賣壓出籠") },
                { icon: "🟢", color: "#4ade80", label: tk("價漲量增"), desc: tk("上漲且放量 — 健康的趨勢延續") },
                { icon: "🟡", color: "#eab308", label: tk("量縮"), desc: tk("近5日均量低於20日均量逾10%") },
                { icon: "🔵", color: "#38bdf8", label: tk("放量"), desc: tk("近5日均量高於20日均量逾15%") },
                { icon: "⚪", color: "#94a3b8", label: tk("量平"), desc: tk("量能與20日均量相當") },
              ].map((m) => (
                <div key={m.label} style={{ fontSize: 11, color: "#94a3b8" }}>
                  <span style={{ marginRight: 4 }}>{m.icon}</span>
                  <strong style={{ color: m.color }}>{t(m.label)}</strong>
                  <span style={{ color: "#475569", marginLeft: 4 }}>— {t(m.desc)}</span>
                </div>
              ))}
            </div>
          </div>

          {!indicatorsLoaded ? (
            <div
              style={{
                background: "#111827",
                borderRadius: 12,
                border: "1px solid #1e293b",
                padding: "32px",
                textAlign: "center",
                color: "#475569",
                fontSize: 13,
              }}
            >
              {t("請先點擊上方「📊 Load MA25」按鈕載入均線資料")}
            </div>
          ) : maAlertStocks.length === 0 ? (
            <div
              style={{
                background: "#052e16",
                borderRadius: 12,
                border: "1px solid #14532d",
                padding: "32px",
                textAlign: "center",
                color: "#4ade80",
                fontSize: 15,
                fontWeight: 600,
              }}
            >
              {t("🟢 所有持倉均為多頭排列或正常狀態，目前無警示")}
            </div>
          ) : (
            <>
              {/* Summary counts */}
              <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
                {["BEARISH", "TURNING", "WEAKENING", "BULLISH", "OK"].map((sig) => {
                  const count = allHoldings.filter((s) => s.maSignal === sig).length;
                  if (count === 0) return null;
                  const m = MA_SIGNAL_META[sig] || MA_SIGNAL_META.OK;
                  return (
                    <div
                      key={sig}
                      style={{
                        background: m.bg,
                        border: "1px solid " + m.border,
                        borderRadius: 8,
                        padding: "8px 16px",
                        fontSize: 12,
                      }}
                    >
                      <span style={{ marginRight: 4 }}>{m.icon}</span>
                      <strong style={{ color: m.color }}>{t(m.label)}</strong>
                      <span
                        style={{
                          ...mono,
                          fontSize: 16,
                          fontWeight: 700,
                          color: m.color,
                          marginLeft: 8,
                        }}
                      >
                        {count}
                      </span>
                      <span style={{ color: "#64748b", marginLeft: 2, fontSize: 11 }}>
                        {t("檔")}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Alert table */}
              <div
                style={{
                  background: "#111827",
                  borderRadius: 14,
                  border: "1px solid #1e293b",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    padding: "12px 20px",
                    borderBottom: "1px solid #1e293b",
                    fontSize: 13,
                    color: "#f87171",
                    fontWeight: 600,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                  }}
                >
                  <span>{t("需要注意的持倉 ({n} 檔) — 按危險程度排序", { n: maAlertStocks.length })}</span>
                  <button
                    onClick={() => setShowMaDetail((v) => !v)}
                    style={{
                      padding: "4px 12px",
                      borderRadius: 6,
                      border: "1px solid #334155",
                      background: showMaDetail ? "#1e293b" : "transparent",
                      color: showMaDetail ? "#e2e8f0" : "#94a3b8",
                      fontFamily: "inherit",
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: "pointer",
                      whiteSpace: "nowrap",
                    }}
                    title={t("展開/收合 MA、乖離、結構、階段、MACD、量能等技術明細")}
                  >
                    {showMaDetail ? t("▾ 隱藏技術明細") : t("▸ 顯示技術明細")}
                  </button>
                </div>
                <div style={{ overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 12,
                      minWidth: showMaDetail ? 1300 : 640,
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          color: "#64748b",
                          fontSize: 10,
                          textTransform: "uppercase",
                          letterSpacing: 0.8,
                        }}
                      >
                        {[
                          tk("建議動作"),
                          ...(showMaDetail ? [tk("訊號")] : []),
                          tk("類型"), tk("市場"), tk("代號"), tk("名稱"), tk("現價"),
                          ...(showMaDetail ? ["MA5", "MA20", "MA60", tk("MA20方向"), tk("乖離(MA20)"), tk("乖離(MA60)"), tk("季線狀態"), tk("結構(HH/HL)"), tk("階段(30週)"), tk("MACD(週)"), tk("布林(超買/賣)"), tk("量能")] : []),
                          tk("加碼點"),
                        ].map(
                          (h) => (
                            <th
                              key={h}
                              style={{
                                padding: "8px 12px",
                                textAlign: ["建議動作", "訊號", "類型", "市場", "代號", "名稱", "結構(HH/HL)", "階段(30週)", "MACD(週)", "布林(超買/賣)", "加碼點"].includes(h) ? "left" : "right",
                                fontWeight: 600,
                              }}
                            >
                              {t(h)}
                            </th>
                          ),
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {[...maAlertStocks]
                        .sort((a, b) => computeVerdict(b).severity - computeVerdict(a).severity)
                        .map((st, i) => {
                          const m = META[st.market];
                          const sig = MA_SIGNAL_META[st.maSignal] || MA_SIGNAL_META.OK;
                          const isUS = st.market === "US";
                          const dp = isUS ? 2 : 0;
                          const ma20dir =
                            st.ma20 != null && st.ma20prev != null
                              ? st.ma20 < st.ma20prev
                                ? { label: t("▼ 下彎"), color: "#f87171" }
                                : st.ma20 <= st.ma20prev * 1.001
                                  ? { label: t("→ 走平"), color: "#f59e0b" }
                                  : { label: t("▲ 上升"), color: "#4ade80" }
                              : null;
                          const vsMA20 =
                            st.localPrice != null && st.ma20 != null
                              ? (st.localPrice - st.ma20) / st.ma20
                              : null;
                          const vsMA60 =
                            st.localPrice != null && st.ma60 != null
                              ? (st.localPrice - st.ma60) / st.ma60
                              : null;
                          const ma60Status = getMA60Status(st.localPrice, st.ma60, st.reclaim60);
                          const structStatus = getStructStatus(st.structure);
                          const pt = POS_TYPE_META[st.posType] || POS_TYPE_META.Satellite;
                          const addSignal = getAddSignal(structStatus, st.reclaim20, vsMA20, st.volStatus, st.maSignal, ma60Status?.label);
                          const bollingerStatus = getBollingerStatus(st.bollinger, st.maSignal, structStatus, st.volStatus);
                          const capsule = getDecisionVerdict({
                            posType: st.posType, maSignal: st.maSignal, ma60Status, vsMA60,
                            structKey: structStatus?.key, bollingerStatus, volStatus: st.volStatus,
                            macd: st.weinstein?.macd, addSignal,
                          });
                          return (
                            <tr
                              key={st.ticker + st.market}
                              style={{
                                borderTop: "1px solid #1e293b",
                                background: i % 2 ? "#0d111d" : "transparent",
                              }}
                            >
                              {/* 建議動作 — 結論膠囊（頭條，取代原本排最右的建議動作欄） */}
                              <td style={{ padding: "8px 12px" }}>
                                <span
                                  style={{
                                    display: "inline-flex",
                                    flexDirection: "column",
                                    gap: 2,
                                    lineHeight: 1.25,
                                    padding: "4px 10px",
                                    borderRadius: 7,
                                    background: capsule.bg,
                                    border: "1px solid " + capsule.border,
                                    minWidth: 132,
                                  }}
                                >
                                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
                                    <span style={{ color: capsule.color, fontSize: 12, fontWeight: 700 }}>
                                      {capsule.icon} {capsule.tierLabel}
                                    </span>
                                    {capsule.phase && (
                                      <span style={{
                                        fontSize: 9.5, fontWeight: 700, color: capsule.phaseColor,
                                        border: "1px solid " + capsule.phaseColor + "55", borderRadius: 4, padding: "0 4px",
                                      }}>
                                        {capsule.phaseIcon} {capsule.phase}
                                      </span>
                                    )}
                                  </span>
                                  <span style={{ color: "#cbd5e1", fontSize: 10.5, whiteSpace: "nowrap" }}>
                                    {capsule.actionText}
                                  </span>
                                  <span style={{ color: "#64748b", fontSize: 9.5, ...mono, whiteSpace: "nowrap" }}>
                                    {t("主因：{reason} · 急迫 {sev}", { reason: capsule.reason, sev: capsule.severity })}
                                  </span>
                                </span>
                              </td>
                              {showMaDetail && (
                              <td style={{ padding: "8px 12px" }}>
                                <span
                                  style={{
                                    display: "inline-block",
                                    padding: "2px 8px",
                                    borderRadius: 5,
                                    background: sig.bg,
                                    border: "1px solid " + sig.border,
                                    color: sig.color,
                                    fontSize: 11,
                                    fontWeight: 600,
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {sig.icon} {t(sig.label)}
                                </span>
                              </td>
                              )}
                              <td style={{ padding: "8px 12px" }}>
                                <span
                                  style={{
                                    display: "inline-block",
                                    padding: "2px 8px",
                                    borderRadius: 5,
                                    background: pt.bg,
                                    border: "1px solid " + pt.border,
                                    color: pt.color,
                                    fontSize: 11,
                                    fontWeight: 600,
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {pt.icon} {pt.label}
                                </span>
                              </td>
                              <td style={{ padding: "8px 12px" }}>
                                <span style={{ fontSize: 14, marginRight: 4 }}>{m.flag}</span>
                                <span style={{ fontSize: 10, color: m.color, fontWeight: 600 }}>
                                  {st.market}
                                </span>
                              </td>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  fontWeight: 700,
                                  ...mono,
                                  color: m.color,
                                }}
                              >
                                {st.ticker}
                              </td>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  color: "#cbd5e1",
                                  maxWidth: 150,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {st.name}
                              </td>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  textAlign: "right",
                                  ...mono,
                                  fontWeight: 600,
                                  color: "#f1f5f9",
                                }}
                              >
                                {st.localPrice != null ? fmt(st.localPrice, dp) : "—"}
                              </td>
                              {showMaDetail && (
                              <>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  textAlign: "right",
                                  ...mono,
                                  color:
                                    st.ma5 != null && st.ma20 != null
                                      ? st.ma5 < st.ma20
                                        ? "#f87171"
                                        : "#4ade80"
                                      : "#475569",
                                }}
                              >
                                {st.ma5 != null ? fmt(st.ma5, dp) : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  textAlign: "right",
                                  ...mono,
                                  color: "#94a3b8",
                                }}
                              >
                                {st.ma20 != null ? fmt(st.ma20, dp) : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  textAlign: "right",
                                  ...mono,
                                  color:
                                    st.ma60 != null && st.ma20 != null
                                      ? st.ma20 < st.ma60
                                        ? "#f87171"
                                        : "#64748b"
                                      : "#475569",
                                }}
                              >
                                {st.ma60 != null ? fmt(st.ma60, dp) : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  textAlign: "right",
                                  ...mono,
                                  fontWeight: 600,
                                  color: ma20dir?.color ?? "#475569",
                                }}
                              >
                                {ma20dir?.label ?? "—"}
                              </td>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  textAlign: "right",
                                  ...mono,
                                  color:
                                    vsMA20 != null
                                      ? vsMA20 >= 0
                                        ? "#4ade80"
                                        : "#f87171"
                                      : "#475569",
                                }}
                              >
                                {vsMA20 != null
                                  ? (vsMA20 >= 0 ? "▲ +" : "▼ ") + fmt(vsMA20 * 100, 1) + "%"
                                  : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "8px 12px",
                                  textAlign: "right",
                                  ...mono,
                                  color:
                                    vsMA60 != null
                                      ? vsMA60 >= 0
                                        ? "#4ade80"
                                        : "#f87171"
                                      : "#475569",
                                }}
                              >
                                {vsMA60 != null
                                  ? (vsMA60 >= 0 ? "▲ +" : "▼ ") + fmt(vsMA60 * 100, 1) + "%"
                                  : "—"}
                              </td>
                              <td style={{ padding: "8px 12px", textAlign: "right" }}>
                                {ma60Status ? (
                                  <span
                                    style={{
                                      display: "inline-block",
                                      padding: "2px 8px",
                                      borderRadius: 5,
                                      background: ma60Status.bg,
                                      border: "1px solid " + ma60Status.border,
                                      color: ma60Status.color,
                                      fontSize: 11,
                                      fontWeight: 600,
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {ma60Status.icon} {t(ma60Status.label)}
                                  </span>
                                ) : (
                                  <span style={{ color: "#475569" }}>—</span>
                                )}
                              </td>
                              <td style={{ padding: "8px 12px", textAlign: "left" }}>
                                {structStatus ? (
                                  <span
                                    title={
                                      structStatus.desc +
                                      (st.structure?.lastSwingHigh != null
                                        ? "\n" + t("近波段高點 {v}", { v: fmt(st.structure.lastSwingHigh, dp) }) +
                                          (st.structure.prevSwingHigh != null ? t("（前高 {v}）", { v: fmt(st.structure.prevSwingHigh, dp) }) : "")
                                        : "") +
                                      (st.structure?.lastSwingLow != null
                                        ? "\n" + t("近波段低點 {v}", { v: fmt(st.structure.lastSwingLow, dp) }) +
                                          (st.structure.prevSwingLow != null ? t("（前低 {v}）", { v: fmt(st.structure.prevSwingLow, dp) }) : "")
                                        : "")
                                    }
                                    style={{
                                      display: "inline-block",
                                      padding: "2px 8px",
                                      borderRadius: 5,
                                      background: structStatus.bg,
                                      border: "1px solid " + structStatus.border,
                                      color: structStatus.color,
                                      fontSize: 11,
                                      fontWeight: 600,
                                      whiteSpace: "nowrap",
                                      cursor: "help",
                                    }}
                                  >
                                    {structStatus.icon} {structStatus.label}
                                  </span>
                                ) : (
                                  <span style={{ color: "#475569" }}>—</span>
                                )}
                              </td>
                              {/* 階段 (30週 Weinstein) */}
                              <td style={{ padding: "8px 12px", textAlign: "left", whiteSpace: "nowrap" }}>
                                <WeinsteinBadge w={st.weinstein} />
                              </td>
                              {/* MACD (週線動能) */}
                              <td style={{ padding: "8px 12px", textAlign: "left", whiteSpace: "nowrap" }}>
                                <MacdBadge w={st.weinstein} />
                              </td>
                              {/* 布林通道 (超買/超賣) */}
                              <td style={{ padding: "8px 12px", textAlign: "left", whiteSpace: "nowrap" }}>
                                <BollingerBadge bb={st.bollinger} maSignal={st.maSignal} structure={structStatus} volStatus={st.volStatus} />
                              </td>
                              <td style={{ padding: "8px 12px", textAlign: "right" }}>
                                {st.volStatus ? (
                                  <span
                                    title={t("近5日均量/近20日均量 = {v}%", { v: fmt(st.volStatus.ratio * 100, 0) })}
                                    style={{
                                      display: "inline-block",
                                      padding: "2px 8px",
                                      borderRadius: 5,
                                      background: st.volStatus.bg,
                                      border: "1px solid " + st.volStatus.border,
                                      color: st.volStatus.color,
                                      fontSize: 11,
                                      fontWeight: 600,
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {st.volStatus.icon} {t(st.volStatus.label)}
                                  </span>
                                ) : (
                                  <span style={{ color: "#475569" }}>—</span>
                                )}
                              </td>
                              </>
                              )}
                              <td style={{ padding: "8px 12px", textAlign: "left" }}>
                                {addSignal ? (
                                  <span
                                    title={addSignal.desc}
                                    style={{
                                      color: addSignal.color,
                                      fontSize: 11,
                                      fontWeight: 700,
                                      whiteSpace: "nowrap",
                                      cursor: "help",
                                    }}
                                  >
                                    {addSignal.icon} {addSignal.label}
                                  </span>
                                ) : (
                                  <span style={{ color: "#475569" }}>—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Bullish stocks table */}
              {(() => {
                const bullishStocks = allHoldings.filter((s) => s.maSignal === "BULLISH");
                if (bullishStocks.length === 0) return null;
                const sig = MA_SIGNAL_META.BULLISH;
                return (
                  <div
                    style={{
                      background: "#111827",
                      borderRadius: 14,
                      border: "1px solid #14532d",
                      overflow: "hidden",
                      marginTop: 14,
                    }}
                  >
                    <div
                      style={{
                        padding: "12px 20px",
                        borderBottom: "1px solid #14532d",
                        fontSize: 13,
                        color: "#4ade80",
                        fontWeight: 600,
                      }}
                    >
                      {t("🟢 多頭排列持倉 ({n} 檔) — MA5 > MA20 > MA60", { n: bullishStocks.length })}
                    </div>
                    <div style={{ overflowX: "auto" }}>
                      <table
                        style={{
                          width: "100%",
                          borderCollapse: "collapse",
                          fontSize: 12,
                          minWidth: 1240,
                        }}
                      >
                        <thead>
                          <tr
                            style={{
                              color: "#64748b",
                              fontSize: 10,
                              textTransform: "uppercase",
                              letterSpacing: 0.8,
                            }}
                          >
                            {[tk("類型"), tk("市場"), tk("代號"), tk("名稱"), tk("現價"), "MA5", "MA20", "MA60", tk("MA20方向"), tk("乖離(MA20)"), tk("乖離(MA60)"), tk("季線狀態"), tk("結構(HH/HL)"), tk("階段(30週)"), tk("MACD(週)"), tk("布林(超買/賣)"), tk("量能"), tk("加碼點"), tk("建議動作")].map(
                              (h) => (
                                <th
                                  key={h}
                                  style={{
                                    padding: "8px 12px",
                                    textAlign: ["類型", "市場", "代號", "名稱", "結構(HH/HL)", "階段(30週)", "MACD(週)", "布林(超買/賣)", "加碼點", "建議動作"].includes(h) ? "left" : "right",
                                    fontWeight: 600,
                                  }}
                                >
                                  {t(h)}
                                </th>
                              ),
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {bullishStocks.map((st, i) => {
                            const m = META[st.market];
                            const isUS = st.market === "US";
                            const dp = isUS ? 2 : 0;
                            const ma20dir =
                              st.ma20 != null && st.ma20prev != null
                                ? st.ma20 < st.ma20prev
                                  ? { label: t("▼ 下彎"), color: "#f87171" }
                                  : st.ma20 <= st.ma20prev * 1.001
                                    ? { label: t("→ 走平"), color: "#f59e0b" }
                                    : { label: t("▲ 上升"), color: "#4ade80" }
                                : null;
                            const vsMA20 =
                              st.localPrice != null && st.ma20 != null
                                ? (st.localPrice - st.ma20) / st.ma20
                                : null;
                            const vsMA60 =
                              st.localPrice != null && st.ma60 != null
                                ? (st.localPrice - st.ma60) / st.ma60
                                : null;
                            const ma60Status = getMA60Status(st.localPrice, st.ma60, st.reclaim60);
                            const structStatus = getStructStatus(st.structure);
                            const pt = POS_TYPE_META[st.posType] || POS_TYPE_META.Satellite;
                            const action = getRightSideAction(st.posType, st.maSignal, ma60Status?.label, structStatus?.key);
                            const addSignal = getAddSignal(structStatus, st.reclaim20, vsMA20, st.volStatus, st.maSignal, ma60Status?.label);
                            return (
                              <tr
                                key={st.ticker + st.market}
                                style={{
                                  borderTop: "1px solid #1e293b",
                                  background: i % 2 ? "#0d111d" : "transparent",
                                }}
                              >
                                <td style={{ padding: "8px 12px" }}>
                                  <span
                                    style={{
                                      display: "inline-block",
                                      padding: "2px 8px",
                                      borderRadius: 5,
                                      background: pt.bg,
                                      border: "1px solid " + pt.border,
                                      color: pt.color,
                                      fontSize: 11,
                                      fontWeight: 600,
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {pt.icon} {pt.label}
                                  </span>
                                </td>
                                <td style={{ padding: "8px 12px" }}>
                                  <span style={{ fontSize: 14, marginRight: 4 }}>{m.flag}</span>
                                  <span style={{ fontSize: 10, color: m.color, fontWeight: 600 }}>
                                    {st.market}
                                  </span>
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    fontWeight: 700,
                                    ...mono,
                                    color: m.color,
                                  }}
                                >
                                  {st.ticker}
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    color: "#cbd5e1",
                                    maxWidth: 150,
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  {st.name}
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    textAlign: "right",
                                    ...mono,
                                    fontWeight: 600,
                                    color: "#f1f5f9",
                                  }}
                                >
                                  {st.localPrice != null ? fmt(st.localPrice, dp) : "—"}
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    textAlign: "right",
                                    ...mono,
                                    color: "#4ade80",
                                  }}
                                >
                                  {st.ma5 != null ? fmt(st.ma5, dp) : "—"}
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    textAlign: "right",
                                    ...mono,
                                    color: "#94a3b8",
                                  }}
                                >
                                  {st.ma20 != null ? fmt(st.ma20, dp) : "—"}
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    textAlign: "right",
                                    ...mono,
                                    color: "#64748b",
                                  }}
                                >
                                  {st.ma60 != null ? fmt(st.ma60, dp) : "—"}
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    textAlign: "right",
                                    ...mono,
                                    fontWeight: 600,
                                    color: ma20dir?.color ?? "#475569",
                                  }}
                                >
                                  {ma20dir?.label ?? "—"}
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    textAlign: "right",
                                    ...mono,
                                    color: vsMA20 != null ? "#4ade80" : "#475569",
                                  }}
                                >
                                  {vsMA20 != null
                                    ? "▲ +" + fmt(vsMA20 * 100, 1) + "%"
                                    : "—"}
                                </td>
                                <td
                                  style={{
                                    padding: "8px 12px",
                                    textAlign: "right",
                                    ...mono,
                                    color:
                                      vsMA60 != null
                                        ? vsMA60 >= 0
                                          ? "#4ade80"
                                          : "#f87171"
                                        : "#475569",
                                  }}
                                >
                                  {vsMA60 != null
                                    ? (vsMA60 >= 0 ? "▲ +" : "▼ ") + fmt(vsMA60 * 100, 1) + "%"
                                    : "—"}
                                </td>
                                <td style={{ padding: "8px 12px", textAlign: "right" }}>
                                  {ma60Status ? (
                                    <span
                                      style={{
                                        display: "inline-block",
                                        padding: "2px 8px",
                                        borderRadius: 5,
                                        background: ma60Status.bg,
                                        border: "1px solid " + ma60Status.border,
                                        color: ma60Status.color,
                                        fontSize: 11,
                                        fontWeight: 600,
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {ma60Status.icon} {t(ma60Status.label)}
                                    </span>
                                  ) : (
                                    <span style={{ color: "#475569" }}>—</span>
                                  )}
                                </td>
                                <td style={{ padding: "8px 12px", textAlign: "left" }}>
                                  {structStatus ? (
                                    <span
                                      title={
                                        structStatus.desc +
                                        (st.structure?.lastSwingHigh != null
                                          ? "\n" + t("近波段高點 {v}", { v: fmt(st.structure.lastSwingHigh, dp) }) +
                                            (st.structure.prevSwingHigh != null ? t("（前高 {v}）", { v: fmt(st.structure.prevSwingHigh, dp) }) : "")
                                          : "") +
                                        (st.structure?.lastSwingLow != null
                                          ? "\n" + t("近波段低點 {v}", { v: fmt(st.structure.lastSwingLow, dp) }) +
                                            (st.structure.prevSwingLow != null ? t("（前低 {v}）", { v: fmt(st.structure.prevSwingLow, dp) }) : "")
                                          : "")
                                      }
                                      style={{
                                        display: "inline-block",
                                        padding: "2px 8px",
                                        borderRadius: 5,
                                        background: structStatus.bg,
                                        border: "1px solid " + structStatus.border,
                                        color: structStatus.color,
                                        fontSize: 11,
                                        fontWeight: 600,
                                        whiteSpace: "nowrap",
                                        cursor: "help",
                                      }}
                                    >
                                      {structStatus.icon} {structStatus.label}
                                    </span>
                                  ) : (
                                    <span style={{ color: "#475569" }}>—</span>
                                  )}
                                </td>
                                {/* 階段 (30週 Weinstein) */}
                                <td style={{ padding: "8px 12px", textAlign: "left", whiteSpace: "nowrap" }}>
                                  <WeinsteinBadge w={st.weinstein} />
                                </td>
                                {/* MACD (週線動能) */}
                                <td style={{ padding: "8px 12px", textAlign: "left", whiteSpace: "nowrap" }}>
                                  <MacdBadge w={st.weinstein} />
                                </td>
                                {/* 布林通道 (超買/超賣) */}
                                <td style={{ padding: "8px 12px", textAlign: "left", whiteSpace: "nowrap" }}>
                                  <BollingerBadge bb={st.bollinger} maSignal={st.maSignal} structure={structStatus} volStatus={st.volStatus} />
                                </td>
                                <td style={{ padding: "8px 12px", textAlign: "right" }}>
                                  {st.volStatus ? (
                                    <span
                                      title={t("近5日均量/近20日均量 = {v}%", { v: fmt(st.volStatus.ratio * 100, 0) })}
                                      style={{
                                        display: "inline-block",
                                        padding: "2px 8px",
                                        borderRadius: 5,
                                        background: st.volStatus.bg,
                                        border: "1px solid " + st.volStatus.border,
                                        color: st.volStatus.color,
                                        fontSize: 11,
                                        fontWeight: 600,
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {st.volStatus.icon} {t(st.volStatus.label)}
                                    </span>
                                  ) : (
                                    <span style={{ color: "#475569" }}>—</span>
                                  )}
                                </td>
                                <td style={{ padding: "8px 12px", textAlign: "left" }}>
                                  {addSignal ? (
                                    <span
                                      title={addSignal.desc}
                                      style={{
                                        color: addSignal.color,
                                        fontSize: 11,
                                        fontWeight: 700,
                                        whiteSpace: "nowrap",
                                        cursor: "help",
                                      }}
                                    >
                                      {addSignal.icon} {addSignal.label}
                                    </span>
                                  ) : (
                                    <span style={{ color: "#475569" }}>—</span>
                                  )}
                                </td>
                                <td style={{ padding: "8px 12px", textAlign: "left" }}>
                                  {action ? (
                                    <span
                                      style={{
                                        color: action.color,
                                        fontSize: 11,
                                        fontWeight: 600,
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {t(action.text)}
                                    </span>
                                  ) : (
                                    <span style={{ color: "#475569" }}>—</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </div>
      )}

      {/* ── By Market View ── */}
      {activeView === "market" &&
        ["US", "JPN", "TW", "KOR"].filter((m) => book === "all" || mkts[m].stocks.length > 0).map((market) => {
          const m = META[market],
            { stocks, tv, tc } = mkts[market];
          const mGL = tv - tc,
            mPct = tc > 0 ? mGL / tc : 0,
            alloc = gT > 0 ? tv / gT : 0;
          const open = expanded === market;
          const bench = benchmarks[market];
          const { mYTD } = mkts[market];
          // real (money-weighted, incl. dividends) YTD for this market
          const mktReal =
            book === "all" && ytdReal && ytdReal.by_market ? ytdReal.by_market[market] : null;
          return (
            <div
              key={market}
              style={{
                background: "#111827",
                borderRadius: 14,
                marginBottom: 14,
                border: "1px solid " + (open ? m.color + "55" : "#1e293b"),
                overflow: "hidden",
              }}
            >
              <div
                onClick={() => setExpanded(open ? null : market)}
                style={{
                  padding: "14px 24px",
                  cursor: "pointer",
                  userSelect: "none",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  background: "linear-gradient(135deg," + m.bg + ",#111827)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <span style={{ fontSize: 22 }}>{m.flag}</span>
                  <span
                    style={{
                      fontSize: 15,
                      fontWeight: 700,
                      color: "#f1f5f9",
                    }}
                  >
                    {m.label}
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 400,
                        color: "#64748b",
                        marginLeft: 8,
                      }}
                    >
                      {stocks.length} positions
                    </span>
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
                  <div style={{ textAlign: "right" }}>
                    <p style={{ fontSize: 10, color: "#64748b", margin: 0 }}>
                      VALUE
                    </p>
                    <p
                      style={{
                        fontSize: 16,
                        fontWeight: 700,
                        margin: 0,
                        ...mono,
                        color: "#f1f5f9",
                      }}
                    >
                      {tv > 0 ? fmtUSD(tv) : "—"}
                    </p>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <p style={{ fontSize: 10, color: "#64748b", margin: 0 }}>
                      TOTAL RETURN
                    </p>
                    <p
                      style={{
                        fontSize: 14,
                        fontWeight: 600,
                        margin: 0,
                        ...mono,
                        color:
                          tv > 0
                            ? mGL >= 0
                              ? "#4ade80"
                              : "#f87171"
                            : "#64748b",
                      }}
                    >
                      {tv > 0 ? fmtPct(mPct) : "—"}
                    </p>
                  </div>
                  {(bench || (mktReal && mktReal.ytd_return != null)) && (
                    <div
                      style={{
                        textAlign: "right",
                        borderLeft: "1px solid #1e293b",
                        paddingLeft: 20,
                      }}
                    >
                      <p
                        style={{
                          fontSize: 10,
                          color: "#64748b",
                          margin: 0,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {t("投入報酬 vs 大盤")}{market === "US" && ytdReal?.coverage?.excluded_brokers?.includes("Charles Schwab") ? " (IB only)" : ""}
                      </p>
                      {mktReal && mktReal.capital_return != null && (
                        <p
                          style={{
                            fontSize: 14,
                            fontWeight: 700,
                            margin: 0,
                            ...mono,
                            color: mktReal.capital_return >= 0 ? "#4ade80" : "#f87171",
                          }}
                        >
                          {t("持倉 {v}", { v: fmtPct(mktReal.capital_return) })}
                        </p>
                      )}
                      {bench && (() => {
                        const bh = benchmarkHistory[market];
                        const sig = bh ? getMASignal(bh.currentPrice, bh.ma5, bh.ma20, bh.ma60, bh.ma20prev) : null;
                        const sm = sig ? MA_SIGNAL_META[sig] : null;
                        return (
                          <p style={{ fontSize: 11, margin: 0, color: "#64748b", whiteSpace: "nowrap" }}>
                            {bench.name}:{" "}
                            <span style={{ ...mono, color: bench.ytdReturn >= 0 ? "#4ade80" : "#f87171" }}>
                              {fmtPct(bench.ytdReturn)}
                            </span>
                            {sm && (
                              <span style={{ marginLeft: 6, fontWeight: 700, color: sm.color }}>
                                {sm.icon} {t(sm.label)}
                              </span>
                            )}
                          </p>
                        );
                      })()}
                    </div>
                  )}
                  <div style={{ textAlign: "right" }}>
                    <p style={{ fontSize: 10, color: "#64748b", margin: 0 }}>
                      ALLOC
                    </p>
                    <p
                      style={{
                        fontSize: 14,
                        fontWeight: 600,
                        margin: 0,
                        ...mono,
                        color: m.color,
                      }}
                    >
                      {gT > 0 ? fmt(alloc * 100, 1) + "%" : "—"}
                    </p>
                  </div>
                  <span
                    style={{
                      fontSize: 16,
                      color: "#475569",
                      transform: open ? "rotate(180deg)" : "rotate(0)",
                      transition: "transform 0.25s",
                    }}
                  >
                    ▾
                  </span>
                </div>
              </div>

              {open && (
                <div style={{ overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 12,
                      minWidth: indicatorsLoaded ? 1200 : 1040,
                    }}
                  >
                    <thead>
                      <tr
                        style={{
                          color: "#64748b",
                          fontSize: 10,
                          textTransform: "uppercase",
                          letterSpacing: 0.8,
                        }}
                      >
                        {[
                          "Ticker",
                          "Name",
                          "Group",
                          "Qty",
                          "Price (" + m.cur + ")",
                          "Day %",
                          "Value (USD)",
                          "Cost (USD)",
                          "G/L (USD)",
                          "Return",
                          "% Mkt",
                          "% Total",
                          ...(indicatorsLoaded
                            ? ["MA25 (" + m.cur + ")", tk("乖離率 (MA25)")]
                            : []),
                          "Acct",
                        ].map((h, i) => (
                          <th
                            key={h}
                            style={{
                              padding: "8px 10px",
                              textAlign:
                                i < 3 || h === "Acct" ? "left" : "right",
                              fontWeight: 600,
                            }}
                          >
                            {t(h)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {stocks
                        .sort((a, b) => (b.valUSD || 0) - (a.valUSD || 0))
                        .map((st, i) => {
                          const pM =
                            tv > 0 && st.valUSD ? st.valUSD / tv : null;
                          const pT =
                            gT > 0 && st.valUSD ? st.valUSD / gT : null;
                          const hasP = st.localPrice != null;
                          return (
                            <tr
                              key={st.ticker}
                              style={{
                                borderTop: "1px solid #1e293b",
                                background: i % 2 ? "#0d111d" : "transparent",
                              }}
                            >
                              <td
                                style={{
                                  padding: "7px 10px",
                                  fontWeight: 600,
                                  ...mono,
                                  color: m.color,
                                }}
                              >
                                {st.ticker}
                                {tradeToggle(st)}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  color: "#cbd5e1",
                                  maxWidth: 170,
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {st.name}
                              </td>
                              <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>
                                <span
                                  style={{
                                    fontSize: 10,
                                    padding: "2px 6px",
                                    borderRadius: 4,
                                    background: "#172033",
                                    color: "#cbd5e1",
                                    border: "1px solid #263244",
                                  }}
                                >
                                  {st.group || "Unclassified"}
                                </span>
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                }}
                              >
                                {fmt(st.qty, st.qty % 1 !== 0 ? 4 : 0)}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                  color: hasP ? "#f1f5f9" : "#ef4444",
                                }}
                              >
                                {hasP
                                  ? fmt(st.localPrice, market === "US" ? 2 : 0)
                                  : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                  fontWeight: 600,
                                  color: st.dayChg != null ? (st.dayChg >= 0 ? "#4ade80" : "#f87171") : "#475569",
                                }}
                              >
                                {st.dayChg != null ? (st.dayChg >= 0 ? "+" : "") + fmt(st.dayChg * 100, 2) + "%" : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                  fontWeight: 600,
                                }}
                              >
                                {st.valUSD != null ? fmtUSD(st.valUSD) : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                  color: "#94a3b8",
                                }}
                              >
                                {st.costUSD != null ? fmtUSD(st.costUSD) : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                  color:
                                    st.gl != null
                                      ? st.gl >= 0
                                        ? "#4ade80"
                                        : "#f87171"
                                      : "#475569",
                                }}
                              >
                                {st.gl != null
                                  ? (st.gl >= 0 ? "+" : "") + fmtUSD(st.gl)
                                  : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                  fontWeight: 600,
                                  color:
                                    st.glPct != null
                                      ? st.glPct >= 0
                                        ? "#4ade80"
                                        : "#f87171"
                                      : "#475569",
                                }}
                              >
                                {st.glPct != null ? fmtPct(st.glPct) : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                  color: "#94a3b8",
                                }}
                              >
                                {pM != null ? fmt(pM * 100, 1) + "%" : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "7px 10px",
                                  textAlign: "right",
                                  ...mono,
                                  color: "#94a3b8",
                                }}
                              >
                                {pT != null ? fmt(pT * 100, 1) + "%" : "—"}
                              </td>
                              {indicatorsLoaded && (
                                <>
                                  <td
                                    style={{
                                      padding: "7px 10px",
                                      textAlign: "right",
                                      ...mono,
                                      color: "#64748b",
                                    }}
                                  >
                                    {st.ma25 != null
                                      ? fmt(st.ma25, market === "US" ? 2 : 0)
                                      : "—"}
                                  </td>
                                  <td
                                    style={{
                                      padding: "7px 10px",
                                      textAlign: "right",
                                      ...mono,
                                      color:
                                        st.vsMA25 != null
                                          ? st.vsMA25 >= 0
                                            ? "#4ade80"
                                            : "#f87171"
                                          : "#475569",
                                    }}
                                  >
                                    {st.vsMA25 != null
                                      ? (st.vsMA25 >= 0 ? "▲ +" : "▼ ") +
                                        fmt(st.vsMA25 * 100, 1) +
                                        "%"
                                      : "—"}
                                  </td>
                                </>
                              )}
                              <td style={{ padding: "7px 10px" }}>
                                <span
                                  style={{
                                    fontSize: 10,
                                    padding: "2px 6px",
                                    borderRadius: 4,
                                    background: "#1e293b",
                                    color: "#94a3b8",
                                  }}
                                >
                                  {st.broker}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}

      </>)}

      {/* ── 音樂 (固定右下角；放在子頁外面，切頁不會中斷) ── */}
      <MusicBar />

      {/* ── Debug Log ── */}
      {logs.length > 0 && (
        <details style={{ marginTop: 16, fontSize: 11, color: "#475569" }}>
          <summary style={{ cursor: "pointer", marginBottom: 8 }}>
            🔍 Debug Log ({logs.length} entries)
          </summary>
          <div
            style={{
              background: "#0d111d",
              borderRadius: 8,
              padding: 12,
              ...mono,
              fontSize: 10,
              maxHeight: 300,
              overflowY: "auto",
              lineHeight: 1.7,
              whiteSpace: "pre-wrap",
            }}
          >
            {logs.map((l, i) => (
              <div
                key={i}
                style={{
                  color: l.startsWith("✅")
                    ? "#4ade80"
                    : l.startsWith("❌")
                      ? "#f87171"
                      : "#64748b",
                }}
              >
                {l}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

ReactDOM.render(<App />, document.getElementById("root"));
