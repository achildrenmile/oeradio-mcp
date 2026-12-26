/**
 * Writes data/articles.json, the article index for search_articles, from the public pages of oeradio.at.
 * The running server adds newer articles by itself, so this is only needed now and then.
 * Usage: npm run update-articles
 */

import { promises as fs } from "fs";
import { loadPages, loadSitemap } from "../src/tools/site/articles.js";

const pages = await loadSitemap();
const { found, noArticle, failed } = await loadPages(pages, (n) => { if (n % 100 === 0) console.log(`${n}/${pages.length}`); });
if (failed.length > pages.length * 0.02) throw new Error(`${failed.length} of ${pages.length} pages failed, nothing written`);
found.sort((a, b) => b.date.localeCompare(a.date) || a.url.localeCompare(b.url));
await fs.writeFile("data/articles.json", JSON.stringify({ articles: found, skipped: noArticle.sort() }, null, 1) + "\n");
console.log(`${found.length} articles, ${noArticle.length} other pages, ${failed.length} failed`);
