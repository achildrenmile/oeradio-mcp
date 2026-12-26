/**
 * Article index of oeradio.at
 *
 * Built only from public pages: the sitemap lists them, the page head gives title, description,
 * date, headings and translations. data/articles.json is a snapshot shipped with the image;
 * the running server adds new articles by itself (see refresh()).
 */

import { promises as fs } from "fs";
import path from "path";

export const SITE = "https://oeradio.at";
export const LANGUAGES = ["de", "en", "it", "sl", "cs", "sk", "hu"] as const;
export type Language = (typeof LANGUAGES)[number];

export interface Article {
  url: string;                                   // German original
  title: string;
  description: string;
  date: string;                                  // YYYY-MM-DD
  headings: string[];
  translations: Partial<Record<Language, string>>;
}

const USER_AGENT = "oeradio-mcp (+https://github.com/achildrenmile/oeradio-mcp)";
const SNAPSHOT = path.join(process.cwd(), "data", "articles.json");
const REFRESH_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 10 * 60 * 1000;
const MAX_NEW_PER_REFRESH = 60;

let articles: Article[] | null = null;
let skipped = new Set<string>();                 // sitemap pages that are not articles
let nextRefresh = 0;
let refreshing: Promise<void> | null = null;

async function getText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return res.text();
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…" };

/** HTML fragment to plain text. */
export function plain(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (all, hex, dec, name) => {
      const code = hex ? parseInt(hex, 16) : dec ? parseInt(dec, 10) : 0;
      if (code) return code <= 0x10ffff ? String.fromCodePoint(code) : "";
      return ENTITIES[String(name).toLowerCase()] ?? all;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** German pages that can be articles: no other language, no category, tag, author or page lists. */
export function germanPages(sitemap: string): string[] {
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => plain(m[1]));
  return urls.filter((url) => {
    if (!url.startsWith(SITE + "/")) return false;
    const parts = url.slice(SITE.length + 1).split("/").filter(Boolean);
    return parts.length === 1 && !(LANGUAGES as readonly string[]).includes(parts[0]);
  });
}

/** Returns null for pages that are not articles. */
export function parseArticle(url: string, html: string): Article | null {
  const meta = (key: string) => plain(html.match(new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)"`))?.[1] ?? "");
  const date = meta("article:published_time").slice(0, 10);
  if (meta("og:type") !== "article" || !date) return null;
  const h1 = plain(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "");
  const translations: Article["translations"] = {};
  for (const m of html.matchAll(/<link rel="alternate" hreflang="([a-z]{2})" href="([^"]+)"/g)) {
    if (m[1] !== "de" && (LANGUAGES as readonly string[]).includes(m[1]) && m[2].startsWith(SITE + "/")) translations[m[1] as Language] = plain(m[2]);
  }
  return {
    url,
    title: h1 || meta("og:title").replace(/ - OERadio$/, ""),
    description: meta("description"),
    date,
    headings: [...html.matchAll(/<h2 [^>]*id="oe-toc-[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => plain(m[1])).filter(Boolean).slice(0, 25),
    translations,
  };
}

/** Loads pages with a few parallel requests. Pages that fail are left out and tried again next time. */
export async function loadPages(urls: string[], onProgress?: (done: number) => void): Promise<{ found: Article[]; noArticle: string[]; failed: string[] }> {
  const queue = [...urls], found: Article[] = [], noArticle: string[] = [], failed: string[] = [];
  let done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      try {
        const article = parseArticle(url, await getText(url));
        if (article) found.push(article); else noArticle.push(url);
      } catch {
        failed.push(url);
      }
      onProgress?.(++done);
    }
  }));
  return { found, noArticle, failed };
}

export async function loadSitemap(): Promise<string[]> {
  const urls = germanPages(await getText(`${SITE}/sitemap-0.xml`));
  if (urls.length < 50) throw new Error(`sitemap has only ${urls.length} German pages`);
  return urls;
}

/** Adds new articles and drops removed ones. Keeps the old index if anything goes wrong. */
async function refresh(): Promise<void> {
  const pages = await loadSitemap();
  const current = new Set(pages), known = new Set((articles ?? []).map((a) => a.url));
  const fresh = pages.filter((url) => !known.has(url) && !skipped.has(url)).slice(0, MAX_NEW_PER_REFRESH);
  const { found, noArticle } = await loadPages(fresh);
  noArticle.forEach((url) => skipped.add(url));
  articles = [...(articles ?? []).filter((a) => current.has(a.url)), ...found];
}

export async function getArticles(): Promise<Article[]> {
  if (!articles) {
    const snapshot = JSON.parse(await fs.readFile(SNAPSHOT, "utf-8")) as { articles: Article[]; skipped: string[] };
    articles ??= snapshot.articles;
    skipped = new Set([...skipped, ...snapshot.skipped]);
  }
  if (!refreshing && Date.now() > nextRefresh) {  // in the background, a search never waits for it
    nextRefresh = Date.now() + REFRESH_MS;
    refreshing = refresh()
      .catch((error) => { nextRefresh = Date.now() + RETRY_MS; console.error("[articles] refresh failed:", (error as Error).message); })
      .finally(() => { refreshing = null; });
  }
  return articles;
}

const STOPWORDS = new Set("der die das den dem des ein eine einen einem einer und oder mit von vom zum zur fur auf aus bei im in am an ist sind wie was wo wer ich man es zu the a of for and or with how what is are to on artikel article oeradio".split(" "));

/** Lower case, without umlauts: "Länge" and "Laenge" become the same. */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/ä|ae/g, "a").replace(/ö|oe/g, "o").replace(/ü|ue/g, "u").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

export function searchArticles(list: Article[], query: string, limit: number): Article[] {
  const words = [...new Set(normalize(query).split(" "))].filter((w) => w.length > 1 && !STOPWORDS.has(w)).slice(0, 12);
  if (!words.length) return [];
  // whole word 3, start of a word 2, part of a German compound 1
  const hit = (text: string, w: string) => text.includes(` ${w} `) ? 3 : text.includes(` ${w}`) ? 2 : w.length > 3 && text.includes(w) ? 1 : 0;
  const docs = list.map((a) => ({
    a,
    fields: [[` ${normalize(a.title)} `, 4], [` ${normalize(a.description)} `, 2], [` ${normalize(a.headings.join(" "))} `, 1]] as [string, number][],
  }));
  const scores = docs.map(() => ({ score: 0, matched: 0 }));
  for (const w of words) {
    const perDoc = docs.map((d) => d.fields.reduce((sum, [text, weight]) => sum + weight * hit(text, w), 0));
    const rarity = Math.log(1 + list.length / (1 + perDoc.filter(Boolean).length));   // "antenne" says less than "beverage"
    perDoc.forEach((s, i) => { if (s) { scores[i].score += s * rarity; scores[i].matched++; } });
  }
  const ranked = docs
    .map((d, i) => ({ a: d.a, matched: scores[i].matched, score: scores[i].score * (scores[i].matched / words.length) }))
    .filter((r) => r.matched > 0);
  const good = ranked.filter((r) => r.matched >= words.length / 2);   // articles with most of the words, if there are any
  return (good.length ? good : ranked)
    .sort((x, y) => y.score - x.score || y.a.date.localeCompare(x.a.date))
    .slice(0, limit)
    .map((r) => r.a);
}
