#!/usr/bin/env node
/**
 * Submit new or materially changed canonical URLs to IndexNow after a
 * production deployment. Zero dependencies.
 *
 * IndexNow fans submissions out to participating engines (Bing, Yandex,
 * Seznam, Naver, Yep and others). Google and Baidu do not consume it; those
 * remain Search Console / Webmaster Tools / Baidu Search Resource Platform
 * tasks. Do not run this from `export`, CI, or previews: only submit URLs
 * after the deployment that contains them is live.
 *
 * Usage:
 *   node scripts/indexnow.mjs [--dry-run] [--all] [url ...]
 *     --all       submit every canonical <loc> in out/sitemap.xml (one-time
 *                 seed or deliberate re-submission; avoid on every deploy)
 *     --dry-run   print the planned request without calling IndexNow
 *     url         absolute or root-relative canonical URL(s) on this site
 *
 * The public key lives in data/sitemetadata.js (`indexNowKey`);
 * scripts/build-cf-assets.mjs writes out/<key>.txt during export, and the
 * deployed https://<host>/<key>.txt proves ownership to IndexNow.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import siteMetadata from "../data/sitemetadata.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENDPOINT = "https://api.indexnow.org/indexnow";
const MAX_BATCH = 10000;
const MAX_WAIT_MS = 120000;
const SITE = String(siteMetadata.siteUrl || "").replace(/\/+$/, "");
const SITE_URL = new URL(SITE);

export function isValidIndexNowKey(key) {
  return /^[A-Za-z0-9-]{8,128}$/.test(String(key || ""));
}

export function normalizeTargetUrl(value, base = SITE) {
  const raw = String(value || "").trim();
  if (!raw) throw new Error("empty URL");
  let url;
  if (raw.startsWith("/")) {
    url = new URL(raw, base);
  } else {
    url = new URL(raw);
  }
  const baseUrl = new URL(base);
  if (url.protocol !== "https:") throw new Error("only https URLs can be submitted: " + raw);
  if (url.hostname !== baseUrl.hostname) {
    throw new Error("URL is not on " + baseUrl.hostname + ": " + raw);
  }
  if (url.search || url.hash) throw new Error("submit canonical URLs without query/hash: " + raw);
  return url.href;
}

export function sitemapUrls(xml, base = SITE) {
  const locs = [...String(xml || "").matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1].trim());
  const urls = [];
  const seen = new Set();
  for (const loc of locs) {
    const normalized = normalizeTargetUrl(loc, base);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    urls.push(normalized);
  }
  return urls;
}

function parseArgs(argv) {
  const options = { dryRun: false, all: false, urls: [], help: false };
  for (const arg of argv) {
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--all" || arg === "--sitemap") options.all = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("-")) throw new Error("unknown option: " + arg);
    else options.urls.push(arg);
  }
  return options;
}

function usage() {
  console.log([
    "Usage: node scripts/indexnow.mjs [--dry-run] [--all] [url ...]",
    "  --all       submit every canonical <loc> in out/sitemap.xml",
    "  --dry-run   print the plan without sending",
    "  url         canonical absolute or root-relative URL on " + SITE_URL.hostname,
  ].join("\n"));
}

function retryAfterMs(response) {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}

async function submitBatch(payload) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 200 || response.status === 202) {
      await response.body?.cancel().catch(() => {});
      return response.status;
    }
    if ((response.status === 429 || response.status === 503) && attempt < 2) {
      const wait = retryAfterMs(response);
      await response.body?.cancel().catch(() => {});
      if (wait !== null && wait <= MAX_WAIT_MS) {
        console.warn("[indexnow] HTTP " + response.status + "; retrying after " + Math.ceil(wait / 1000) + "s");
        await new Promise((resolve) => setTimeout(resolve, wait));
        continue;
      }
      if (wait !== null) {
        throw new Error("IndexNow rate limited; retry after " + Math.ceil(wait / 1000) + "s");
      }
    }
    const body = (await response.text().catch(() => "")).slice(0, 500);
    throw new Error("IndexNow HTTP " + response.status + (body ? ": " + body : ""));
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error("[indexnow] " + error.message);
    usage();
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    usage();
    return;
  }
  const key = String(siteMetadata.indexNowKey || "").trim();
  if (!key) {
    console.log("[indexnow] disabled: siteMetadata.indexNowKey is empty");
    return;
  }
  if (!isValidIndexNowKey(key)) {
    throw new Error("siteMetadata.indexNowKey must be 8-128 characters of [A-Za-z0-9-]");
  }
  if (!options.all && options.urls.length === 0) {
    console.error("[indexnow] no URLs given");
    usage();
    process.exitCode = 1;
    return;
  }

  const keyFile = path.join(REPO_ROOT, "out", key + ".txt");
  if (!existsSync(keyFile)) {
    throw new Error("out/" + key + ".txt is missing; run yarn export first");
  }
  if (readFileSync(keyFile, "utf8") !== key) {
    throw new Error("out/" + key + ".txt does not contain the configured IndexNow key");
  }

  let targets = options.urls;
  if (options.all) {
    const sitemapFile = path.join(REPO_ROOT, "out", "sitemap.xml");
    if (!existsSync(sitemapFile)) throw new Error("out/sitemap.xml is missing; run yarn export first");
    targets = sitemapUrls(readFileSync(sitemapFile, "utf8"));
  }
  const urls = [];
  const seen = new Set();
  for (const target of targets) {
    const normalized = normalizeTargetUrl(target, SITE);
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    urls.push(normalized);
  }
  if (urls.length === 0) throw new Error("no canonical URLs to submit");

  const keyLocation = SITE + "/" + key + ".txt";
  console.log("[indexnow] host=" + SITE_URL.hostname + " urls=" + urls.length + " keyLocation=" + keyLocation);
  for (let offset = 0; offset < urls.length; offset += MAX_BATCH) {
    const batch = urls.slice(offset, offset + MAX_BATCH);
    const payload = { host: SITE_URL.hostname, key, keyLocation, urlList: batch };
    if (options.dryRun) {
      console.log("[indexnow] dry-run batch=" + batch.length + " first=" + (batch[0] || "") + " last=" + (batch[batch.length - 1] || ""));
      continue;
    }
    const status = await submitBatch(payload);
    console.log("[indexnow] submitted batch=" + batch.length + " status=" + status);
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error("[indexnow] ERROR: " + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
}
