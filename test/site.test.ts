import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { germanPages, parseArticle, plain, searchArticles, type Article } from "../src/tools/site/articles.js";
import { clean } from "../src/tools/site/live.js";
import { countToolCalls, getStats } from "../src/stats.js";

const { articles } = JSON.parse(fs.readFileSync("data/articles.json", "utf-8")) as { articles: Article[] };

test("sitemap: only German single pages", () => {
  const loc = (p: string) => `<url><loc>https://oeradio.at/${p}</loc></url>`;
  assert.deepEqual(germanPages(["", "a-b/", "en/", "en/x/", "category/technik/", "tag/cw/"].map(loc).join("") + "<loc>https://evil.example/x/</loc>"), ["https://oeradio.at/a-b/"]);
});

test("article page is parsed, other pages are not", () => {
  const head = `<meta name="description" content="A &amp; B"><meta property="og:type" content="article"><meta property="article:published_time" content="2026-05-06T18:15:34.000Z">
    <link rel="alternate" hreflang="en" href="https://oeradio.at/en/x/"><link rel="alternate" hreflang="it" href="https://evil.example/"><h1 class="t">Titel <em>eins</em></h1><h2 id="oe-toc-1" class="c">Erstens</h2>`;
  assert.deepEqual(parseArticle("u", head), { url: "u", title: "Titel eins", description: "A & B", date: "2026-05-06", headings: ["Erstens"], translations: { en: "https://oeradio.at/en/x/" } });
  assert.equal(parseArticle("u", "<h1>Suche</h1>"), null);
});

test("text helpers", () => {
  assert.equal(plain("a &#228;&#x2013; <b>b</b>&amp;lt;"), "a ä– b&lt;");
  assert.equal(plain("&#99999999;x"), "x");
  assert.equal(clean("a\n\u202eb\u0000 c".repeat(50), 10), "a b ca b c");
});

test("search: umlauts, compounds, order, nonsense", () => {
  const first = (q: string) => searchArticles(articles, q, 5).map((a) => a.url).join(" ");
  assert.match(first("Zahlensender"), /^https:\/\/oeradio\.at\/zahlensender-/);
  assert.equal(first("Wellenlaenge"), first("Wellenlänge"));
  assert.match(first("Kabel Dämpfung"), /kabelblick/);
  assert.equal(first("der die das und"), "");
  assert.equal(first("xyzzyquux"), "");
  assert.ok(searchArticles(articles, "Antenne", 3).length === 3);
  assert.match(first("Akku für SOTA LiFePO4"), /akku|lifepo/);
});

test("counter keeps names of known tools only", () => {
  countToolCalls([{ method: "tools/call", params: { name: "a", arguments: { q: "secret" } } }, { method: "tools/call", params: { name: "<script>" } }, { method: "tools/list" }], ["a"]);
  countToolCalls(null, ["a"]);
  assert.deepEqual(getStats().tools, { a: 1, unknown: 1 });
});

// The real server
const port = 3900 + Math.floor(Math.random() * 90), url = `http://127.0.0.1:${port}`;
let server: ReturnType<typeof spawn>;
before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { env: { ...process.env, PORT: String(port), SESSION_IDLE_MS: "2500" }, stdio: "ignore" });
  for (let i = 0; i < 60; i++) { if (await fetch(url + "/health").then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 200)); }
  throw new Error("server did not start");
});
after(() => { server.kill(); });

async function rpc(session: string | null, method: string, params: object = {}) {
  const res = await fetch(url + "/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const text = await res.text(), data = text.split("\n").find((l) => l.startsWith("data: "))?.slice(6) ?? text;
  return { status: res.status, session: res.headers.get("mcp-session-id"), result: JSON.parse(data).result };
}
const init = async () => (await rpc(null, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } })).session!;

test("server: tools, callsign database, search, counter, sessions", async () => {
  const s = await init();
  const listed = (await rpc(s, "tools/list")).result.tools.map((t: { name: string }) => t.name).sort();
  assert.deepEqual(listed, ((await (await fetch(url + "/")).json()) as { tools: string[] }).tools.sort());
  const call = async (name: string, args: object = {}) => JSON.parse((await rpc(s, "tools/call", { name, arguments: args })).result.content[0].text);
  assert.ok((await call("callsign_database_info")).error === undefined);
  const found = await call("search_articles", { query: "Zahlensender", language: "en", limit: 1 });
  assert.match(found.articles[0].url, /^https:\/\/oeradio\.at\/en\//);
  const stats = (await (await fetch(url + "/stats")).json()) as { total: number; tools: Record<string, number> };
  assert.equal(stats.total, 2);
  assert.equal(stats.tools.search_articles, 1);
  assert.equal((await rpc("no-such-session", "tools/list")).status, 404);
  await new Promise((r) => setTimeout(r, 6000));
  assert.equal((await rpc(s, "tools/list")).status, 404, "idle session is dropped");
});
