import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");
const WORKTREE_DIR = path.join(ROOT, ".tmp", "template-worktree");
const TEMPLATE_ROOT = path.join(ROOT, "template");
const README_TEMPLATE = path.join(ROOT, "README.template.md");
const TEMPLATE_WRANGLER =
  JSON.stringify(
    {
      $schema: "node_modules/wrangler/config-schema.json",
      name: "prologue-blog",
      main: "worker/index.js",
      compatibility_date: "2026-11-26",
      workers_dev: true,
      assets: {
        directory: "./out",
        binding: "ASSETS",
        html_handling: "auto-trailing-slash",
        not_found_handling: "404-page",
        run_worker_first: true,
      },
      observability: {
        enabled: true,
        head_sampling_rate: 1,
        redact_query_string: false,
        logs: {
          enabled: true,
          head_sampling_rate: 1,
          invocation_logs: true,
          persist: true,
        },
        traces: {
          enabled: true,
          head_sampling_rate: 1,
          persist: true,
        },
        issues: {
          enabled: true,
        },
      },
    },
    null,
    2
  ) + "\n";
const TARGET_BRANCH = readArg("--branch") || "master";
// Dry run by default. This script force-pushes to a public repository, and a
// destructive action should not be the one you get by typing the obvious
// command -- `yarn publish` builds and inspects the snapshot locally, and
// pushing is the explicit extra step. CI passes --push (see
// .github/workflows/publish-template.yml).
const PUBLISH = hasFlag("--push");
const ALLOW_DIRTY = hasFlag("--allow-dirty");
// Leaving the snapshot on disk is the only way to inspect what a template user
// actually receives -- and, with node_modules linked in, the only way to prove
// a fresh clone builds. The default stays clean-up-on-exit.
const KEEP_WORKTREE = hasFlag("--keep-worktree");

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  assertGitRepo();
  ensureTemplateInputs();

  const dirty = git(["status", "--porcelain"], { cwd: ROOT }).stdout.trim();
  if (dirty && !ALLOW_DIRTY) {
    throw new Error(
      "Working tree is not clean. Commit/stash first, or rerun with --allow-dirty."
    );
  }

  mkdirSync(path.dirname(WORKTREE_DIR), { recursive: true });
  safelyRemoveWorktree();

  git(["worktree", "add", "--force", "--detach", WORKTREE_DIR, "HEAD"], { cwd: ROOT });

  try {
    if (dirty && ALLOW_DIRTY) {
      overlayDirtyChanges(ROOT, WORKTREE_DIR);
    }

    await applyStarterTemplate(WORKTREE_DIR);

    commitSnapshot(WORKTREE_DIR);

    if (PUBLISH) {
      pushTemplateRepo(WORKTREE_DIR);
      console.log(`Published template repo: hxlog/prologue-blog-template (${TARGET_BRANCH})`);
    } else {
      console.log(`Template snapshot prepared locally at ${WORKTREE_DIR}`);
      console.log("Re-run with --push to force-push it to hxlog/prologue-blog-template.");
    }
  } finally {
    if (KEEP_WORKTREE) {
      console.log(`Keeping the worktree at ${WORKTREE_DIR} (--keep-worktree).`);
    } else {
      safelyRemoveWorktree();
    }
  }
}

function resolvePublishToken() {
  if (process.env.TEMPLATE_REPO_TOKEN) {
    return process.env.TEMPLATE_REPO_TOKEN.trim();
  }

  const ghCandidates = [
    "gh",
    path.join(process.env["ProgramFiles"] || "C:\\Program Files", "GitHub CLI", "gh.exe"),
    path.join(process.env["LocalAppData"] || "", "Programs", "GitHub CLI", "gh.exe"),
  ];

  for (const ghBin of ghCandidates) {
    const result = spawnSync(ghBin, ["auth", "token"], { cwd: ROOT, encoding: "utf8" });
    if (result.status === 0 && result.stdout.trim()) {
      return result.stdout.trim();
    }
  }

  throw new Error(
    "Missing TEMPLATE_REPO_TOKEN. Set the env var or run `gh auth login` so `gh auth token` works."
  );
}

