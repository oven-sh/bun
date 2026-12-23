/**
 * Download + archive extraction helpers.
 *
 * Used by the fetch CLIs in source.ts (dep tarballs) and webkit.ts
 * (prebuilt tarball). Extracted because the retry + temp-then-rename
 * logic was copy-pasted several times and the platform-specific
 * extraction quirks (tar vs unzip, -m for mtime) were starting to drift.
 *
 * ## Retry behavior
 *
 * `downloadRetry`: 10 attempts, backoff doubling from 2s and capped at 30s,
 * so a download keeps trying through ~3 minutes of backoff (plus whatever
 * the failing attempts themselves take).
 *
 * The window is sized for github.com being unreachable from a CI agent, not
 * for one bad request. Every download starts at github.com (archives and
 * release assets both 302 from there), and every dep whose pin moved after
 * the CI images were baked misses the prefetch cache below, so each build
 * makes on the order of a hundred live github.com downloads (several deps at
 * any given time, plus WebKit, which is bumped more often than the images
 * are rebaked). The outages CI actually hits are agent-wide: every
 * github.com connection from one agent failing for 30s to over two minutes
 * while the rest of the build is fine. The previous 5 attempts / ~30s gave
 * up inside those and took a random build lane with them.
 *
 * 408/429 are retried along with 5xx and network errors; the other 4xx are
 * deterministic and fail immediately. Retry lines and the final error name
 * the underlying failure (`describeError`), since `fetch` itself only says
 * "fetch failed".
 *
 * ## Atomic writes
 *
 * Download goes to `<dest>.partial`, renamed on success. If download is
 * interrupted (ctrl-c, network drop, OOM), no partial file claims to be
 * complete. Next build retries from scratch.
 *
 * ## Streaming to disk
 *
 * Response body is piped to the temp file via `pipeline()` rather than
 * buffered through `res.arrayBuffer()`. Under node on Windows arm64,
 * `arrayBuffer()` on multi-MB responses intermittently fastfails the
 * process (0xC0000409) — no exception, just gone. Streaming avoids the
 * large native allocation and keeps peak memory flat regardless of
 * tarball size (WebKit is ~200MB).
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, createWriteStream, existsSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { chmod, copyFile, cp, lstat, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadable } from "node:stream/web";
import { locations } from "./ci-images/spec.ts";
import { BuildError, assert, describeError } from "./error.ts";
import { formatElapsed } from "./tty.ts";

// On Windows, prefer the OS-shipped bsdtar. Git-for-Windows / MSYS put GNU tar
// earlier in PATH, and GNU tar parses `C:\...` as an rsh `host:path` spec
// ("Cannot connect to C: resolve failed"). System32 always has bsdtar on
// Windows 10 1803+; if SystemRoot is somehow unset, fall back to PATH lookup.
const tarExe =
  process.platform === "win32" && process.env.SystemRoot
    ? resolve(process.env.SystemRoot, "System32", "tar.exe")
    : "tar";

/**
 * Read-only prefetch cache baked into CI images by `scripts/prefetch-deps.ts`
 * (run by the `prefetch` tool of ci-images/spec.ts at image-bake time). When set, downloads check
 * here first and copy on hit instead of hitting the network.
 *
 * Layout:
 *   <prefetchDir>/by-url/<sha256(url)[:32]>   raw downloaded bytes (any URL)
 *   <prefetchDir>/extracted/<basename(dest)>/ pre-extracted prebuilt trees
 *                                             (stamps inside: `stampPrebuilt`)
 *
 * Both are content-addressed — a dep version bump changes the URL/identity, so
 * stale prefetch entries are simply not found and the build falls through to
 * the network. No image rebuild needed when versions change; the baked cache
 * just becomes a partial hit until the image is next refreshed.
 *
 * Resolved from `BUN_BUILD_PREFETCH_DIR` if set, else the platform's
 * well-known bake path. The fallback is what makes this robust on CI: getting
 * an env var from image-bake time into a Buildkite job's shell crosses
 * systemd / non-login-shell / agent-hook boundaries that vary per platform,
 * whereas "look at the path bootstrap writes to" doesn't.
 */
