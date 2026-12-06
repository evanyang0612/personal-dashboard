/*
  lib/keychain.js — Telegram / Anthropic 金鑰改從 macOS 鑰匙圈讀 (service "stock-dashboard")；
  鑰匙圈沒有才用 .env 的值。
*/
const test = require("node:test");
const assert = require("node:assert");
const K = require("../lib/keychain");

const fakeExec = (found) => (cmd, args) => {
  assert.strictEqual(cmd, "/usr/bin/security");
  assert.strictEqual(args[args.indexOf("-s") + 1], K.SERVICE);
  const name = args[args.indexOf("-a") + 1];
  if (name in found) return found[name] + "\n";
  const e = new Error("not found"); e.status = 44; throw e;
};

test("fillEnv：鑰匙圈有 → 蓋過 .env；沒有 → 保留 .env 的值", () => {
  const env = { TELEGRAM_BOT_TOKEN: "from-env", ANTHROPIC_API_KEY: "env-key" };
  const got = K.fillEnv(["TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY"], { env, exec: fakeExec({ TELEGRAM_BOT_TOKEN: "kc-token" }) });
  assert.strictEqual(env.TELEGRAM_BOT_TOKEN, "kc-token");
  assert.strictEqual(env.ANTHROPIC_API_KEY, "env-key");
  assert.deepStrictEqual(got, ["TELEGRAM_BOT_TOKEN"]);
});

test("getSecret：security 指令壞掉 → null，不丟錯", () => {
  assert.strictEqual(K.getSecret("X", { exec: () => { throw new Error("ENOENT"); } }), null);
});