function pushTemplateRepo(cwd) {
  const token = resolvePublishToken();
  const remoteUrl = "https://github.com/hxlog/prologue-blog-template.git";
  const basic = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");

  // Bypass any inherited credential helper (e.g. actions/checkout GITHUB_TOKEN)
  // and authenticate with TEMPLATE_REPO_TOKEN via Basic auth (git HTTPS).
  const result = spawnSync(
    "git",
    [
      "-c",
      "credential.helper=",
      "-c",
      `http.extraHeader=AUTHORIZATION: basic ${basic}`,
      "push",
      "-f",
      remoteUrl,
      `HEAD:${TARGET_BRANCH}`,
    ],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }
  );

  if (result.status !== 0) {
    const detail = `${result.stderr || ""}\n${result.stdout || ""}`.trim();
    throw new Error(
      `git push -f ${remoteUrl} HEAD:${TARGET_BRANCH} failed\n${detail}`.trim()
    );
  }
}

async function applyStarterTemplate(worktreeRoot) {
  // Remove maintainer-only files from the published template repo.
  rmSync(path.join(worktreeRoot, "template"), { recursive: true, force: true });
  rmSync(path.join(worktreeRoot, "docs"), { recursive: true, force: true });
  // Agent-facing maintainer docs. They describe this deployment (AI Search URL,
  // agent endpoints, private runbook) and were shipped verbatim until the 2026-12
  // audit found them in the public template repository.
  rmSync(path.join(worktreeRoot, "CLAUDE.md"), { force: true });
  rmSync(path.join(worktreeRoot, "AGENTS.md"), { force: true });
  rmSync(path.join(worktreeRoot, ".idea"), { recursive: true, force: true });
  // Obsidian vault state must never reach the public template: it can carry
  // plugin data and, with plugins like Livesync, credentials.
  rmSync(path.join(worktreeRoot, ".obsidian"), { recursive: true, force: true });
  rmSync(path.join(worktreeRoot, "data", ".obsidian"), { recursive: true, force: true });
  rmSync(path.join(worktreeRoot, "README.template.md"), { force: true });
  // The template ships one bilingual README (README.template.md -> README.md);
  // the personal repo's English README links docs that the template does not ship.
  rmSync(path.join(worktreeRoot, "README.en.md"), { force: true });
  rmSync(path.join(worktreeRoot, "scripts"), { recursive: true, force: true });
  rmSync(path.join(worktreeRoot, "e2e"), { recursive: true, force: true });
  rmSync(path.join(worktreeRoot, "playwright.config.js"), { force: true });
  rmSync(path.join(worktreeRoot, "test-results"), { recursive: true, force: true });
  rmSync(path.join(worktreeRoot, "playwright-report"), { recursive: true, force: true });
  // The Fly deployment is maintainer-specific (app name, legacy free-tier sizing,
  // Cloudflare setup); the public template keeps its Vercel path.
  rmSync(path.join(worktreeRoot, "Dockerfile"), { force: true });
  rmSync(path.join(worktreeRoot, ".dockerignore"), { force: true });
  rmSync(path.join(worktreeRoot, "fly.toml"), { force: true });
  rmSync(path.join(worktreeRoot, ".github", "workflows", "deploy-fly.yml"), { force: true });
  rmSync(path.join(worktreeRoot, ".github", "workflows", "monitor.yml"), { force: true });
  rmSync(path.join(worktreeRoot, ".github", "workflows", "deploy-cloudflare.yml"), { force: true });
  // Ship a template-specific Cloudflare config: the published starter supports
  // both Vercel (normal next build) and Cloudflare (static export + assets-only
  // Worker), so the one-click Deploy to Cloudflare button works on a clone.
  writeFileSync(path.join(worktreeRoot, "wrangler.jsonc"), TEMPLATE_WRANGLER);
  // `dev` and `build` in the shipped package.json run this one, so it must ship
  // or a template clone fails on its first command.
  copyFile(
    path.join(ROOT, "scripts", "build-search-index.mjs"),
    path.join(worktreeRoot, "scripts", "build-search-index.mjs")
  );
  // dev/build/export all start with it, and it is the only writer of
  // src/app/theme.generated.css, so the snapshot cannot build without it.
  copyFile(
    path.join(ROOT, "scripts", "build-theme-css.mjs"),
    path.join(worktreeRoot, "scripts", "build-theme-css.mjs")
  );
  copyFile(
    path.join(ROOT, "scripts", "build-image-variants.mjs"),
    path.join(worktreeRoot, "scripts", "build-image-variants.mjs")
  );
  // The static OG cards are generated at build time into public/og; the route
  // that used to render them at request time no longer exists, so a template
  // clone must run this before next build or every og:image URL would 404.
  copyFile(
    path.join(ROOT, "scripts", "build-og-images.mjs"),
    path.join(worktreeRoot, "scripts", "build-og-images.mjs")
  );
  copyFile(
    path.join(ROOT, "scripts", "build-version.mjs"),
    path.join(worktreeRoot, "scripts", "build-version.mjs")
  );
  copyFile(
    path.join(ROOT, "scripts", "check-export-budget.mjs"),
    path.join(worktreeRoot, "scripts", "check-export-budget.mjs")
  );
  // Cloudflare path: yarn export runs next-export with NEXT_EXPORT=1, then
  // build-markdown writes out/__markdown and build-cf-assets writes out/_headers,
  // out/_redirects and the RSC payload copies; wrangler deploy uploads ./out
  // behind the content-negotiation Worker in worker/index.js.
  copyFile(
    path.join(ROOT, "scripts", "next-export.mjs"),
    path.join(worktreeRoot, "scripts", "next-export.mjs")
  );
  copyFile(
    path.join(ROOT, "scripts", "build-markdown.mjs"),
    path.join(worktreeRoot, "scripts", "build-markdown.mjs")
  );
  copyFile(
    path.join(ROOT, "scripts", "build-api-catalog.mjs"),
    path.join(worktreeRoot, "scripts", "build-api-catalog.mjs")
  );
  copyFile(
    path.join(ROOT, "scripts", "build-cf-assets.mjs"),
    path.join(worktreeRoot, "scripts", "build-cf-assets.mjs")
  );
  copyFile(
    path.join(ROOT, "scripts", "build-service-worker.mjs"),
    path.join(worktreeRoot, "scripts", "build-service-worker.mjs")
  );
  rmSync(path.join(worktreeRoot, ".github", "workflows", "publish-starter.yml"), { force: true });
  rmSync(path.join(worktreeRoot, ".github", "workflows", "publish-template.yml"), { force: true });

  // Keep CI but only for master. The body is written out from scratch rather
  // than copied so the starter workflow contains only steps supported by a
  // bare clone.
  const ciPath = path.join(worktreeRoot, ".github", "workflows", "ci.yml");
  if (existsSync(ciPath)) {
    writeFileSync(
      ciPath,
      `name: CI

on:
  push:
    branches: [master]
  pull_request:
    branches: [master]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: "24"

      # Yarn 4 is pinned by packageManager in package.json; Corepack is what
      # makes a bare runner honour that pin. It has to run before anything calls
      # \`yarn\`, including actions/setup-node's own cache lookup, so the cache
      # is wired by hand below instead of with \`cache: yarn\`.
      - name: Enable Corepack
        run: corepack enable

      - name: Locate Yarn cache
        id: yarn-cache-dir
        run: echo "dir=$(yarn config get cacheFolder)" >> "$GITHUB_OUTPUT"

      - name: Restore Yarn cache
        uses: actions/cache@v4
        with:
          path: \${{ steps.yarn-cache-dir.outputs.dir }}
          key: \${{ runner.os }}-yarn-\${{ hashFiles('yarn.lock') }}
          restore-keys: |
            \${{ runner.os }}-yarn-

      - name: Install dependencies
        run: yarn install --immutable

      - name: Lint
        run: yarn lint

      - name: Build
        run: yarn build
`
    );
  }

  // Reset content layer.
  mkdirSync(path.join(worktreeRoot, "generated"), { recursive: true });
  // assets/og/avatar-152.png is the author's own portrait (the /og card inlines
  // it). The template must never ship a personal asset, so it is regenerated from
  // the template's own avatar -- or removed, which makes /og fall back to the
  // initial-letter avatar.
  await regenerateTemplateOgAvatar(worktreeRoot);
  // generated/image-sizes.js is generated too, but it is
  // imported by the markdown pipeline at module-load time, so the snapshot needs
  // a resolvable (empty) module for the first `yarn build` to boot. The build
  // regenerates the real table from the template's own public/ tree.
  writeFileSync(
    path.join(worktreeRoot, "generated", "image-sizes.js"),
    "// GENERATED by scripts/build-search-index.mjs — do not edit by hand.\nexport const IMAGE_SIZES = {};\n"
  );
  // The variant manifest is generated by scripts/build-image-variants.mjs on
  // the template's first build; ship an empty module so the loader import can
  // boot in a snapshot that has not run the generator yet.
  writeFileSync(
    path.join(worktreeRoot, "generated", "image-variants.js"),
    "// GENERATED by scripts/build-image-variants.mjs — do not edit by hand.\nexport const IMAGE_VARIANTS = {};\n"
  );
  // Source originals are maintainer assets (removed below with public/static);
  // the template has no pre-optimization originals, so its map starts empty and
  // the lightbox falls back to the optimized image for the source button.
  writeFileSync(
    path.join(worktreeRoot, "data", "image-sources.js"),
    "// GENERATED by the one-off source-image recovery.\nexport const IMAGE_SOURCES = {};\n"
  );
  rmSync(path.join(worktreeRoot, "data", "content", "blog"), { recursive: true, force: true });
  rmSync(path.join(worktreeRoot, "data", "content", "pages"), { recursive: true, force: true });
  mkdirSync(path.join(worktreeRoot, "data", "content", "blog"), { recursive: true });
  mkdirSync(path.join(worktreeRoot, "data", "content", "pages"), { recursive: true });

  cpSync(
    path.join(TEMPLATE_ROOT, "data", "content", "blog"),
    path.join(worktreeRoot, "data", "content", "blog"),
    { recursive: true }
  );
  cpSync(
    path.join(TEMPLATE_ROOT, "data", "content", "pages"),
    path.join(worktreeRoot, "data", "content", "pages"),
    { recursive: true }
  );

  copyFile(
    path.join(TEMPLATE_ROOT, "data", "microblog.yaml"),
    path.join(worktreeRoot, "data", "microblog.yaml")
  );
  // The /about portfolio block reads this file; ship it (default empty list) so
  // a template user who sets `portfolio: true` does not crash on a missing YAML.
  copyFile(
    path.join(TEMPLATE_ROOT, "data", "projects.yaml"),
    path.join(worktreeRoot, "data", "projects.yaml")
  );
  copyFile(
    path.join(TEMPLATE_ROOT, "data", "links.yaml"),
    path.join(worktreeRoot, "data", "links.yaml")
  );
  copyFile(
    path.join(TEMPLATE_ROOT, "data", "sitemetadata.js"),
    path.join(worktreeRoot, "data", "sitemetadata.js")
  );
  // Ship the starter's empty search backend. The maintainer's file holds the
  // AI Search endpoint; without this copy a clone inherits it and the public
  // template leaks the (search-only) backend URL.
  copyFile(
    path.join(TEMPLATE_ROOT, "data", "worker-config.js"),
    path.join(worktreeRoot, "data", "worker-config.js")
  );
  copyFile(
    path.join(TEMPLATE_ROOT, "data", "headerNavLinks.js"),
    path.join(worktreeRoot, "data", "headerNavLinks.js")
  );
  // Not optional: every tag consumer — cards, chips, the search index — reads
  // this map, and the build fails outright without the file.
  copyFile(
    path.join(TEMPLATE_ROOT, "data", "tagLabels.js"),
    path.join(worktreeRoot, "data", "tagLabels.js")
  );
  // The palette is the one file every colour consumer reads (CSS generation and
  // the OG renderer); the starter ships the same design, but from its own copy.
  copyFile(
    path.join(TEMPLATE_ROOT, "data", "theme.js"),
    path.join(worktreeRoot, "data", "theme.js")
  );

  // Reset static assets for template.
  rmSync(path.join(worktreeRoot, "public", "static"), { recursive: true, force: true });
  mkdirSync(path.join(worktreeRoot, "public", "static"), { recursive: true });
  cpSync(path.join(TEMPLATE_ROOT, "public", "static"), path.join(worktreeRoot, "public", "static"), {
    recursive: true,
  });

  copyFile(README_TEMPLATE, path.join(worktreeRoot, "README.md"));
  // The template README embeds the screenshots under docs/readme; docs/ was
  // removed above, so re-add just that directory (assets only, no maintainer docs).
  cpSync(path.join(ROOT, "docs", "readme"), path.join(worktreeRoot, "docs", "readme"), {
    recursive: true,
  });
  patchStarterPackageJson(worktreeRoot);
}

