/**
 * Fetch CLI — the single entry point the build invokes for all downloads.
 *
 * Rules reference this file via `cfg.bun <this-file> <kind> <args...>`.
 * This is BUILD-time code, not CONFIGURE-time. The
 * configure-time modules (source.ts, deps/*.ts) emit edges that call
 * into here but don't execute any of it themselves.
 *
 * ## Adding a new fetch kind
 *
 * 1. Write the implementation below (or in download.ts if shared).
 * 2. Add a `case` in main() that parses argv and calls it.
 * 3. Reference `fetchCliPath` in the rule command.
 *
 * ## Args format
 *
 *   argv: [bun, fetch-cli.ts, <kind>, ...kind-specific-positional-args]
 *
 * Positional, not flags — these commands are only invoked by the build with
 * args we control, never by humans. Named flags would be YAGNI.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { downloadWithRetry, fetchPrebuilt, githubArchiveUrl, pinnedSha256, unpackGithubArchive } from "./download.ts";
import { BuildError, assert } from "./error.ts";
import { isRunning, writeIfChanged } from "./fs.ts";
import { unquote } from "./shell.ts";
import { formatElapsed } from "./tty.ts";

/**
 * Absolute path to this file. Rules use this in their command strings.
 *
 * This is a stable way for library modules to build the command
 * without knowing where fetch-cli.ts lives — import this constant and
 * use it in `command: "${cfg.bun} ${fetchCliPath} <kind> ..."`.
 */
export const fetchCliPath: string = import.meta.filename;

// ───────────────────────────────────────────────────────────────────────────
// Dispatch
// ───────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const [, , kind, ...args] = process.argv;

  switch (kind) {
    case "dep": {
      // fetch-cli.ts dep <name> <repo> <commit> <sha256> <dest> <cache> [...patches]
      const [name, repo, commit, sha256, dest, cache, ...patches] = args;
      assert(name !== undefined && repo !== undefined && commit !== undefined, "dep: missing name/repo/commit");
      assert(sha256 !== undefined && dest !== undefined && cache !== undefined, "dep: missing sha256/dest/cache");
      return fetchDep(name, repo, commit, sha256, dest, cache, patches);
    }

    case "check-undefined": {
      // fetch-cli.ts check-undefined <name> <nm> <rspfile> <stamp> <symbols>
      // <rspfile> is the edge's response file (one object per line);
      // <symbols> is comma-separated. Writes <stamp> when no object has an
      // undefined reference to any of the symbols. See
      // DirectBuild.forbidUndefined in source.ts.
      const [name, nm, rspfile, stamp, symbols] = args;
      assert(
        name !== undefined && nm !== undefined && rspfile !== undefined && stamp !== undefined && symbols !== undefined,
        "check-undefined: missing name/nm/rspfile/stamp/symbols",
      );
      return checkUndefined(name, nm, rspfile, stamp, symbols.split(","));
    }

    case "check-defined": {
      // fetch-cli.ts check-defined <name> <lib> <stamp> <symbols>
      // <symbols> is comma-separated. Writes <stamp> when <lib> names every
      // one of them. See Provides.requireDefined in source.ts.
      const [name, lib, stamp, symbols] = args;
      assert(
        name !== undefined && lib !== undefined && stamp !== undefined && symbols !== undefined,
        "check-defined: missing name/lib/stamp/symbols",
      );
      return checkDefined(name, lib, stamp, symbols.split(","));
    }

    case "prebuilt": {
      // fetch-cli.ts prebuilt <name> <url> <dest> <identity> <pin> [...rm_paths]
      // <pin> is the download's sha256, the file that lists it, or `-` for none.
      const [name, url, dest, identity, sums, ...rmPaths] = args;
      assert(
        name !== undefined && url !== undefined && dest !== undefined && identity !== undefined && sums !== undefined,
        "prebuilt: missing name/url/dest/identity/pin",
      );
      if (/^[0-9a-f]{64}$/.test(sums)) return fetchPrebuilt(name, url, dest, identity, sums, rmPaths);
      // A job that builds `codegen` alone reads the engine's code generators and nothing else of WebKit's tarball. A
      // release has them as an asset of its own. An older one does not, and then it is the tarball after all.
      if (name === "WebKit" && process.env.BUN_WEBKIT_GENERATORS_ONLY === "1") {
        const generators = new URL("bun-webkit-aot-sources.tar.gz", url).href;
        const fetchGenerators = (sha256?: string) =>
          fetchPrebuilt(name, generators, dest, `${identity}-generators-only`, sha256, rmPaths);
        if (sums !== "-") {
          const sha256 = pinnedSha256(sums, generators);
          if (sha256 !== undefined) return fetchGenerators(sha256);
        } else {
          try {
            return await fetchGenerators();
          } catch (error) {
            if (!(error instanceof BuildError)) throw error;
            console.log(`${generators} could not be fetched, fetching ${url}`);
          }
        }
      }
      if (sums === "-") return fetchPrebuilt(name, url, dest, identity, undefined, rmPaths);
      const sha256 = pinnedSha256(sums, url);
      assert(sha256 !== undefined, `No sha256 is pinned for ${url}`, {
        file: sums,
        hint: `After a change of version, run \`bun run pin-${name.toLowerCase()}\`. If the pins are current, the release has no such file`,
      });
      return fetchPrebuilt(name, url, dest, identity, sha256, rmPaths);
    }

    case undefined:
    case "--help":
    case "-h":
      process.stderr.write(USAGE);
      process.exit(1);
      break;

    default:
      throw new BuildError(`Unknown fetch kind: ${kind}`, { hint: USAGE });
  }
}