export const prefetchDir: string | undefined = (() => {
  const env = process.env.BUN_BUILD_PREFETCH_DIR;
  if (env) return env;
  // Where a CI image's bake put them.
  const wellKnown = process.platform === "win32" ? locations.prefetch.windows : locations.prefetch.linux;
  return existsSync(wellKnown) ? wellKnown : undefined;
})();

/**
 * Path under `<dir>/by-url/` for a given download URL. The optional `dir`
 * lets the warm-cache producer (prefetch-deps.ts) compute the same key
 * without relying on the module-level env snapshot above.
 */
export function prefetchPathForUrl(url: string, dir = prefetchDir): string | undefined {
  if (dir === undefined) return undefined;
  const key = createHash("sha256").update(url).digest("hex").slice(0, 32);
  return resolve(dir, "by-url", key);
}

/**
 * If `prefetchDir/extracted/<basename(dest)>/` has the stamps asked for,
 * copy that tree to `dest` and return true. Used by fetchPrebuilt to
 * skip download+extract entirely when the image has the right version baked.
 *
 * Recursive copy (not symlink) so the per-build cacheDir stays self-contained
 * and writable; the prefetch tree may be read-only.
 */
async function tryPrefetchExtracted(dest: string, identity: string, sha256: string | undefined): Promise<boolean> {
  if (prefetchDir === undefined) return false;
  const src = resolve(prefetchDir, "extracted", basename(dest));
  if (!prebuiltIsCurrent(src, identity, sha256)) return false;
  console.log(`using prefetch cache: ${src}`);
  // Stage-then-rename so an interrupted copy doesn't leave a stamped-but-
  // incomplete tree at dest (same publish discipline as fetchPrebuilt).
  const staging = `${dest}.${process.pid}.prefetch`;
  await rm(staging, { recursive: true, force: true });
  await mkdir(resolve(dest, ".."), { recursive: true });
  try {
    await cp(src, staging, { recursive: true });
    // cp preserves source modes, and bootstrap chmod's the prefetch dir
    // read-only. Restore u+w on the copy so a future version bump can
    // `rm -rf dest` (force only suppresses ENOENT, not EACCES on a 555 dir).
    await chmodRecursiveWritable(staging);
    await rm(dest, { recursive: true, force: true });
    await rename(staging, dest);
  } finally {
    // Best-effort: staging may still have 555 dirs if chmod failed partway.
    await chmodRecursiveWritable(staging).catch(() => {});
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
  return true;
}

async function chmodRecursiveWritable(root: string): Promise<void> {
  // lstat: cp copies symlinks as-is; following them would ENOENT on a
  // dangling link or recurse outside staging via a dir symlink.
  const st = await lstat(root);
  if (st.isSymbolicLink()) return;
  await chmod(root, st.mode | 0o200);
  if (!st.isDirectory()) return;
  for (const e of await readdir(root)) await chmodRecursiveWritable(resolve(root, e));
}

/** Retry schedule for one download. Sizing rationale: "Retry behavior" above. */
export interface RetryPolicy {
  /** Total tries, including the first. */
  attempts: number;
  /** Delay before try number `attempt` (2..attempts). */
  backoffMs(attempt: number): number;
}

export const downloadRetry: RetryPolicy = {
  attempts: 10,
  backoffMs: attempt => Math.min(1000 * 2 ** (attempt - 1), 30_000),
};

export class HttpStatusError extends BuildError {
  readonly status: number;

  constructor(url: string, { status, statusText }: Response) {
    super(`HTTP ${status} ${statusText} for ${url}`);
    this.status = status;
  }
}

/**
 * Download a URL to a file with retry. Atomic: temp file → rename on success.
 *
 * Checks `prefetchDir/by-url/` first — on a CI image with a warm prefetch
 * cache the network is never touched for matching URLs.
 *
 * @param retry Tests pass a schedule with no backoff to drive the full
 *   attempt count without sleeping through it.
 */
export async function downloadWithRetry(
  url: string,
  dest: string,
  retry: RetryPolicy = downloadRetry,
  /** What the file must hash to (lowercase hex). Other bytes never land at `dest`. */
  sha256?: string,
): Promise<void> {
  const prefetched = prefetchPathForUrl(url);
  if (prefetched !== undefined && existsSync(prefetched)) {
    await mkdir(resolve(dest, ".."), { recursive: true });
    // Same temp-then-rename atomicity as the network path below — an
    // interrupted copy must not leave a partial file claiming to be complete.
    const tmp = `${dest}.${process.pid}.partial`;
    await copyFile(prefetched, tmp);
    if (sha256 === undefined || sha256OfFile(tmp) === sha256) {
      console.log(`using prefetch cache: ${prefetched}`);
      await rename(tmp, dest);
      return;
    }
    // The cache is keyed by URL: it has the old bytes of a file that was published and pinned again since the bake.
    console.log(`ignoring ${prefetched}: its sha256 is not ${sha256}`);
    await rm(tmp, { force: true });
  }

  const maxAttempts = retry.attempts;
  let lastError: unknown;
  let permanent = false;

  for (let attempt = 1; attempt <= maxAttempts && !permanent; attempt++) {
    if (attempt > 1) {
      const backoffMs = retry.backoffMs(attempt);
      console.log(`retry ${attempt}/${maxAttempts} in ${backoffMs}ms (${describeError(lastError)})`);
      await new Promise(r => setTimeout(r, backoffMs));
    }

    const tmpPath = `${dest}.${process.pid}.partial`;
    try {
      const res = await fetch(url, { headers: { "User-Agent": "bun-build-system" } });
      if (!res.ok || res.body === null) {
        lastError = new HttpStatusError(url, res);
        // 4xx is deterministic (bad URL, missing artifact) and won't succeed
        // on retry, except 408/429, which are the server asking for exactly
        // that. Loop on those, 5xx, and network errors.
        permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
        continue;
      }

      // Cast: DOM ReadableStream vs node:stream/web ReadableStream — same
      // shape at runtime, different TS lib declarations.
      await pipeline(Readable.fromWeb(res.body as unknown as NodeWebReadable), createWriteStream(tmpPath));
      if (sha256 !== undefined) {
        const actual = sha256OfFile(tmpPath);
        if (actual !== sha256) {
          permanent = true;
          throw new BuildError(`${url}: sha256 is ${actual}, expected ${sha256}`, {
            hint: "The server sent something other than the pinned file. Find out why before changing the pin",
          });
        }
      }
      await rename(tmpPath, dest);
      return;
    } catch (err) {
      lastError = err;
      // Swallow cleanup errors: on Windows, AV/indexer can briefly lock the
      // partial; a failed unlink must not abort the retry loop. Next attempt's
      // createWriteStream truncates anyway.
      await rm(tmpPath, { force: true }).catch(() => {});
    }
  }

  // 4xx or a wrong sha256: throw that error directly — wrapping it in "after N attempts"
  // is misleading (we only made one), and callers (prefetch-deps.ts) need to
  // distinguish 404 from transient failures.
  if (permanent) throw lastError;

  throw new BuildError(`Failed to download after ${maxAttempts} attempts: ${url}`, {
    cause: lastError,
    hint: "Check network connectivity, or place the file manually at the destination path",
  });
}

/** Lowercase hex. Read in pieces: a WebKit tarball can be over a gigabyte (and see "Streaming to disk" above). */
export function sha256OfFile(file: string): string {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1 << 20);
  const descriptor = openSync(file, "r");
  try {
    for (let read; (read = readSync(descriptor, buffer, 0, buffer.length, null)) > 0;) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(descriptor);
  }
  return hash.digest("hex");
}