function patchStarterPackageJson(worktreeRoot) {
  const packageJsonPath = path.join(worktreeRoot, "package.json");
  if (!existsSync(packageJsonPath)) return;

  const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  packageJson.scripts = packageJson.scripts || {};
  // `publish` force-pushes to the maintainer's template repository and is not
  // an entry point a starter clone should expose.
  delete packageJson.scripts.publish;
  delete packageJson.scripts["build:e2e"];
  delete packageJson.scripts["test:e2e"];
  // Cloudflare commands stay: the template ships wrangler.jsonc and the export
  // scripts, so both yarn build (Vercel) and yarn export + yarn deploy:cf
  // (Cloudflare) work from a fresh clone.
  // The static OG cards must exist before next build prerenders the metadata,
  // otherwise every og:image URL points at a missing /og/<key>.png.
  if (
    typeof packageJson.scripts.build === "string" &&
    !packageJson.scripts.build.includes("build-og-images")
  ) {
    packageJson.scripts.build = packageJson.scripts.build.replace(
      "next build",
      "node scripts/build-og-images.mjs && next build"
    );
  }
  // Keep test devDependencies in the manifest: the published yarn.lock still
  // contains them, and `yarn install --immutable` in the template must pass.
  // The test files and scripts are removed above, so a template clone still
  // builds without running the maintainer-only Playwright suite.
  writeFileSync(packageJsonPath, `${JSON.stringify(packageJson, null, 2)}\n`);
}