const USAGE = `\
Usage: bun fetch-cli.ts <kind> <args...>

Kinds:
  dep             <name> <repo> <commit> <sha256> <dest> <cache> [...patches]
  prebuilt        <name> <url> <dest> <identity> <pin> [...rm_paths]
  check-undefined <name> <nm> <rspfile> <stamp> <symbol,...>

This is invoked by build rules. You shouldn't need to call it
directly — build a --target instead.
`;

// ───────────────────────────────────────────────────────────────────────────
// check-undefined: no object of a dep may still reference the given symbols
// ───────────────────────────────────────────────────────────────────────────

/**
 * `llvm-nm -A` prints one `<object>: <value> <type> <name>` line per symbol,
 * with a blank value and type U (w or v when weak) for an undefined one, in
 * the same shape for ELF, COFF, Mach-O and the bitcode objects of an LTO
 * build. Not `-u`: for Mach-O that switches to printing bare names, which
 * would match nothing here and pass the check without checking anything.
 */
const UNDEFINED_SYMBOL_LINE = /^(.*): +[Uwv] +(\S+)\s*$/;

/** Windows' command line tops out at 32K characters; keep each nm invocation well inside it. */
const NM_ARGV_BUDGET = 16_000;

function checkUndefined(name: string, nm: string, rspfile: string, stamp: string, symbols: string[]): void {
  const objects = readFileSync(rspfile, "utf8")
    .split("\n")
    .map(line => unquote(line.trim()))
    .filter(line => line.length > 0);
  assert(objects.length > 0, `check-undefined ${name}: ${rspfile} lists no objects`);

  // A Mach-O name carries a leading underscore, so one symbol list serves
  // every format by also matching with it removed.
  const forbidden = new Set(symbols);
  let undefinedSymbols = 0;
  const offenders: string[] = [];
  for (let start = 0; start < objects.length;) {
    let end = start;
    let length = 0;
    do {
      length += objects[end]!.length + 1;
      end++;
    } while (end < objects.length && length + objects[end]!.length < NM_ARGV_BUDGET);
    const result = spawnSync(nm, ["-A", ...objects.slice(start, end)], { encoding: "utf8", maxBuffer: 1 << 28 });
    if (result.error) throw new BuildError(`check-undefined ${name}: failed to run ${nm}`, { cause: result.error });
    if (result.status !== 0) throw new BuildError(`check-undefined ${name}: ${nm} failed:\n${result.stderr}`);
    for (const line of result.stdout.split("\n")) {
      const match = UNDEFINED_SYMBOL_LINE.exec(line);
      if (match === null) continue;
      undefinedSymbols++;
      const symbol = match[2]!;
      if (forbidden.has(symbol) || (symbol.startsWith("_") && forbidden.has(symbol.slice(1)))) {
        offenders.push(`  ${match[1]}: ${symbol}`);
      }
    }
    start = end;
  }

  // The objects of any dep call each other, libc and the OS, so parsing no
  // undefined symbols at all means nm's output is not in the shape parsed
  // above, and passing would be meaningless.
  assert(
    undefinedSymbols > 0,
    `check-undefined ${name}: no undefined symbols parsed from ${nm} output for ${objects.length} objects`,
  );
  if (offenders.length > 0) {
    throw new BuildError(`${name}: objects reference symbols its build forbids:\n${offenders.join("\n")}`, {
      hint: `The symbols are declared by forbidUndefined in scripts/build/deps/${name}.ts; the comment there says what the references have to go through instead.`,
    });
  }
  // An existing stamp keeps its mtime.
  writeIfChanged(stamp, "");
}