/** Throws unless `file`'s sha256 is `expected` (lowercase hex). */
export function checkSha256(file: string, expected: string): void {
  const actual = sha256OfFile(file);
  if (actual !== expected) throw new BuildError(`${basename(file)}: sha256 is ${actual}, expected ${expected}`);
}

/**
 * The sha256 of what `sha256sum` prints for the files under `root`, sorted by path. Modes are left out: Windows has
 * none. The `update-<name>.yml` workflows compute the same with `find`, `sort` and `sha256sum`.
 */
export function sha256OfTree(root: string): string {
  const files = (directory: string): string[] =>
    readdirSync(resolve(root, directory), { withFileTypes: true }).flatMap(entry => {
      const path = directory + entry.name;
      // A line break could spell out the lines of other files, and the rest is not unpacked the same everywhere.
      assert(/^[ -[\]-~]+$/.test(path), `${JSON.stringify(path)} has a backslash or what is not printable ASCII in it`);
      if (entry.isDirectory()) return files(`${path}/`);
      assert(entry.isFile(), `${path} is neither a file nor a directory`);
      return path;
    });
  const hash = createHash("sha256");
  for (const path of files("").sort()) hash.update(`${sha256OfFile(resolve(root, path))}  ${path}\n`);
  return hash.digest("hex");
}

