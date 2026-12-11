import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Open-source portfolio for /about.
 *
 * The list is fetched from GitHub once per build by scripts/build-projects.mjs
 * (public repos, no forks/archives, description required, top 6 by
 * stars+forks) and written to generated/projects.json. This module never
 * fetches: a static export renders once, and a failed build-time request must
 * degrade to the last successful snapshot instead of a request-time dependency.
 * With no snapshot the section simply does not render.
 */
export async function getProjects() {
  try {
    const raw = readFileSync(
      path.join(process.cwd(), "generated", "projects.json"),
      "utf8"
    );
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