// ───────────────────────────────────────────────────────────────────────────
// check-defined: a prebuilt library has to name the given symbols
// ───────────────────────────────────────────────────────────────────────────

/**
 * An archive's index and the string table of each member, object or bitcode,
 * hold a name as plain bytes, so this needs no tool that may be missing. Only
 * the definition names these symbols: nothing in the library refers to them.
 */
function checkDefined(name: string, lib: string, stamp: string, symbols: string[]): void {
  const found = new Set<string>();
  const longest = Math.max(...symbols.map(symbol => symbol.length));
  const buffer = Buffer.allocUnsafe(64 << 20);
  const descriptor = openSync(lib, "r");
  try {
    // What is kept from one read to the next is a name that lies across the two.
    for (let kept = 0, read; (read = readSync(descriptor, buffer, kept, buffer.length - kept, null)) > 0;) {
      const bytes = buffer.subarray(0, kept + read);
      for (const symbol of symbols) if (bytes.includes(symbol)) found.add(symbol);
      kept = Math.min(longest - 1, bytes.length);
      buffer.copyWithin(0, bytes.length - kept, bytes.length);
    }
  } finally {
    closeSync(descriptor);
  }
  const missing = symbols.filter(symbol => !found.has(symbol));
  if (missing.length > 0) {
    throw new BuildError(
      `${name}: ${lib} was not compiled with what this build asks of it. It does not define ${missing.join(", ")}`,
      {
        hint: `requireDefined in scripts/build/deps/${name.toLowerCase()}.ts says which option each symbol stands for. Take a version of ${name} whose prebuilts are compiled with it, or compile ${name} here`,
      },
    );
  }
  // An existing stamp keeps its mtime.
  writeIfChanged(stamp, "");
}

// ───────────────────────────────────────────────────────────────────────────
// github-archive dep fetch: download tarball, extract, patch, stamp
// ───────────────────────────────────────────────────────────────────────────

/**
 * Fetch a github archive, extract, apply patches, write .ref stamp.
 *
 * Idempotent: if .ref exists and matches the computed identity, does
 * nothing, so a no-op fetch won't trigger downstream.
 *
 * Tarballs are cached in `cache/` keyed by URL sha256 — downloads are skipped
 * if the tarball already exists. Useful when re-extraction is needed after
 * a failed patch (you don't re-download).
 */