export function githubArchiveUrl(repo: string, commit: string): string {
  return `https://github.com/${repo}/archive/${commit}.tar.gz`;
}

/**
 * Replaces `dest` by what the archive of a commit holds. If that is not the pinned files, the archive is deleted: its
 * cache is shared with checkouts that do not check. GitHub makes the archive when it is asked for one and does not
 * promise the same bytes each time, so the pin is of the files (`sha256OfTree`).
 */
export async function unpackGithubArchive(tarball: string, dest: string, sha256: string): Promise<void> {
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  await extractTarGz(tarball, dest);
  try {
    const actual = sha256OfTree(dest);
    assert(actual === sha256, `${basename(tarball)}: the sha256 of its files is ${actual}, expected ${sha256}`, {
      hint: "If you changed the commit, that is its pin. If not, find out why before changing the pin",
    });
  } catch (error) {
    await rm(tarball, { force: true });
    throw error;
  }
}

/**
 * The sha256 that `sums` has for `url`. `sums` is a file in the format of `sha256sum`, whose names are the ends of
 * URLs (`<release tag>/<asset>`).
 */
export function pinnedSha256(sums: string, url: string): string | undefined {
  for (const line of readFileSync(sums, "utf8").split("\n")) {
    const match = /^([0-9a-f]{64})  (\S+)\r?$/.exec(line);
    if (match !== null && url.endsWith(`/${match[2]}`)) return match[1];
  }
  return undefined;
}

/**
 * `.identity` says what the tree is, `.sha256` which pin its tarball was checked against. Two files, because checkouts
 * share the cache: one that has no pin for this identity has to take a checked tree as it is, not replace it.
 */
export async function stampPrebuilt(tree: string, identity: string, sha256: string | undefined): Promise<void> {
  // The tarball may have brought one: it does not get to vouch for itself.
  await rm(resolve(tree, ".sha256"), { recursive: true, force: true });
  if (sha256 !== undefined) await writeFile(resolve(tree, ".sha256"), sha256 + "\n");
  await writeFile(resolve(tree, ".identity"), identity + "\n");
}

export function prebuiltIsCurrent(tree: string, identity: string, sha256: string | undefined): boolean {
  const holds = (stamp: string, value: string) =>
    existsSync(resolve(tree, stamp)) && readFileSync(resolve(tree, stamp), "utf8").trim() === value;
  return holds(".identity", identity) && (sha256 === undefined || holds(".sha256", sha256));
}

/**
 * Extract a .tar.gz archive with mtime normalization.
 *
 * `--strip-components=1` removes the top-level dir (github archives always
 * have one: `<repo>-<commit>/`).
 *
 * `-m` sets extracted mtimes to NOW instead of the archive's stored mtimes.
 * The build tells a changed file by its mtime and size, and two archives can
 * store the same ones for different bytes.
 *
 * @param stripComponents How many top-level dirs to strip. 1 for github
 *   archives. 0 for tarballs that are already flat (e.g. prebuilt WebKit
 *   has `bun-webkit/` that the caller wants to keep for a rename step).
 */
