# Home Dashboard

A personal "home screen" I run on my Mac and look at every morning. It pulls together
investments, the market, household spending, my calendar, todos, important mail and the
weather into one local web page, with a Telegram bot for the bits I want pushed to my phone.

The UI is Traditional Chinese with a one-click English switch (top-right). Everything runs
locally: `server.js` uses only Node built-ins and serves a React front end that is compiled
in the browser, so there is no build step.

> This is the public cut of a private repo. The trading parts (entry/exit rules, the order
> bot, stop-loss alerts, the long-term scorecard) live in a `private/` folder that is not
> published. The app detects that the folder is missing and simply hides those features.

![Home page](docs/screenshot-home.png)

![Stocks page](docs/screenshot-stocks.png)

<sub>Screenshots use the bundled demo data (`npm run demo`).</sub>

## What's in it

| Page | What it does |
|---|---|
| 🏠 Home | One card per page with today's summary, quick links, a compact music player |
| 📈 Stocks | Holdings across brokers and currencies (US / JP / TW / KR), allocation, YTD vs. benchmark, net-worth history, watchlist with entry signals, Weinstein 30-week stage analysis |
| 📊 Market cards | US credit spreads, FINRA margin debt, Taiwan margin deleveraging + maintenance ratio, Taiwan business-cycle light (NDC), SOXX drawdown, a retail capitulation checklist, a daily retail sentiment score (PTT + market data, scored by Claude Haiku) |
| 💳 Spending | Credit-card e-statements are fetched from Gmail, parsed from PDF, de-duplicated across sources, auto-categorised by Claude, and rolled up by month and category |
| 📰 News | A daily AI summary of market / tech headlines from RSS feeds, also pushed to Telegram |
| 📅 Calendar | Google Calendar (via the private iCal URL) in week and month grids |
| 📌 Todos | Invest / life / work columns; add from the page or from Telegram (`/todo Fri book flights`) |
| 📧 Mail | Gmail inbox triaged into 🔴 now / 🟡 digest / ⚪ ignore, with per-sender rules |
| 🌤️ Weather | Open-Meteo forecast; switches city automatically when the Mac's time zone changes |
| 📜 Quotes, 🇯🇵 Residency | A rotating quote card; a document checklist for a Japanese permanent-residency application |

## Quick start

```sh
git clone https://github.com/evanyang0612/personal-dashboard.git && cd personal-dashboard
npm install          # only needed for scripts/ (the server itself has no dependencies)
npm run demo         # copies examples/data/portfolio.json into public/data/
npm start            # http://localhost:3456
```

Node 22+ is recommended. Run the tests with `npm test`.

## Connecting your own data

Nothing needs to be configured to look around: every source is optional, and a missing one
just leaves its card empty.

- **Holdings** come from `public/data/portfolio.json`. In my setup a separate aggregator
  (Python, broker APIs) writes it; the format is in `examples/data/portfolio.json`, so any
  script that writes the same shape will work. Set `AGG_DIR` to point the ⟳ button at your
  own aggregator (it runs `$AGG_DIR/.venv/bin/python main.py`).
- **Classification** (core/satellite, sector group, display name) is in
  `public/data/metadata.json`; the watchlist is edited on the page and stored in
  `public/data/watchlist.json`.
- **Secrets** (Telegram token, Anthropic key, statement PDF passwords, the iCal URL) are read
  from the macOS login keychain via `lib/keychain.js`, or from `.env` (see `.env.example`).
- **Market cards** are refreshed by the scripts in `scripts/` (`credit.js`, `finra.js`,
  `margin.js`, `ndc.js`, `semis.js`, `sentiment.js`, ...). The `*.plist` files are launchd
  templates for running them on a schedule; replace `/Users/YOU` and the node path.
- **Weather location** is `config/weather.json`.

Personal data (spending, mail, todos, holdings) is written under `data/` and
`public/data/`, and those paths are git-ignored.

## How it's built

- `server.js` — a single Node HTTP server: static files, a small JSON API (`/api/*`), and the
  glue that merges the broker feed with metadata. Write endpoints only accept requests from
  localhost (`lib/http-guard.js`).
- `lib/` — the logic, written as pure functions wherever possible so it is easy to test
  (statement parsing, de-duplication, indicator maths, todo date parsing, mail triage...).
- `public/src/*.jsx` — React components, transformed in the browser by Babel standalone.
  `public/i18n-en.js` holds the English strings; a test checks every key is translated.
- `scripts/` — scheduled jobs (data fetchers, the Telegram bot, mail and statement import).
- `test/` — `node --test`, no framework.

## License

MIT