async function fetchDep(
  name: string,
  repo: string,
  commit: string,
  sha256: string,
  dest: string,
  cache: string,
  patches: string[],
): Promise<void> {
  const refPath = join(dest, ".ref");

  // Read patch contents (needed for identity + applying later).
  // If a listed patch doesn't exist, that's a bug in the dep definition.
  const patchContents: string[] = [];
  for (const patch of patches) {
    try {
      patchContents.push(await readFile(patch, "utf8"));
    } catch (cause) {
      throw new BuildError(`Patch file not found: ${patch}`, {
        hint: `Check the patches list in deps/${name}.ts`,
        cause,
      });
    }
  }

  const identity = computeSourceIdentity(commit, patchContents);

  // Short-circuit: already fetched at this identity?
  if (existsSync(refPath)) {
    const existing = readFileSync(refPath, "utf8").trim();
    if (existing === identity) {
      // No-op. Don't touch .ref.
      return;
    }
    // Identity mismatch. Blow it away.
    console.log(`source identity changed (was ${existing.slice(0, 8)}, now ${identity.slice(0, 8)})`);
  }

  console.log(`fetching ${repo}@${commit.slice(0, 8)}`);
  const started = performance.now();

  // ─── Download (with cache) ───
  const url = githubArchiveUrl(repo, commit);
  const urlHash = createHash("sha256").update(url).digest("hex").slice(0, 16);
  const tarballPath = join(cache, `${name}-${urlHash}.tar.gz`);

  await mkdir(cache, { recursive: true });

  if (!existsSync(tarballPath)) {
    await downloadWithRetry(url, tarballPath);
  }

  // ─── Extract, patch, stamp ───
  // Not in dest: cargo and editors read what is there, stamp or no stamp.
  const staging = `${dest}.${process.pid}.staging`;
  await removeAbandonedStaging(dest);
  // The build of another build directory can have got there first, and be compiling what it put there.
  const isFetched = () => existsSync(refPath) && readFileSync(refPath, "utf8").trim() === identity;
  try {
    await unpackGithubArchive(tarballPath, staging, sha256);
    patches.forEach((patch, i) => applyPatch(staging, patch, patchContents[i]!));
    await writeFile(join(staging, ".ref"), identity + "\n");
    if (isFetched()) return;
    await rm(dest, { recursive: true, force: true });
    await rename(staging, dest).catch(error => {
      if (!isFetched()) throw error;
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  console.log(`done → ${dest} (${formatElapsed(performance.now() - started)})`);
}

/** What a fetch that was killed left beside `dest`. */
async function removeAbandonedStaging(dest: string): Promise<void> {
  for (const entry of existsSync(dirname(dest)) ? readdirSync(dirname(dest)) : []) {
    const [, of, pid] = /^(.+)\.(\d+)\.staging$/.exec(entry) ?? [];
    if (of === basename(dest) && !isRunning(Number(pid))) {
      await rm(join(dirname(dest), entry), { recursive: true, force: true });
    }
  }
}

/**
 * Source identity: sha256(commit + patch_contents)[:16]. This is what goes
 * in the .ref stamp. Hashing patch CONTENTS (not paths) means editing a
 * patch invalidates the source without a commit bump.
 *
 * CRLF→LF normalized before hashing: git autocrlf may have converted
 * LF→CRLF on Windows checkout. Without normalization, the same patch
 * would produce different identities across platforms, triggering
 * spurious re-fetches (and worse: `git apply` rejects CRLF patches as
 * corrupt, so the re-fetch would fail). The normalized content is also
 * what applyPatch() pipes to git — one read, one normalization, used
 * for both hashing and applying.
 *
 * Exported so source.ts can compute the same identity at configure time
 * (for the preemptive-delete-on-mismatch check).
 */
export function computeSourceIdentity(commit: string, patchContents: string[]): string {
  const h = createHash("sha256");
  h.update(commit);
  for (const content of patchContents) {
    h.update("\0"); // Separator so patch concatenation can't produce collisions.
    h.update(normalizeLf(content));
  }
  return h.digest("hex").slice(0, 16);
}

/** CRLF→LF. Used for patch content before hashing and `git apply`. */
function normalizeLf(s: string): string {
  return s.replace(/\r\n/g, "\n");
}

/**
 * Apply a patch via `git apply` over stdin.
 *
 * Normalizes CRLF→LF (same as the identity hash — see computeSourceIdentity)
 * so a CRLF-mangled checkout still applies cleanly. --no-index: dest/ is
 * not a git repo. --ignore-whitespace / --ignore-space-change: patches are
 * authored against upstream which may have different trailing whitespace.
 */
function applyPatch(dest: string, patchPath: string, patchBody: string): void {
  const result = spawnSync("git", ["apply", "--ignore-whitespace", "--ignore-space-change", "--no-index", "-"], {
    cwd: dest,
    input: normalizeLf(patchBody),
    stdio: ["pipe", "ignore", "pipe"],
    encoding: "utf8",
  });

  if (result.error) {
    throw new BuildError(`Failed to spawn git apply`, { cause: result.error });
  }

  if (result.status !== 0) {
    // If the patch was already applied, the source dir must have been
    // partially fetched, which means .ref shouldn't exist, which means
    // we should have rm'd the dir. A "cleanly" error here = logic bug.
    throw new BuildError(`Patch failed: ${result.stderr}`, {
      file: patchPath,
      hint: "The patch may be out of date with the pinned commit",
    });
  }
}

// Only run if this file is the entry point (not imported as a module).
// fetch-cli.ts is ALSO imported by source.ts to get fetchCliPath —
// that import should NOT execute main(). No top-level await: it would mark
// this module HasTLA and force every importer (and the {config,webkit,flags,
// source} cycle) onto the async-evaluation path for code that's dead on
// import anyway.
if (process.argv[1] === import.meta.filename) {
  main().catch(err => {
    // Format BuildError nicely; rethrow anything else to bun's default
    // uncaught handler (gets a stack trace, which is what you want for bugs).
    if (err instanceof BuildError) {
      process.stderr.write(err.format());
      process.exit(1);
    }
    throw err;
  });
}