export async function extractTarGz(tarball: string, dest: string, stripComponents = 1): Promise<void> {
  const args = ["-xzmf", tarball, "-C", dest];
  if (stripComponents > 0) args.push(`--strip-components=${stripComponents}`);

  const result = spawnSync(tarExe, args, {
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8",
  });

  if (result.error) {
    throw new BuildError(`Failed to spawn tar`, {
      hint: "Is `tar` in your PATH? (macOS/linux ship it; Windows 10+ ships bsdtar as tar.exe)",
      cause: result.error,
    });
  }
  if (result.status !== 0) {
    throw new BuildError(`tar extraction failed (exit ${result.status}): ${result.stderr}`, { file: tarball });
  }

  const entries = await readdir(dest);
  assert(entries.length > 0, `tar extracted nothing from ${tarball}`, { hint: "Tarball may be corrupt" });
}

/**
 * Extract a .zip archive with mtime normalization.
 *
 * Tries `unzip` first (most systems), falls back to `tar` (bsdtar — what
 * Windows 10+ ships as tar.exe — handles .zip).
 *
 * `-DD` (unzip) / `-m` (tar) for the same mtime-fix as extractTarGz.
 *
 * Does NOT strip top-level dir — zip layouts vary, caller handles hoisting.
 */
export async function extractZip(zipPath: string, dest: string): Promise<void> {
  // unzip -o: overwrite, -DD: don't restore timestamps, -d: destination.
  const unzipResult = spawnSync("unzip", ["-o", "-DD", "-d", dest, zipPath], {
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8",
  });
  if (unzipResult.status === 0) return;

  // bsdtar auto-detects .zip. -m: don't preserve mtimes.
  const tarResult = spawnSync(tarExe, ["-xmf", zipPath, "-C", dest], {
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8",
  });
  if (tarResult.status === 0) return;

  throw new BuildError(
    `Failed to extract zip (tried unzip and tar):\n` +
      `  unzip: ${unzipResult.error?.message ?? `exit ${unzipResult.status}: ${unzipResult.stderr}`}\n` +
      `  tar: ${tarResult.error?.message ?? `exit ${tarResult.status}: ${tarResult.stderr}`}`,
    { file: zipPath, hint: "Install unzip: apt install unzip / brew install unzip" },
  );
}

/**
 * A missing prebuilt tarball is a bad pin, not a network blip. The
 * `autobuild-preview-pr-*` WebKit tags are the sharp edge: GitHub deletes the
 * preview release when the PR merges or closes, so every build 404s at once.
 * Say so, and say which line to edit.
 */
function prebuiltDownloadError(name: string, url: string, cause: unknown): Error {
  const message = cause instanceof Error ? cause.message : String(cause);
  // 404 only: a 403/429 is GitHub rate-limiting us, not a deleted release.
  const missing = cause instanceof HttpStatusError && cause.status === 404;
  if (name === "WebKit" && missing && url.includes("/autobuild-preview-pr-")) {
    return new BuildError(`WebKit preview release is gone: ${message}`, {
      cause,
      file: "scripts/build/deps/webkit.ts",
      hint:
        "WEBKIT_VERSION points at an `autobuild-preview-pr-*` tag. Those releases only exist " +
        "while the WebKit PR is open — this one has merged, closed, or been re-tagged. Set " +
        "WEBKIT_VERSION in scripts/build/deps/webkit.ts to the merged main sha (see " +
        "https://github.com/oven-sh/WebKit/releases).",
    });
  }
  if (missing) {
    return new BuildError(`Prebuilt ${name} is not published at that URL: ${message}`, {
      cause,
      hint: `Check the version pin for '${name}' in scripts/build/deps/.`,
    });
  }
  return cause instanceof Error ? cause : new BuildError(message);
}