function commitSnapshot(cwd) {
  // ORPHAN, not a normal branch. "checkout -B" made the snapshot commit a child
  // of the blog's HEAD, so the public template repository carried the blog's
  // entire git history and every deleted post/personal asset stayed recoverable
  // from it. An orphan checkout has no parent; the force-push then replaces the
  // remote branch with a single root commit. The unique name avoids colliding
  // with a leftover local branch from a previous run.
  git(["checkout", "--orphan", "template-snapshot-" + Date.now()], { cwd });
  git(["add", "-A"], { cwd });
  const check = spawnSync("git", ["diff", "--cached", "--quiet"], { cwd, encoding: "utf8" });
  if (check.status === 0) {
    console.log("No template changes to commit.");
    return;
  }

  git(["commit", "-m", "chore: sync template snapshot"], { cwd });
}

function overlayDirtyChanges(sourceRoot, worktreeRoot) {
  const modified = splitLines(git(["diff", "--name-only"], { cwd: sourceRoot }).stdout);
  const staged = splitLines(git(["diff", "--name-only", "--cached"], { cwd: sourceRoot }).stdout);
  const untracked = splitLines(
    git(["ls-files", "--others", "--exclude-standard"], { cwd: sourceRoot }).stdout
  );
  const deleted = new Set([
    ...splitLines(git(["diff", "--name-only", "--diff-filter=D"], { cwd: sourceRoot }).stdout),
    ...splitLines(git(["diff", "--name-only", "--cached", "--diff-filter=D"], { cwd: sourceRoot }).stdout),
  ]);

  const toCopy = new Set([...modified, ...staged, ...untracked]);
  for (const rel of toCopy) {
    if (!rel || deleted.has(rel) || rel.startsWith(".git")) continue;
    const source = path.join(sourceRoot, rel);
    const dest = path.join(worktreeRoot, rel);
    if (!existsSync(source)) continue;
    copyPath(source, dest);
  }

  for (const rel of deleted) {
    if (!rel || rel.startsWith(".git")) continue;
    rmSync(path.join(worktreeRoot, rel), { recursive: true, force: true });
  }
}

