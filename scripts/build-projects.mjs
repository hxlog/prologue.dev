#!/usr/bin/env node
/**
 * Fetch the open-source portfolio for /about from GitHub.
 *
 * One request per build (the user's public repos include stars/forks/language
 * and description), filtered to repos a visitor can meaningfully open:
 * public, not a fork, not archived, and with a description. Sorted by
 * stars+forks, top six.
 *
 * A failed/rate-limited request keeps the previous generated/projects.json so
 * an offline or throttled build still renders the last good snapshot. With no
 * snapshot the portfolio renders nothing; the build itself never fails.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import siteMetadata from "../data/sitemetadata.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "generated", "projects.json");
const USER = String(siteMetadata.github || "").trim();
const LIMIT = 6;
const TIMEOUT_MS = 8000;

function fallback(reason) {
  if (existsSync(OUT)) {
    try {
      const list = JSON.parse(readFileSync(OUT, "utf8"));
      console.log(
        "projects: kept " + (Array.isArray(list) ? list.length : 0) +
          " cached repos (" + reason + ")"
      );
      return;
    } catch {
      /* fall through */
    }
  }
  console.log("projects: no data (" + reason + "), portfolio will not render");
}

async function main() {
  if (!USER) return fallback("sitemetadata.github is empty");
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": siteMetadata.siteRepo + "-portfolio",
  };
  const token = process.env.GITHUB_TOKEN;
  if (token) headers.Authorization = "Bearer " + token;

  let data;
  try {
    const response = await fetch(
      "https://api.github.com/users/" + encodeURIComponent(USER) + "/repos?per_page=100&sort=pushed",
      { headers, signal: AbortSignal.timeout(TIMEOUT_MS) }
    );
    if (!response.ok) return fallback("GitHub HTTP " + response.status);
    data = await response.json();
  } catch (error) {
    return fallback(error?.name === "TimeoutError" ? "GitHub timed out" : "GitHub request failed");
  }
  if (!Array.isArray(data)) return fallback("GitHub returned no repo list");

  const projects = data
    .filter((repo) =>
      repo &&
      repo.fork !== true &&
      repo.archived !== true &&
      typeof repo.description === "string" &&
      repo.description.trim() !== ""
    )
    .map((repo) => ({
      repo: repo.full_name,
      name: repo.name,
      description: repo.description.trim(),
      stars: Number(repo.stargazers_count) || 0,
      forks: Number(repo.forks_count) || 0,
      language: repo.language || "",
      url: repo.html_url || "https://github.com/" + repo.full_name,
    }))
    .sort(
      (a, b) =>
        b.stars + b.forks - (a.stars + a.forks) ||
        b.stars - a.stars ||
        a.name.localeCompare(b.name)
    )
    .slice(0, LIMIT);

  mkdirSync(path.dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(projects, null, 2) + "\n");
  console.log("projects: wrote " + projects.length + " repos to generated/projects.json");
}

main().catch((error) => fallback(error?.message || "unknown error"));
