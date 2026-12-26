/**
 * Live data of oeradio.at, read-only. The site caches its sources; this adds a short cache on top,
 * so that many questions do not become many requests.
 */

import { SITE } from "./articles.js";

const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; data: Promise<unknown> }>();

export function getLive<T>(name: string): Promise<T> {
  const hit = cache.get(name);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data as Promise<T>;
  const data = fetch(`${SITE}/api/${name}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) }).then((res) => {
    if (!res.ok) throw new Error(`oeradio.at antwortet mit ${res.status}`);
    return res.json();
  });
  cache.set(name, { at: Date.now(), data });
  data.catch(() => cache.delete(name));
  return data as Promise<T>;
}

/** Text typed by strangers (spot comments): one short line without control characters. */
export function clean(value: unknown, max = 80): string {
  return String(value ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