function copyPath(source, dest) {
  const sourceStat = statSync(source);
  if (sourceStat.isDirectory()) {
    rmSync(dest, { recursive: true, force: true });
    mkdirSync(path.dirname(dest), { recursive: true });
    cpSync(source, dest, { recursive: true });
    return;
  }

  mkdirSync(path.dirname(dest), { recursive: true });
  copyFile(source, dest);
}

function copyFile(source, dest) {
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, readFileSync(source));
}

function safelyRemoveWorktree() {
  if (!existsSync(WORKTREE_DIR)) return;
  const removeResult = spawnSync("git", ["worktree", "remove", "--force", WORKTREE_DIR], {
    cwd: ROOT,
    encoding: "utf8",
  });

  if (removeResult.status !== 0) {
    try {
      rmSync(WORKTREE_DIR, { recursive: true, force: true });
    } catch {
      console.warn(`warning: unable to remove worktree directory: ${WORKTREE_DIR}`);
    }
  }
}

/**
 * Replace the author's 152px OG avatar with one derived from the template's own
 * favicon. Kept next to ensureTemplateInputs so the "no personal assets in the
 * template" rule lives with the rest of the snapshot hygiene.
 */
async function regenerateTemplateOgAvatar(worktreeRoot) {
  const target = path.join(worktreeRoot, "assets", "og", "avatar-152.png");
  const templateAvatar = path.join(
    TEMPLATE_ROOT,
    "public",
    "static",
    "favicons",
    "avatar.png"
  );

  rmSync(target, { force: true });
  if (!existsSync(templateAvatar)) return;

  const { default: sharp } = await import("sharp");
  mkdirSync(path.dirname(target), { recursive: true });
  await sharp(templateAvatar)
    .resize(152, 152, { fit: "cover" })
    .png()
    .toFile(target);
}

