/**
 * Worker-only configuration. See the site's `data/worker-config.js` for why
 * this lives outside `data/sitemetadata.js`: the value must never reach the
 * browser bundle.
 *
 * Leave `searchBackend` empty unless you have created a Cloudflare AI Search
 * instance. With an empty value, `/search` answers 503 and the dialog shows its
 * configured-error state instead of calling a backend that is not yours.
 */
const workerConfig = {
  searchBackend: "",
};

export default workerConfig;