/**
 * Fetch a prebuilt tarball: download + extract + write identity stamp.
 *
 * Generic mechanism for the `{ kind: "prebuilt" }` Source variant. Download a
 * tarball with pre-compiled libraries, extract to `dest/`, write `.identity`
 * stamp. On next fetch, if stamp matches, skip download.
 *
 * Tarball layout assumption: single top-level directory. We extract to a
 * staging dir, hoist the single child into `dest/`. Matches GitHub release
 * asset conventions (WebKit's `bun-webkit/`, future deps' similar layouts).
 * If a tarball has multiple top-level entries, the whole staging dir becomes
 * `dest/` (no hoist).
 *
 * @param identity Written to `dest/.identity`. Changing it triggers re-download.
 * @param sha256 What the tarball must hash to. It is not unpacked otherwise. A
 *   tree that was not checked against it is fetched again.
 * @param rmPaths Paths (relative to `dest/`) to delete after extraction.
 *   Used to remove conflicting headers (WebKit's unicode/, nodejs's openssl/).
 *   Deleted via fs.rm — no shell, cross-platform.
 */
export async function fetchPrebuilt(
  name: string,
  url: string,
  dest: string,
  identity: string,
  sha256: string | undefined,
  rmPaths: string[] = [],
): Promise<void> {
  const stampPath = resolve(dest, ".identity");

  // ─── Short-circuit: already at this identity? ───
  if (prebuiltIsCurrent(dest, identity, sha256)) {
    return;
  }
  if (existsSync(stampPath)) {
    const existing = readFileSync(stampPath, "utf8").trim();
    console.log(
      existing === identity
        ? `not checked against the pinned sha256, re-fetching`
        : `identity changed (was ${existing.slice(0, 16)}, now ${identity.slice(0, 16)}), re-fetching`,
    );
  }

  // ─── Prefetch cache: pre-extracted tree with matching identity? ───
  if (await tryPrefetchExtracted(dest, identity, sha256)) return;

  console.log(`fetching ${url}${sha256 === undefined ? " (no pinned sha256 to check it against)" : ""}`);
  const started = performance.now();

  // Process-unique temp paths so concurrent builds (shared cacheDir across
  // checkouts) can't stomp each other's download/extraction.
  const suffix = `.${process.pid}.${Date.now().toString(36)}`;

  // ─── Download ───
  const destParent = resolve(dest, "..");
  await mkdir(destParent, { recursive: true });
  const tarballPath = `${dest}${suffix}.tar.gz`;
  try {
    await downloadWithRetry(url, tarballPath, downloadRetry, sha256);
  } catch (err) {
    throw prebuiltDownloadError(name, url, err);
  }

  // ─── Extract ───
  // Extract to a private staging dir, then hoist. We don't extract directly
  // into dest/ because the tarball's top-level dir name is unpredictable
  // (e.g. `bun-webkit/` vs `libfoo-1.2.3/`).
  const stagingDir = `${dest}${suffix}.staging`;
  await mkdir(stagingDir, { recursive: true });

  try {
    // stripComponents=0: keep top-level dir for hoisting.
    await extractTarGz(tarballPath, stagingDir, 0);
    await rm(tarballPath, { force: true });

    // Hoist: if single top-level dir, promote its contents to dest.
    // If multiple entries (unusual), the staging dir becomes dest.
    const entries = await readdir(stagingDir);
    assert(entries.length > 0, `tarball extracted nothing`, { file: url });
    const hoistFrom = entries.length === 1 ? resolve(stagingDir, entries[0]!) : stagingDir;

    // ─── Post-extract cleanup + stamp (inside staging) ───
    // Done BEFORE publish so the rename below is the single step that makes
    // a complete, stamped tree visible at dest.
    for (const p of rmPaths) {
      await rm(resolve(hoistFrom, p), { recursive: true, force: true });
    }
    await stampPrebuilt(hoistFrom, identity, sha256);

    // ─── Publish ───
    // Directory rename can't overwrite on any platform, so rm first. If a
    // concurrent fetch won the race, our rename fails — treat a matching
    // stamp at dest as success.
    try {
      await rm(dest, { recursive: true, force: true });
      await rename(hoistFrom, dest);
    } catch (err) {
      if (prebuiltIsCurrent(dest, identity, sha256)) {
        console.log(`up to date (concurrent fetch won)`);
        return;
      }
      throw err;
    }

    console.log(`extracted to ${dest} (${formatElapsed(performance.now() - started)})`);
  } finally {
    await rm(stagingDir, { recursive: true, force: true });
    await rm(tarballPath, { force: true });
  }
}
