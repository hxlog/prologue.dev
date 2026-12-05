/**
 * Worker-only configuration.
 *
 * This module is imported by `worker/index.js` and by nothing under `src/`.
 * Keep it that way: anything reachable from a Client Component is bundled into
 * the browser, and `searchBackend` is the AI Search endpoint the same-origin
 * `/search` proxy exists to hide. Moving it out of `data/sitemetadata.js` is
 * what makes that boundary real instead of a comment.
 *
 * A template clone leaves `searchBackend` empty; the Worker then answers
 * `/search` with a 503 `{ success: false }` instead of calling a backend it
 * does not own.
 */
const workerConfig = {
  searchBackend: "https://e40fe21c-40ae-4653-b86d-18d223f2d2c8.search.ai.cloudflare.com/search",
};

export default workerConfig;