function ensureTemplateInputs() {
  const required = [
    TEMPLATE_ROOT,
    README_TEMPLATE,
    // The shipped clone installs with Yarn 4; without the linker setting it
    // defaults to Plug'n'Play, which Next.js/Turbopack cannot build from.
    path.join(ROOT, ".yarnrc.yml"),
    path.join(TEMPLATE_ROOT, "data", "content", "blog", "hello-prologue.md"),
    path.join(TEMPLATE_ROOT, "data", "content", "pages", "about.md"),
    path.join(TEMPLATE_ROOT, "data", "sitemetadata.js"),
    path.join(TEMPLATE_ROOT, "data", "headerNavLinks.js"),
    path.join(TEMPLATE_ROOT, "data", "links.yaml"),
    path.join(TEMPLATE_ROOT, "data", "microblog.yaml"),
    path.join(TEMPLATE_ROOT, "data", "projects.yaml"),
    path.join(TEMPLATE_ROOT, "data", "tagLabels.js"),
    path.join(TEMPLATE_ROOT, "data", "theme.js"),
    path.join(TEMPLATE_ROOT, "public", "static"),
  ];

  for (const target of required) {
    if (!existsSync(target)) {
      throw new Error(`Missing template input: ${target}`);
    }
  }
}

function assertGitRepo() {
  const result = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (result.status !== 0 || !result.stdout.includes("true")) {
    throw new Error("This script must run inside a git repository.");
  }
}

function readArg(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return "";
  return process.argv[index + 1] || "";
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function splitLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function git(args, options = {}) {
  const result = spawnSync("git", args, {
    cwd: options.cwd || ROOT,
    encoding: "utf8",
  });

  if (result.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed\n${result.stderr || result.stdout || ""}`.trim()
    );
  }
  return result;
}
