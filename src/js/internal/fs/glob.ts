// Port of Node.js lib/internal/fs/glob.js (v26.12.1):
//   https://github.com/nodejs/node/blob/v26.12.1/lib/internal/fs/glob.js
// backed by a vendored copy of minimatch (Node's deps/minimatch/index.js, ISC license):
//   https://github.com/nodejs/node/blob/50c35fea9e64d50ab3bb5f359e8523de89d6c798/deps/minimatch/index.js
// embedded below lazyMinimatch(); the vendored block is third-party and not edited but for types — the port above it follows bun's style.
//
// This is not backed by Bun.Glob: the vendored test-fs-glob.mjs (448 cases)
// exercises minimatch-specific semantics — withFileTypes Dirents, the
// exclude-array matching rules, symlink-walking and dotfile rules — that
// Bun.Glob.scan does not implement (328/448 fail with the Bun.Glob-backed
// version on main). Replace this with Bun.Glob once those gaps are closed
// natively.
const {
  validateObject,
  validateString,
  validateBoolean,
  validateArray,
  validateInteger,
} = require("internal/validators");
const { join, resolve, relative, basename, dirname, isAbsolute, parse, sep } = require("node:path");
const { kEmptyObject, optionOf } = require("internal/shared");

const isWindows = process.platform === "win32";
const isMacOS = process.platform === "darwin";

// node:fs and node:fs/promises cannot be required at module scope:
// node:fs/promises requires this module at its top level.

type Dirent = $Node.Dirent;
type Stats = $Node.Stats;
/** One part of a pattern between two slashes: a name, what a name has to match, or `GLOBSTAR`. */
type PatternPart = string | RegExp | symbol;

interface GlobOptions {
  cwd?: string | URL;
  exclude?: string[] | ((entry: Dirent | string) => boolean);
  followSymlinks?: boolean;
  maxDepth?: number;
  withFileTypes?: boolean;
}

function compareDirentName(a: Dirent, b: Dirent) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}
function identity<T>(v: T) {
  return v;
}
function identityOfStats({ dev, ino }: Stats) {
  return `${dev}:${ino}`;
}
function nullOnReject() {
  return null;
}
function emptyArrayOnReject(): Dirent[] {
  return [];
}
function excludeNothing(_path: string) {
  return false;
}
function makeMatchersExclude(matchers: Minimatch[]) {
  return function isExcludedByMatchers(value: string) {
    for (const matcher of matchers) {
      if (matcher.match(value)) return true;
    }
    return false;
  };
}
function statForFileTypes(cache: Cache, root: string, path: string) {
  return cache.statSync(isAbsolute(path) ? path : join(root, path));
}

const kStats = Symbol("stats");
let _DirentFromStats: (new (name: string, stats: Stats, path: string) => Dirent) | undefined;
function lazyDirentFromStats() {
  if (_DirentFromStats === undefined) {
    const { Dirent } = require("node:fs");
    class DirentFromStats extends Dirent {
      declare [kStats]: Stats;
      constructor(name: string, stats: Stats, path: string) {
        super(name, null!, path);
        this[kStats] = stats;
      }
    }
    for (const key of [
      "isBlockDevice",
      "isCharacterDevice",
      "isDirectory",
      "isFIFO",
      "isFile",
      "isSocket",
      "isSymbolicLink",
    ] as const) {
      DirentFromStats.prototype[key] = function (this: DirentFromStats) {
        return this[kStats][key]();
      };
    }
    _DirentFromStats = DirentFromStats;
  }
  return _DirentFromStats;
}

function toPathIfFileURL(url: string | URL | null | undefined): string | null | undefined {
  if (url == null || typeof url === "string") {
    return url;
  }
  return require("internal/url").toPathIfFileURL(url);
}

async function getDirent(path: string) {
  let stat: Stats;
  try {
    stat = await require("node:fs/promises").lstat(path);
  } catch {
    return null;
  }
  const DirentFromStats = lazyDirentFromStats();
  return new DirentFromStats(basename(path), stat, dirname(path));
}

function sortDirents(dirents: Dirent[]) {
  return dirents.sort(compareDirentName);
}

function getDirentSync(path: string) {
  let stat: Stats;
  try {
    stat = require("node:fs").lstatSync(path);
  } catch {
    return null;
  }
  const DirentFromStats = lazyDirentFromStats();
  return new DirentFromStats(basename(path), stat, dirname(path));
}

function validateStringArrayOrFunction(value: unknown, name: string) {
  if ($isArray(value)) {
    for (let i = 0; i < value.length; ++i) {
      if (typeof value[i] !== "string") {
        throw $ERR_INVALID_ARG_TYPE(`${name}[${i}]`, "string", value[i]);
      }
    }
    return;
  }
  if (typeof value !== "function") {
    throw $ERR_INVALID_ARG_TYPE(name, ["string[]", "function"], value);
  }
}

function validateStringArray(value: string[], name: string) {
  validateArray(value, name);
  for (let i = 0; i < value.length; ++i) {
    validateString(value[i], `${name}[${i}]`);
  }
}

function createMatcher(pattern: string, options: MinimatchOptions = kEmptyObject): Minimatch {
  const opts: MinimatchOptions = {
    __proto__: null,
    nocase: isWindows || isMacOS,
    windowsPathsNoEscape: true,
    nonegate: true,
    nocomment: true,
    optimizationLevel: 2,
    platform: process.platform,
    nocaseMagicOnly: true,
    ...options,
  };
  return new (lazyMinimatch().Minimatch)(pattern, opts);
}

function cloneSet(values: Set<string>) {
  const cloned = new Set<string>();
  for (const value of values) {
    cloned.add(value);
  }
  return cloned;
}

function isOutsidePath(path: string) {
  return isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`);
}

function isStrictDescendant(path: string) {
  return path !== "" && !isOutsidePath(path);
}

function pathDepth(path: string) {
  if (path === "") {
    return 0;
  }
  if (isAbsolute(path)) {
    return Infinity;
  }
  return path.split(sep).length;
}

function ancestorAtDepth(path: string, relativePath: string) {
  let ancestor = path;
  if (relativePath !== "") {
    const depth = pathDepth(relativePath);
    for (let i = 0; i < depth; i++) {
      ancestor = dirname(ancestor);
    }
  }
  return ancestor;
}

function caseSensitiveRelative(path: string, otherPath: string) {
  const pathRoot = parse(path).root;
  const otherPathRoot = parse(otherPath).root;
  if (pathRoot.toLowerCase() !== otherPathRoot.toLowerCase()) {
    return otherPath;
  }
  const pathTail = path.slice(pathRoot.length);
  const otherPathTail = otherPath.slice(otherPathRoot.length);
  const pathParts = pathTail === "" ? [] : pathTail.split(sep);
  const otherPathParts = otherPathTail === "" ? [] : otherPathTail.split(sep);
  let common = 0;
  while (common < pathParts.length && common < otherPathParts.length && pathParts[common] === otherPathParts[common]) {
    common++;
  }
  const parts: string[] = [];
  for (let i = common; i < pathParts.length; i++) {
    parts.push("..");
  }
  for (let i = common; i < otherPathParts.length; i++) {
    parts.push(otherPathParts[i]);
  }
  return parts.join(sep);
}

class Cache {
  // One `Glob` walks with promises or without, so a table holds promises or values.
  #cache = new Map<string, Set<string>>();
  #statsCache = new Map<string, Dirent | null | Promise<Dirent | null>>();
  #followStatsCache = new Map<string, Stats | null | Promise<Stats | null>>();
  #identityCache = new Map<string, string | null | Promise<string | null>>();
  #identityRealpathCache = new Map<string, string | null | Promise<string | null>>();
  #readdirCache = new Map<string, Dirent[] | Promise<Dirent[]>>();
  #realpathCache = new Map<string, string | null | Promise<string | null>>();

  stat(path: string) {
    const cached = this.#statsCache.get(path);
    if (cached) {
      return cached;
    }
    const promise = getDirent(path);
    this.#statsCache.set(path, promise);
    return promise;
  }
  statSync(path: string) {
    const cached = this.#statsCache.get(path);
    // Do not return a promise from a sync function.
    if (cached && !(cached instanceof Promise)) {
      return cached;
    }
    const val = getDirentSync(path);
    this.#statsCache.set(path, val);
    return val;
  }
  followStat(path: string) {
    const cached = this.#followStatsCache.get(path);
    if (cached) {
      return cached;
    }
    const promise = require("node:fs/promises").stat(path).then(identity, nullOnReject);
    this.#followStatsCache.set(path, promise);
    return promise;
  }
  followStatSync(path: string) {
    const cached = this.#followStatsCache.get(path);
    if (cached && !(cached instanceof Promise)) {
      return cached;
    }
    let val: Stats | null;
    try {
      val = require("node:fs").statSync(path);
    } catch {
      val = null;
    }
    this.#followStatsCache.set(path, val);
    return val;
  }
  identity(path: string) {
    const cached = this.#identityCache.get(path);
    if (cached) {
      return cached;
    }
    const promise = require("node:fs/promises").lstat(path).then(identityOfStats, nullOnReject);
    this.#identityCache.set(path, promise);
    return promise;
  }
  identitySync(path: string) {
    const cached = this.#identityCache.get(path);
    if (cached && !(cached instanceof Promise)) {
      return cached;
    }
    let val: string | null;
    try {
      val = identityOfStats(require("node:fs").lstatSync(path));
    } catch {
      val = null;
    }
    this.#identityCache.set(path, val);
    return val;
  }
  identityRealpath(path: string) {
    const cached = this.#identityRealpathCache.get(path);
    if (cached) {
      return cached;
    }
    const promise = require("node:fs/promises").realpath(path).then(identity, nullOnReject);
    this.#identityRealpathCache.set(path, promise);
    return promise;
  }
  identityRealpathSync(path: string) {
    const cached = this.#identityRealpathCache.get(path);
    if (cached && !(cached instanceof Promise)) {
      return cached;
    }
    let val: string | null;
    try {
      val = require("node:fs").realpathSync.native(path);
    } catch {
      val = null;
    }
    this.#identityRealpathCache.set(path, val);
    return val;
  }
  realpath(path: string) {
    const cached = this.#realpathCache.get(path);
    if (cached) {
      return cached;
    }
    const promise = require("node:fs/promises").realpath(path).then(identity, nullOnReject);
    this.#realpathCache.set(path, promise);
    return promise;
  }
  realpathSync(path: string) {
    const cached = this.#realpathCache.get(path);
    if (cached && !(cached instanceof Promise)) {
      return cached;
    }
    let val: string | null;
    try {
      val = require("node:fs").realpathSync(path);
    } catch {
      val = null;
    }
    this.#realpathCache.set(path, val);
    return val;
  }
  addToStatCache(path: string, val: Dirent) {
    this.#statsCache.set(path, val);
  }
  async readdir(path: string) {
    const cached = this.#readdirCache.get(path);
    if (cached) {
      return cached;
    }
    const promise = require("node:fs/promises").readdir(path, { __proto__: null, withFileTypes: true }).then(
      // The traversal bookkeeping (the seen-cache and the "**/.." queueing)
      // is sensitive to the order directory entries are visited in; some
      // orders make it drop results (reproducible in node itself by feeding
      // it the same order). Sort entries so traversal is deterministic and
      // matches the orders the upstream algorithm is known to handle.
      sortDirents,
      emptyArrayOnReject,
    );
    this.#readdirCache.set(path, promise);
    return promise;
  }
  readdirSync(path: string) {
    const cached = this.#readdirCache.get(path);
    if (cached) {
      return cached as Dirent[];
    }
    let val: Dirent[];
    try {
      // Sorted for deterministic traversal; see the comment in readdir().
      val = sortDirents(require("node:fs").readdirSync(path, { __proto__: null, withFileTypes: true }));
    } catch {
      val = [];
    }
    this.#readdirCache.set(path, val);
    return val;
  }
  add(path: string, pattern: Pattern) {
    let cache = this.#cache.get(path);
    if (!cache) {
      cache = new Set();
      this.#cache.set(path, cache);
    }
    const originalSize = cache.size;
    for (const index of pattern.indexes) {
      cache.add(pattern.cacheKey(index));
    }
    return cache.size !== originalSize + pattern.indexes.size;
  }
  seen(path: string, pattern: Pattern, index: number) {
    return this.#cache.get(path)?.has(pattern.cacheKey(index));
  }
}

interface RelativeCandidate {
  __proto__: null;
  pathFromRoot: string;
  caseVariantRoot?: string;
  differentPath?: string;
}

class DepthLimiter {
  #root: string;
  #maxDepth: number;
  #cache: Cache;
  #relativeCache = new Map<string, string | Promise<string>>();

  constructor(root: string, maxDepth: number, cache: Cache) {
    this.#root = resolve(root);
    this.#maxDepth = maxDepth;
    this.#cache = cache;
  }

  #relativeCandidate(path: string): RelativeCandidate {
    const fullpath = resolve(this.#root, path);
    const pathFromRoot = relative(this.#root, fullpath);
    if (isWindows && !isOutsidePath(pathFromRoot)) {
      return {
        __proto__: null,
        pathFromRoot,
        caseVariantRoot: ancestorAtDepth(fullpath, pathFromRoot),
        differentPath: caseSensitiveRelative(this.#root, fullpath),
      };
    }
    if (isMacOS && !isAbsolute(pathFromRoot) && isOutsidePath(pathFromRoot)) {
      const foldedPathFromRoot = relative(this.#root.toLowerCase(), fullpath.toLowerCase());
      if (!isOutsidePath(foldedPathFromRoot)) {
        return {
          __proto__: null,
          pathFromRoot: foldedPathFromRoot,
          caseVariantRoot: ancestorAtDepth(fullpath, foldedPathFromRoot),
          differentPath: pathFromRoot,
        };
      }
    }
    return { __proto__: null, pathFromRoot };
  }

  #isSamePath(path: string, otherPath: string) {
    if (path === otherPath) {
      return true;
    }
    if (isWindows) {
      const realPath = this.#cache.identityRealpathSync(path);
      return realPath !== null && realPath === this.#cache.identityRealpathSync(otherPath);
    }
    const identity = this.#cache.identitySync(path);
    return identity !== null && identity === this.#cache.identitySync(otherPath);
  }

  async #isSamePathAsync(path: string, otherPath: string) {
    if (path === otherPath) {
      return true;
    }
    if (isWindows) {
      const realPath = await this.#cache.identityRealpath(path);
      return realPath !== null && realPath === (await this.#cache.identityRealpath(otherPath));
    }
    const identity = await this.#cache.identity(path);
    return identity !== null && identity === (await this.#cache.identity(otherPath));
  }

  #relativeFromRoot(path: string) {
    const cached = this.#relativeCache.get(path);
    if (cached !== undefined && !(cached instanceof Promise)) {
      return cached;
    }
    const candidate = this.#relativeCandidate(path);
    const relativePath =
      candidate.caseVariantRoot === undefined || this.#isSamePath(this.#root, candidate.caseVariantRoot)
        ? candidate.pathFromRoot
        : candidate.differentPath!;
    this.#relativeCache.set(path, relativePath);
    return relativePath;
  }

  #relativeFromRootAsync(path: string) {
    const cached = this.#relativeCache.get(path);
    if (cached !== undefined) {
      return cached;
    }
    const candidate = this.#relativeCandidate(path);
    if (candidate.caseVariantRoot === undefined) {
      this.#relativeCache.set(path, candidate.pathFromRoot);
      return candidate.pathFromRoot;
    }
    const promise = this.#isSamePathAsync(this.#root, candidate.caseVariantRoot).then(isSamePath =>
      isSamePath ? candidate.pathFromRoot : candidate.differentPath!,
    );
    this.#relativeCache.set(path, promise);
    return promise;
  }

  #ancestorCandidate(path: string) {
    const fullpath = resolve(this.#root, path);
    const rootFromPath = relative(fullpath, this.#root);
    if (isStrictDescendant(rootFromPath)) {
      return { __proto__: null, fullpath, needsIdentity: isWindows };
    }
    if (isMacOS) {
      const foldedRootFromPath = relative(fullpath.toLowerCase(), this.#root.toLowerCase());
      if (isStrictDescendant(foldedRootFromPath)) {
        return { __proto__: null, fullpath, needsIdentity: true };
      }
    }
    return null;
  }

  #isAncestorOfRoot(path: string) {
    const candidate = this.#ancestorCandidate(path);
    if (candidate === null) {
      return false;
    }
    if (!candidate.needsIdentity) {
      return true;
    }
    const realRoot = this.#cache.identityRealpathSync(this.#root);
    const realFullpath = this.#cache.identityRealpathSync(candidate.fullpath);
    if (realRoot === null || realFullpath === null) {
      return false;
    }
    const realRootFromPath = isWindows
      ? caseSensitiveRelative(realFullpath, realRoot)
      : relative(realFullpath, realRoot);
    return isStrictDescendant(realRootFromPath);
  }

  async #isAncestorOfRootAsync(path: string) {
    const candidate = this.#ancestorCandidate(path);
    if (candidate === null) {
      return false;
    }
    if (!candidate.needsIdentity) {
      return true;
    }
    const realRoot = await this.#cache.identityRealpath(this.#root);
    const realFullpath = await this.#cache.identityRealpath(candidate.fullpath);
    if (realRoot === null || realFullpath === null) {
      return false;
    }
    const realRootFromPath = isWindows
      ? caseSensitiveRelative(realFullpath, realRoot)
      : relative(realFullpath, realRoot);
    return isStrictDescendant(realRootFromPath);
  }

  includes(path: string) {
    return pathDepth(this.#relativeFromRoot(path)) <= this.#maxDepth;
  }

  async includesAsync(path: string) {
    return pathDepth(await this.#relativeFromRootAsync(path)) <= this.#maxDepth;
  }

  canTraverse(path: string, isAbsolutePattern: boolean) {
    return (
      (isAbsolutePattern && this.#isAncestorOfRoot(path)) || pathDepth(this.#relativeFromRoot(path)) < this.#maxDepth
    );
  }

  async canTraverseAsync(path: string, isAbsolutePattern: boolean) {
    return (
      (isAbsolutePattern && (await this.#isAncestorOfRootAsync(path))) ||
      pathDepth(await this.#relativeFromRootAsync(path)) < this.#maxDepth
    );
  }
}

function createDepthLimiter(root: string, maxDepth: number | undefined, cache: Cache) {
  if (maxDepth == null || maxDepth === Infinity) {
    return null;
  }
  validateInteger(maxDepth, "options.maxDepth", 0);
  return new DepthLimiter(root, maxDepth, cache);
}

class Pattern {
  #pattern: PatternPart[];
  #globStrings: string[];
  indexes: Set<number>;
  symlinks: Set<number>;
  realpaths: Set<string>;
  last: number;
  isAbsolute: boolean;

  constructor(
    pattern: PatternPart[],
    globStrings: string[],
    indexes: Set<number>,
    symlinks: Set<number>,
    isAbsolute: boolean,
    realpaths = new Set<string>(),
  ) {
    this.#pattern = pattern;
    this.#globStrings = globStrings;
    this.indexes = indexes;
    this.symlinks = symlinks;
    this.isAbsolute = isAbsolute;
    this.realpaths = realpaths;
    this.last = pattern.length - 1;
  }

  isLast(isDirectory: boolean) {
    return (
      this.indexes.has(this.last) ||
      (this.at(-1) === "" && isDirectory && this.indexes.has(this.last - 1) && this.at(-2) === lazyMinimatch().GLOBSTAR)
    );
  }
  isFirst() {
    return this.indexes.has(0);
  }
  get hasSeenSymlinks() {
    for (const i of this.indexes) {
      if (!this.symlinks.has(i)) return true;
    }
    return false;
  }
  at(index: number) {
    return this.#pattern.at(index);
  }
  child(indexes: Set<number>, symlinks = new Set<number>(), realpaths = this.realpaths) {
    return new Pattern(this.#pattern, this.#globStrings, indexes, symlinks, this.isAbsolute, realpaths);
  }
  test(index: number, path: string) {
    if (index > this.#pattern.length) {
      return false;
    }
    const pattern = this.#pattern[index];
    if (pattern === lazyMinimatch().GLOBSTAR) {
      return true;
    }
    if (typeof pattern === "string") {
      return pattern === path;
    }
    if (typeof (pattern as RegExp)?.test === "function") {
      return (pattern as RegExp).test(path);
    }
    return false;
  }

  cacheKey(index: number) {
    let key = "";
    for (let i = index; i < this.#globStrings.length; i++) {
      key += this.#globStrings[i];
      if (i !== this.#globStrings.length - 1) {
        key += "/";
      }
    }
    return key;
  }
}

class ResultSet extends Set<string> {
  #root = ".";
  #isExcluded: (path: string) => boolean = excludeNothing;

  setup(root: string, isExcludedFn: (path: string) => boolean) {
    this.#root = root;
    this.#isExcluded = isExcludedFn;
  }

  add(value: string): any {
    if (this.#isExcluded(resolve(this.#root, value))) {
      return false;
    }
    super.add(value);
    return true;
  }
}

class Glob {
  #root: string;
  #exclude: ((entry: Dirent | string) => boolean) | undefined;
  #cache = new Cache();
  #results = new ResultSet();
  #queue: Array<{ __proto__: null; path: string; patterns: Pattern[] }> = [];
  #subpatterns = new Map<string, Pattern[]>();
  #patterns: Pattern[];
  #withFileTypes: boolean;
  #followSymlinks = false;
  #depthLimiter: DepthLimiter | null;
  #isExcluded: (path: string) => boolean = excludeNothing;
  matchers: Minimatch[];
  constructor(pattern: string | string[], options: GlobOptions = kEmptyObject) {
    validateObject(options, "options");
    const { exclude, cwd, followSymlinks, withFileTypes } = options;
    this.#root = toPathIfFileURL(cwd) ?? process.cwd();
    if (followSymlinks != null) {
      validateBoolean(followSymlinks, "options.followSymlinks");
      this.#followSymlinks = followSymlinks;
    }
    this.#depthLimiter = createDepthLimiter(this.#root, optionOf(options, "maxDepth"), this.#cache);
    this.#withFileTypes = !!withFileTypes;
    if (exclude != null) {
      validateStringArrayOrFunction(exclude, "options.exclude");
      if ($isArray(exclude)) {
        // Convert the path part of exclude patterns to absolute paths for
        // consistent comparison before instantiating matchers.
        const matchers: Minimatch[] = [];
        for (const pat of exclude) {
          matchers.push(createMatcher(resolve(this.#root, pat), { nocaseMagicOnly: false }));
        }
        this.#isExcluded = makeMatchersExclude(matchers);
        this.#results.setup(this.#root, this.#isExcluded);
      } else {
        this.#exclude = exclude;
      }
    }
    let patterns: string[];
    if (typeof pattern === "object") {
      validateStringArray(pattern, "patterns");
      patterns = pattern;
    } else {
      validateString(pattern, "patterns");
      patterns = [pattern];
    }
    this.matchers = [];
    this.#patterns = [];
    for (const pat of patterns) {
      const matcher = createMatcher(pat);
      this.matchers.push(matcher);
      for (let i = 0; i < matcher.set.length; i++) {
        this.#patterns.push(
          new Pattern(
            matcher.set[i],
            matcher.globParts[i],
            new Set<number>().add(0),
            new Set<number>(),
            isAbsolute(matcher.globParts[i].join(sep)),
          ),
        );
      }
    }
  }

  #addResult(path: string) {
    return (this.#depthLimiter === null || this.#depthLimiter.includes(path)) && this.#results.add(path);
  }

  async #addResultAsync(path: string) {
    return (await this.#depthLimiter!.includesAsync(path)) && this.#results.add(path);
  }

  #canTraverse(path: string, pattern: Pattern) {
    return this.#depthLimiter === null || this.#depthLimiter.canTraverse(path, pattern.isAbsolute);
  }

  globSync() {
    this.#queue.push({ __proto__: null, path: ".", patterns: this.#patterns });
    while (this.#queue.length > 0) {
      const item = this.#queue.pop()!;
      for (let i = 0; i < item.patterns.length; i++) {
        this.#addSubpatterns(item.path, item.patterns[i]);
      }
      for (const [path, patterns] of this.#subpatterns) {
        this.#queue.push({ __proto__: null, path, patterns });
      }
      this.#subpatterns.clear();
    }
    return Array.from<string, Dirent | string | null>(
      this.#results,
      this.#withFileTypes ? statForFileTypes.bind(null, this.#cache, this.#root) : undefined!,
    );
  }
  #isDirectorySync(path: string, stat: Dirent | null, pattern: Pattern) {
    if (stat?.isDirectory()) {
      return true;
    }
    if (!stat?.isSymbolicLink()) {
      return false;
    }
    if (this.#followSymlinks) {
      return !!this.#cache.followStatSync(path)?.isDirectory();
    }
    return pattern.hasSeenSymlinks;
  }
  async #isDirectory(path: string, stat: Dirent | null, pattern: Pattern) {
    if (stat?.isDirectory()) {
      return true;
    }
    if (!stat?.isSymbolicLink()) {
      return false;
    }
    if (this.#followSymlinks) {
      return !!(await this.#cache.followStat(path))?.isDirectory();
    }
    return pattern.hasSeenSymlinks;
  }
  #nextRealpathsSync(path: string, isDirectory: boolean, pattern: Pattern) {
    if (!this.#followSymlinks || !isDirectory) {
      return pattern.realpaths;
    }
    const real = this.#cache.realpathSync(path);
    if (real === null) {
      return pattern.realpaths;
    }
    const realpaths = cloneSet(pattern.realpaths);
    realpaths.add(real);
    return realpaths;
  }
  async #nextRealpaths(path: string, isDirectory: boolean, pattern: Pattern) {
    if (!this.#followSymlinks || !isDirectory) {
      return pattern.realpaths;
    }
    const real = await this.#cache.realpath(path);
    if (real === null) {
      return pattern.realpaths;
    }
    const realpaths = cloneSet(pattern.realpaths);
    realpaths.add(real);
    return realpaths;
  }
  async #isCyclic(path: string, isDirectory: boolean, pattern: Pattern) {
    if (!this.#followSymlinks || !isDirectory) {
      return false;
    }
    const real = await this.#cache.realpath(path);
    return real !== null && pattern.realpaths.has(real);
  }
  #isCyclicSync(path: string, isDirectory: boolean, pattern: Pattern) {
    if (!this.#followSymlinks || !isDirectory) {
      return false;
    }
    const real = this.#cache.realpathSync(path);
    return real !== null && pattern.realpaths.has(real);
  }
  #addSubpattern(path: string, pattern: Pattern) {
    if (this.#isExcluded(path)) {
      return;
    }
    const fullpath = resolve(this.#root, path);

    // If path is a directory, add trailing slash and test patterns again.
    if (this.#isExcluded(`${fullpath}/`) && this.#cache.statSync(fullpath)!.isDirectory()) {
      return;
    }

    if (this.#exclude) {
      if (this.#withFileTypes) {
        // Key by absolute path: the stat cache is populated with entry
        // fullpaths, and a relative lstat would resolve against
        // process.cwd() instead of options.cwd (upstream passes `path`
        // here, which silently skips the exclude callback when cwd
        // differs).
        const stat = this.#cache.statSync(fullpath);
        if (stat !== null) {
          if (this.#exclude(stat)) {
            return;
          }
        }
      } else if (this.#exclude(path)) {
        return;
      }
    }
    if (!this.#subpatterns.has(path)) {
      this.#subpatterns.set(path, [pattern]);
    } else {
      this.#subpatterns.get(path)!.push(pattern);
    }
  }
  #addSubpatterns(path: string, pattern: Pattern) {
    const seen = this.#cache.add(path, pattern);
    if (seen) {
      return;
    }
    const fullpath = resolve(this.#root, path);
    const stat = this.#cache.statSync(fullpath);
    const last = pattern.last;
    const isDirectory = this.#isDirectorySync(fullpath, stat, pattern);
    const isLast = pattern.isLast(isDirectory);
    const isFirst = pattern.isFirst();

    if (this.#isExcluded(fullpath)) {
      return;
    }
    if (isFirst && isWindows && typeof pattern.at(0) === "string" && (pattern.at(0) as string).endsWith(":")) {
      // Absolute path, go to root
      this.#addSubpattern(`${pattern.at(0) as string}\\`, pattern.child(new Set<number>().add(1)));
      return;
    }
    if (isFirst && pattern.at(0) === "") {
      // Absolute path, go to root
      this.#addSubpattern("/", pattern.child(new Set<number>().add(1)));
      return;
    }
    if (isFirst && pattern.at(0) === "..") {
      // Start with .., go to parent
      this.#addSubpattern("../", pattern.child(new Set<number>().add(1)));
      return;
    }
    if (isFirst && pattern.at(0) === ".") {
      // Start with ., proceed
      this.#addSubpattern(".", pattern.child(new Set<number>().add(1)));
      return;
    }

    if (isLast && typeof pattern.at(-1) === "string") {
      // Add result if it exists
      const p = pattern.at(-1);
      const stat = this.#cache.statSync(join(fullpath, p));
      if (stat && (p || isDirectory)) {
        this.#addResult(join(path, p));
      }
      if (pattern.indexes.size === 1 && pattern.indexes.has(last)) {
        return;
      }
    } else if (
      isLast &&
      pattern.at(-1) === lazyMinimatch().GLOBSTAR &&
      (path !== "." || pattern.at(0) === "." || (last === 0 && stat))
    ) {
      // If pattern ends with **, add to results
      // if path is ".", add it only if pattern starts with "." or pattern is exactly "**"
      this.#addResult(path);
    }

    if (!isDirectory || !this.#canTraverse(path, pattern) || this.#isCyclicSync(fullpath, isDirectory, pattern)) {
      return;
    }

    const nextRealpaths = this.#nextRealpathsSync(fullpath, isDirectory, pattern);

    let children: Dirent[];
    const firstPattern = pattern.indexes.size === 1 && pattern.at(pattern.indexes.values().next().value!);
    if (typeof firstPattern === "string") {
      const stat = this.#cache.statSync(join(fullpath, firstPattern));
      if (stat) {
        setDirentName(stat, firstPattern);
        children = [stat];
      } else {
        return;
      }
    } else {
      children = this.#cache.readdirSync(fullpath);
    }

    for (let i = 0; i < children.length; i++) {
      const entry = children[i];
      const entryPath = join(path, entry.name);
      const entryFullpath = join(fullpath, entry.name);
      this.#cache.addToStatCache(entryFullpath, entry);
      const entryIsDirectory =
        entry.isDirectory() ||
        (this.#followSymlinks && entry.isSymbolicLink() && !!this.#cache.followStatSync(entryFullpath)?.isDirectory());

      const subPatterns = new Set<number>();
      const nSymlinks = new Set<number>();
      for (const index of pattern.indexes) {
        // For each child, check potential patterns
        const current = pattern.at(index);
        const nextIndex = index + 1;
        const next = pattern.at(nextIndex);
        const fromSymlink = !this.#followSymlinks && pattern.symlinks.has(index);

        if (current === lazyMinimatch().GLOBSTAR) {
          const isDot = entry.name[0] === ".";
          const nextMatches = pattern.test(nextIndex, entry.name);

          let nextNonGlobIndex = nextIndex;
          while (pattern.at(nextNonGlobIndex) === lazyMinimatch().GLOBSTAR) {
            nextNonGlobIndex++;
          }

          const matchesDot = isDot && pattern.test(nextNonGlobIndex, entry.name);

          if ((isDot && !matchesDot) || (this.#exclude && this.#exclude(this.#withFileTypes ? entry : entry.name))) {
            continue;
          }
          if (!fromSymlink && entryIsDirectory) {
            // If directory, add ** to its potential patterns
            subPatterns.add(index);
          } else if (!fromSymlink && index === last) {
            // If ** is last, add to results
            this.#addResult(entryPath);
          }

          // Any pattern after ** is also a potential pattern
          // so we can already test it here
          if (nextMatches && nextIndex === last && !isLast) {
            // If next pattern is the last one, add to results
            this.#addResult(entryPath);
          } else if (nextMatches && entryIsDirectory) {
            // Pattern matched, meaning two patterns forward
            // are also potential patterns
            // e.g **/b/c when entry is a/b - add c to potential patterns
            subPatterns.add(index + 2);
          }
          if ((nextMatches || pattern.at(0) === ".") && entryIsDirectory && !fromSymlink) {
            // If pattern after ** matches, or pattern starts with "."
            // and entry is a directory, add to potential patterns
            subPatterns.add(nextIndex);
          }

          if (!this.#followSymlinks && entry.isSymbolicLink()) {
            nSymlinks.add(index);
          }

          if (next === ".." && entryIsDirectory) {
            // In case pattern is "**/..",
            // both parent and current directory should be added to the queue
            // if this is the last pattern, add to results instead
            const parent = join(path, "..");
            if (nextIndex < last) {
              if (!this.#subpatterns.has(path) && !this.#cache.seen(path, pattern, nextIndex + 1)) {
                this.#subpatterns.set(path, [pattern.child(new Set<number>().add(nextIndex + 1))]);
              }
              if (!this.#subpatterns.has(parent) && !this.#cache.seen(parent, pattern, nextIndex + 1)) {
                this.#subpatterns.set(parent, [pattern.child(new Set<number>().add(nextIndex + 1))]);
              }
            } else {
              if (!this.#cache.seen(path, pattern, nextIndex)) {
                this.#cache.add(path, pattern.child(new Set<number>().add(nextIndex)));
                this.#addResult(path);
              }
              if (!this.#cache.seen(path, pattern, nextIndex) || !this.#cache.seen(parent, pattern, nextIndex)) {
                this.#cache.add(parent, pattern.child(new Set<number>().add(nextIndex)));
                this.#addResult(parent);
              }
            }
          }
        }
        if (typeof current === "string") {
          if (pattern.test(index, entry.name) && index !== last) {
            // If current pattern matches entry name
            // the next pattern is a potential pattern
            subPatterns.add(nextIndex);
          } else if (current === "." && pattern.test(nextIndex, entry.name)) {
            // If current pattern is ".", proceed to test next pattern
            if (nextIndex === last) {
              this.#addResult(entryPath);
            } else {
              subPatterns.add(nextIndex + 1);
            }
          }
        }
        if (typeof current === "object" && pattern.test(index, entry.name)) {
          // If current pattern is a regex that matches entry name (e.g *.js)
          // add next pattern to potential patterns, or to results if it's the last pattern
          if (index === last) {
            this.#addResult(entryPath);
          } else if (entryIsDirectory) {
            subPatterns.add(nextIndex);
          }
        }
      }
      if (subPatterns.size > 0) {
        // If there are potential patterns, add to queue
        this.#addSubpattern(entryPath, pattern.child(subPatterns, nSymlinks, nextRealpaths));
      }
    }
  }

  async *glob() {
    this.#queue.push({ __proto__: null, path: ".", patterns: this.#patterns });
    while (this.#queue.length > 0) {
      const item = this.#queue.pop()!;
      for (let i = 0; i < item.patterns.length; i++) {
        yield* this.#iterateSubpatterns(item.path, item.patterns[i]);
      }
      for (const [path, patterns] of this.#subpatterns) {
        this.#queue.push({ __proto__: null, path, patterns });
      }
      this.#subpatterns.clear();
    }
  }
  async *#iterateSubpatterns(path: string, pattern: Pattern): AsyncGenerator<Dirent | string | null, void, unknown> {
    const seen = this.#cache.add(path, pattern);
    if (seen) {
      return;
    }
    const fullpath = resolve(this.#root, path);
    const stat = await this.#cache.stat(fullpath);
    const last = pattern.last;
    const isDirectory = await this.#isDirectory(fullpath, stat, pattern);
    const isLast = pattern.isLast(isDirectory);
    const isFirst = pattern.isFirst();
    const finiteDepth = this.#depthLimiter !== null;

    if (this.#isExcluded(fullpath)) {
      return;
    }
    if (isFirst && isWindows && typeof pattern.at(0) === "string" && (pattern.at(0) as string).endsWith(":")) {
      // Absolute path, go to root
      this.#addSubpattern(`${pattern.at(0) as string}\\`, pattern.child(new Set<number>().add(1)));
      return;
    }
    if (isFirst && pattern.at(0) === "") {
      // Absolute path, go to root
      this.#addSubpattern("/", pattern.child(new Set<number>().add(1)));
      return;
    }
    if (isFirst && pattern.at(0) === "..") {
      // Start with .., go to parent
      this.#addSubpattern("../", pattern.child(new Set<number>().add(1)));
      return;
    }
    if (isFirst && pattern.at(0) === ".") {
      // Start with ., proceed
      this.#addSubpattern(".", pattern.child(new Set<number>().add(1)));
      return;
    }

    if (isLast && typeof pattern.at(-1) === "string") {
      // Add result if it exists
      const p = pattern.at(-1);
      const stat = await this.#cache.stat(join(fullpath, p));
      if (stat && (p || isDirectory)) {
        const result = join(path, p);
        if (!this.#results.has(result)) {
          if (!finiteDepth ? this.#results.add(result) : await this.#addResultAsync(result)) {
            yield this.#withFileTypes ? stat : result;
          }
        }
      }
      if (pattern.indexes.size === 1 && pattern.indexes.has(last)) {
        return;
      }
    } else if (
      isLast &&
      pattern.at(-1) === lazyMinimatch().GLOBSTAR &&
      (path !== "." || pattern.at(0) === "." || (last === 0 && stat))
    ) {
      // If pattern ends with **, add to results
      // if path is ".", add it only if pattern starts with "." or pattern is exactly "**"
      if (!this.#results.has(path)) {
        if (!finiteDepth ? this.#results.add(path) : await this.#addResultAsync(path)) {
          yield this.#withFileTypes ? stat : path;
        }
      }
    }

    if (
      !isDirectory ||
      (finiteDepth && !(await this.#depthLimiter!.canTraverseAsync(path, pattern.isAbsolute))) ||
      (await this.#isCyclic(fullpath, isDirectory, pattern))
    ) {
      return;
    }

    const nextRealpaths = await this.#nextRealpaths(fullpath, isDirectory, pattern);

    let children: Dirent[];
    const firstPattern = pattern.indexes.size === 1 && pattern.at(pattern.indexes.values().next().value!);
    if (typeof firstPattern === "string") {
      const stat = await this.#cache.stat(join(fullpath, firstPattern));
      if (stat) {
        setDirentName(stat, firstPattern);
        children = [stat];
      } else {
        return;
      }
    } else {
      children = await this.#cache.readdir(fullpath);
    }

    for (let i = 0; i < children.length; i++) {
      const entry = children[i];
      const entryPath = join(path, entry.name);
      const entryFullpath = join(fullpath, entry.name);
      this.#cache.addToStatCache(entryFullpath, entry);
      const entryIsDirectory =
        entry.isDirectory() ||
        (this.#followSymlinks &&
          entry.isSymbolicLink() &&
          !!(await this.#cache.followStat(entryFullpath))?.isDirectory());

      const subPatterns = new Set<number>();
      const nSymlinks = new Set<number>();
      for (const index of pattern.indexes) {
        // For each child, check potential patterns
        const current = pattern.at(index);
        const nextIndex = index + 1;
        const next = pattern.at(nextIndex);
        const fromSymlink = !this.#followSymlinks && pattern.symlinks.has(index);

        if (current === lazyMinimatch().GLOBSTAR) {
          const isDot = entry.name[0] === ".";
          const nextMatches = pattern.test(nextIndex, entry.name);

          let nextNonGlobIndex = nextIndex;
          while (pattern.at(nextNonGlobIndex) === lazyMinimatch().GLOBSTAR) {
            nextNonGlobIndex++;
          }

          const matchesDot = isDot && pattern.test(nextNonGlobIndex, entry.name);

          if ((isDot && !matchesDot) || (this.#exclude && this.#exclude(this.#withFileTypes ? entry : entry.name))) {
            continue;
          }
          if (!fromSymlink && entryIsDirectory) {
            // If directory, add ** to its potential patterns
            subPatterns.add(index);
          } else if (!fromSymlink && index === last) {
            // If ** is last, add to results
            if (
              !this.#results.has(entryPath) &&
              (!finiteDepth ? this.#results.add(entryPath) : await this.#addResultAsync(entryPath))
            ) {
              yield this.#withFileTypes ? entry : entryPath;
            }
          }

          // Any pattern after ** is also a potential pattern
          // so we can already test it here
          if (nextMatches && nextIndex === last && !isLast) {
            // If next pattern is the last one, add to results
            if (
              !this.#results.has(entryPath) &&
              (!finiteDepth ? this.#results.add(entryPath) : await this.#addResultAsync(entryPath))
            ) {
              yield this.#withFileTypes ? entry : entryPath;
            }
          } else if (nextMatches && entryIsDirectory) {
            // Pattern matched, meaning two patterns forward
            // are also potential patterns
            // e.g **/b/c when entry is a/b - add c to potential patterns
            subPatterns.add(index + 2);
          }
          if ((nextMatches || pattern.at(0) === ".") && entryIsDirectory && !fromSymlink) {
            // If pattern after ** matches, or pattern starts with "."
            // and entry is a directory, add to potential patterns
            subPatterns.add(nextIndex);
          }

          if (!this.#followSymlinks && entry.isSymbolicLink()) {
            nSymlinks.add(index);
          }

          if (next === ".." && entryIsDirectory) {
            // In case pattern is "**/..",
            // both parent and current directory should be added to the queue
            // if this is the last pattern, add to results instead
            const parent = join(path, "..");
            if (nextIndex < last) {
              if (!this.#subpatterns.has(path) && !this.#cache.seen(path, pattern, nextIndex + 1)) {
                this.#subpatterns.set(path, [pattern.child(new Set<number>().add(nextIndex + 1))]);
              }
              if (!this.#subpatterns.has(parent) && !this.#cache.seen(parent, pattern, nextIndex + 1)) {
                this.#subpatterns.set(parent, [pattern.child(new Set<number>().add(nextIndex + 1))]);
              }
            } else {
              if (!this.#cache.seen(path, pattern, nextIndex)) {
                this.#cache.add(path, pattern.child(new Set<number>().add(nextIndex)));
                if (!this.#results.has(path)) {
                  if (!finiteDepth ? this.#results.add(path) : await this.#addResultAsync(path)) {
                    yield this.#withFileTypes ? this.#cache.statSync(fullpath) : path;
                  }
                }
              }
              if (!this.#cache.seen(path, pattern, nextIndex) || !this.#cache.seen(parent, pattern, nextIndex)) {
                this.#cache.add(parent, pattern.child(new Set<number>().add(nextIndex)));
                if (!this.#results.has(parent)) {
                  if (!finiteDepth ? this.#results.add(parent) : await this.#addResultAsync(parent)) {
                    yield this.#withFileTypes ? this.#cache.statSync(join(this.#root, parent)) : parent;
                  }
                }
              }
            }
          }
        }
        if (typeof current === "string") {
          if (pattern.test(index, entry.name) && index !== last) {
            // If current pattern matches entry name
            // the next pattern is a potential pattern
            subPatterns.add(nextIndex);
          } else if (current === "." && pattern.test(nextIndex, entry.name)) {
            // If current pattern is ".", proceed to test next pattern
            if (nextIndex === last) {
              if (!this.#results.has(entryPath)) {
                if (!finiteDepth ? this.#results.add(entryPath) : await this.#addResultAsync(entryPath)) {
                  yield this.#withFileTypes ? entry : entryPath;
                }
              }
            } else {
              subPatterns.add(nextIndex + 1);
            }
          }
        }
        if (typeof current === "object" && pattern.test(index, entry.name)) {
          // If current pattern is a regex that matches entry name (e.g *.js)
          // add next pattern to potential patterns, or to results if it's the last pattern
          if (index === last) {
            if (!this.#results.has(entryPath)) {
              if (!finiteDepth ? this.#results.add(entryPath) : await this.#addResultAsync(entryPath)) {
                yield this.#withFileTypes ? entry : entryPath;
              }
            }
          } else if (entryIsDirectory) {
            subPatterns.add(nextIndex);
          }
        }
      }
      if (subPatterns.size > 0) {
        // If there are potential patterns, add to queue
        this.#addSubpattern(entryPath, pattern.child(subPatterns, nSymlinks, nextRealpaths));
      }
    }
  }
}

// `name` may not be writable on native Dirent instances.
function setDirentName(dirent: Dirent, name: string) {
  try {
    dirent.name = name;
  } catch {
    Object.defineProperty(dirent, "name", {
      value: name,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
}

function glob(pattern: string | string[], options?: GlobOptions) {
  return new Glob(pattern, options).glob();
}

function globSync(pattern: string | string[], options?: GlobOptions) {
  return new Glob(pattern, options).globSync();
}

export default { glob, globSync, Glob, createMatcher };

interface MinimatchOptions {
  __proto__?: null;
  nobrace?: boolean;
  nocomment?: boolean;
  nonegate?: boolean;
  debug?: boolean;
  noglobstar?: boolean;
  noext?: boolean;
  nonull?: boolean;
  windowsPathsNoEscape?: boolean;
  allowWindowsEscape?: boolean;
  partial?: boolean;
  dot?: boolean;
  nocase?: boolean;
  nocaseMagicOnly?: boolean;
  magicalBraces?: boolean;
  matchBase?: boolean;
  flipNegate?: boolean;
  preserveMultipleSlashes?: boolean;
  optimizationLevel?: number;
  platform?: string;
  windowsNoMagicRoot?: boolean;
  braceExpandMax?: number;
  maxGlobstarRecursion?: number;
  maxExtglobRecursion?: number;
}

interface BalancedMatchModule {
  balanced(
    a: string | RegExp,
    b: string | RegExp,
    str: string,
  ): { start: number; end: number; pre: string; body: string; post: string } | false | undefined;
  range(a: string, b: string, str: string): [number, number] | undefined;
}

interface BraceExpansionModule {
  EXPANSION_MAX: number;
  expand(str: string, options?: { max?: number }): string[];
}

type ParsedClass = [source: string, needsUnicodeFlag: boolean, consumed: number, hasMagic: boolean];

type MinimatchRegExp = RegExp & { _src?: string };
type MinimatchRegExpSource = [source: string, body: string, hasMagic: boolean, needsUnicodeFlag: boolean];

interface MinimatchAST {
  type: string | null;
  toMMPattern(): string | MinimatchRegExp;
}

interface MinimatchASTConstructor {
  new (type: string | null, parent?: MinimatchAST, options?: MinimatchOptions): MinimatchAST;
  fromGlob(pattern: string, options?: MinimatchOptions): MinimatchAST;
}

interface Minimatch {
  set: PatternPart[][];
  globParts: string[][];
  match(file: string, partial?: boolean): boolean;
}

interface MinimatchConstructor {
  new (pattern: string, options?: MinimatchOptions): Minimatch;
  defaults(options: MinimatchOptions): MinimatchConstructor;
}

interface MinimatchModule {
  minimatch: MinimatchFunction;
  sep: string;
  GLOBSTAR: symbol;
  filter(pattern: string, options?: MinimatchOptions): (path: string) => boolean;
  defaults(options: MinimatchOptions): MinimatchFunction;
  braceExpand(pattern: string, options?: MinimatchOptions): string[];
  makeRe(pattern: string, options?: MinimatchOptions): false | MinimatchRegExp;
  match(list: string[], pattern: string, options?: MinimatchOptions): string[];
  Minimatch: MinimatchConstructor;
  AST: MinimatchASTConstructor;
  escape(s: string, options?: MinimatchOptions): string;
  unescape(s: string, options?: MinimatchOptions): string;
}

interface MinimatchFunction extends Omit<MinimatchModule, "minimatch"> {
  (path: string, pattern: string, options?: MinimatchOptions): boolean;
}

let _minimatch: MinimatchModule | undefined;
// ─────────────────────────────────────────────────────────────────────────
// Vendored: Node.js deps/minimatch/index.js (v26.3.0, ISC license). The code is unmodified; the types are added.
//   https://github.com/nodejs/node/blob/50c35fea9e64d50ab3bb5f359e8523de89d6c798/deps/minimatch/index.js
// ─────────────────────────────────────────────────────────────────────────
function lazyMinimatch(): MinimatchModule {
  if (_minimatch) return _minimatch;
  const exports = {} as MinimatchModule;
  const module = { exports };
  // --- begin vendored minimatch (Node v26.3.0 deps/minimatch/index.js) ---
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __commonJS = <T extends object>(
    cb: Record<string, (exports: T, module: { exports: T }) => void>,
    mod?: { exports: T },
  ) =>
    function __require(): T {
      return (mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} as T }).exports, mod), mod.exports);
    };

  // node_modules/balanced-match/dist/commonjs/index.js
  var require_commonjs = __commonJS({
    "node_modules/balanced-match/dist/commonjs/index.js"(exports2: BalancedMatchModule) {
      "use strict";
      Object.defineProperty(exports2, "__esModule", { value: true });
      exports2.range = exports2.balanced = (void 0)!;
      var balanced = (a: string | RegExp, b: string | RegExp, str: string) => {
        const ma = a instanceof RegExp ? maybeMatch(a, str) : a;
        const mb = b instanceof RegExp ? maybeMatch(b, str) : b;
        const r = ma !== null && mb != null && (0, exports2.range)(ma, mb, str);
        return (
          r && {
            start: r[0],
            end: r[1],
            pre: str.slice(0, r[0]),
            body: str.slice(r[0] + ma.length, r[1]),
            post: str.slice(r[1] + mb.length),
          }
        );
      };
      exports2.balanced = balanced;
      var maybeMatch = (reg: RegExp, str: string) => {
        const m = str.match(reg);
        return m ? m[0] : null;
      };
      var range = (a: string, b: string, str: string): [number, number] | undefined => {
        let begs: number[],
          beg: number | undefined,
          left: number,
          right: number | undefined = void 0,
          result: [number, number] | undefined;
        let ai = str.indexOf(a);
        let bi = str.indexOf(b, ai + 1);
        let i = ai;
        if (ai >= 0 && bi > 0) {
          if (a === b) {
            return [ai, bi];
          }
          begs = [];
          left = str.length;
          while (i >= 0 && !result) {
            if (i === ai) {
              begs.push(i);
              ai = str.indexOf(a, i + 1);
            } else if (begs.length === 1) {
              const r = begs.pop();
              if (r !== void 0) result = [r, bi];
            } else {
              beg = begs.pop();
              if (beg !== void 0 && beg < left) {
                left = beg;
                right = bi;
              }
              bi = str.indexOf(b, i + 1);
            }
            i = ai < bi && ai >= 0 ? ai : bi;
          }
          if (begs.length && right !== void 0) {
            result = [left, right];
          }
        }
        return result;
      };
      exports2.range = range;
    },
  });

  // node_modules/brace-expansion/dist/commonjs/index.js
  var require_commonjs2 = __commonJS({
    "node_modules/brace-expansion/dist/commonjs/index.js"(exports2: BraceExpansionModule) {
      "use strict";
      Object.defineProperty(exports2, "__esModule", { value: true });
      exports2.EXPANSION_MAX = (void 0)!;
      exports2.expand = expand;
      var balanced_match_1 = require_commonjs();
      var escSlash = "\0SLASH" + Math.random() + "\0";
      var escOpen = "\0OPEN" + Math.random() + "\0";
      var escClose = "\0CLOSE" + Math.random() + "\0";
      var escComma = "\0COMMA" + Math.random() + "\0";
      var escPeriod = "\0PERIOD" + Math.random() + "\0";
      var escSlashPattern = new RegExp(escSlash, "g");
      var escOpenPattern = new RegExp(escOpen, "g");
      var escClosePattern = new RegExp(escClose, "g");
      var escCommaPattern = new RegExp(escComma, "g");
      var escPeriodPattern = new RegExp(escPeriod, "g");
      var slashPattern = /\\\\/g;
      var openPattern = /\\{/g;
      var closePattern = /\\}/g;
      var commaPattern = /\\,/g;
      var periodPattern = /\\\./g;
      exports2.EXPANSION_MAX = 1e5;
      function numeric(str: string) {
        return !isNaN(str as unknown as number) ? parseInt(str, 10) : str.charCodeAt(0);
      }
      function escapeBraces(str: string) {
        return str
          .replace(slashPattern, escSlash)
          .replace(openPattern, escOpen)
          .replace(closePattern, escClose)
          .replace(commaPattern, escComma)
          .replace(periodPattern, escPeriod);
      }
      function unescapeBraces(str: string) {
        return str
          .replace(escSlashPattern, "\\")
          .replace(escOpenPattern, "{")
          .replace(escClosePattern, "}")
          .replace(escCommaPattern, ",")
          .replace(escPeriodPattern, ".");
      }
      function parseCommaParts(str: string): string[] {
        if (!str) {
          return [""];
        }
        const parts: string[] = [];
        const m = (0, balanced_match_1.balanced)("{", "}", str);
        if (!m) {
          return str.split(",");
        }
        const { pre, body, post } = m;
        const p = pre.split(",");
        p[p.length - 1] += "{" + body + "}";
        const postParts = parseCommaParts(post);
        if (post.length) {
          p[p.length - 1] += postParts.shift();
          p.push(...postParts);
        }
        parts.push(...p);
        return parts;
      }
      function expand(str: string, options: { max?: number } = {}) {
        if (!str) {
          return [];
        }
        const { max = exports2.EXPANSION_MAX } = options;
        if (str.slice(0, 2) === "{}") {
          str = "\\{\\}" + str.slice(2);
        }
        return expand_(escapeBraces(str), max, true).map(unescapeBraces);
      }
      function embrace(str: string) {
        return "{" + str + "}";
      }
      function isPadded(el: string) {
        return /^-?0\d/.test(el);
      }
      function lte(i: number, y: number) {
        return i <= y;
      }
      function gte(i: number, y: number) {
        return i >= y;
      }
      function expand_(str: string, max: number, isTop: boolean): string[] {
        const expansions: string[] = [];
        const m = (0, balanced_match_1.balanced)("{", "}", str);
        if (!m) return [str];
        const pre = m.pre;
        const post = m.post.length ? expand_(m.post, max, false) : [""];
        if (m.pre.endsWith("$")) {
          for (let k = 0; k < post.length && k < max; k++) {
            const expansion = pre + "{" + m.body + "}" + post[k];
            expansions.push(expansion);
          }
        } else {
          const isNumericSequence = /^-?\d+\.\.-?\d+(?:\.\.-?\d+)?$/.test(m.body);
          const isAlphaSequence = /^[a-zA-Z]\.\.[a-zA-Z](?:\.\.-?\d+)?$/.test(m.body);
          const isSequence = isNumericSequence || isAlphaSequence;
          const isOptions = m.body.indexOf(",") >= 0;
          if (!isSequence && !isOptions) {
            const mPost = m.post;
            if (mPost.match(/,(?!,).*\}/)) {
              str = m.pre + "{" + m.body + escClose + mPost;
              return expand_(str, max, true);
            }
            return [str];
          }
          let n: string[];
          if (isSequence) {
            n = m.body.split(/\.\./);
          } else {
            n = parseCommaParts(m.body);
            const nLength = n.length;
            if (nLength === 1 && n[0] !== void 0) {
              n = expand_(n[0], max, false).map(embrace);
              if (n.length === 1) {
                return post.map(p => m.pre + n[0] + p);
              }
            }
          }
          let N: string[];
          if (isSequence && n[0] !== void 0 && n[1] !== void 0) {
            const x = numeric(n[0]);
            const y = numeric(n[1]);
            const width = Math.max(n[0].length, n[1].length);
            let incr = n.length === 3 && n[2] !== void 0 ? Math.max(Math.abs(numeric(n[2])), 1) : 1;
            let test = lte;
            const reverse = y < x;
            if (reverse) {
              incr *= -1;
              test = gte;
            }
            const pad = n.some(isPadded);
            N = [];
            for (let i = x; test(i, y); i += incr) {
              let c: string;
              if (isAlphaSequence) {
                c = String.fromCharCode(i);
                if (c === "\\") {
                  c = "";
                }
              } else {
                c = String(i);
                if (pad) {
                  const need = width - c.length;
                  if (need > 0) {
                    const z = new Array(need + 1).join("0");
                    if (i < 0) {
                      c = "-" + z + c.slice(1);
                    } else {
                      c = z + c;
                    }
                  }
                }
              }
              N.push(c);
            }
          } else {
            N = [];
            for (let j = 0; j < n.length; j++) {
              N.push(...expand_(n[j], max, false));
            }
          }
          for (let j = 0; j < N.length; j++) {
            for (let k = 0; k < post.length && expansions.length < max; k++) {
              const expansion = pre + N[j] + post[k];
              if (!isTop || isSequence || expansion) {
                expansions.push(expansion);
              }
            }
          }
        }
        return expansions;
      }
    },
  });

  // dist/commonjs/assert-valid-pattern.js
  var require_assert_valid_pattern = __commonJS({
    "dist/commonjs/assert-valid-pattern.js"(exports2: { assertValidPattern(pattern: unknown): void }) {
      "use strict";
      Object.defineProperty(exports2, "__esModule", { value: true });
      exports2.assertValidPattern = (void 0)!;
      var MAX_PATTERN_LENGTH = 1024 * 64;
      var assertValidPattern = (pattern: unknown) => {
        if (typeof pattern !== "string") {
          throw new TypeError("invalid pattern");
        }
        if (pattern.length > MAX_PATTERN_LENGTH) {
          throw new TypeError("pattern is too long");
        }
      };
      exports2.assertValidPattern = assertValidPattern;
    },
  });

  // dist/commonjs/brace-expressions.js
  var require_brace_expressions = __commonJS({
    "dist/commonjs/brace-expressions.js"(exports2: { parseClass(glob: string, position: number): ParsedClass }) {
      "use strict";
      Object.defineProperty(exports2, "__esModule", { value: true });
      exports2.parseClass = (void 0)!;
      var posixClasses: Record<string, [unicodeClass: string, needsUnicodeFlag: boolean, negated?: boolean]> = {
        "[:alnum:]": ["\\p{L}\\p{Nl}\\p{Nd}", true],
        "[:alpha:]": ["\\p{L}\\p{Nl}", true],
        "[:ascii:]": ["\\x00-\\x7f", false],
        "[:blank:]": ["\\p{Zs}\\t", true],
        "[:cntrl:]": ["\\p{Cc}", true],
        "[:digit:]": ["\\p{Nd}", true],
        "[:graph:]": ["\\p{Z}\\p{C}", true, true],
        "[:lower:]": ["\\p{Ll}", true],
        "[:print:]": ["\\p{C}", true],
        "[:punct:]": ["\\p{P}", true],
        "[:space:]": ["\\p{Z}\\t\\r\\n\\v\\f", true],
        "[:upper:]": ["\\p{Lu}", true],
        "[:word:]": ["\\p{L}\\p{Nl}\\p{Nd}\\p{Pc}", true],
        "[:xdigit:]": ["A-Fa-f0-9", false],
      };
      var braceEscape = (s: string) => s.replace(/[[\]\\-]/g, "\\$&");
      var regexpEscape = (s: string) => s.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
      var rangesToString = (ranges: string[]) => ranges.join("");
      var parseClass = (glob: string, position: number): ParsedClass => {
        const pos = position;
        if (glob.charAt(pos) !== "[") {
          throw new Error("not in a brace expression");
        }
        const ranges: string[] = [];
        const negs: string[] = [];
        let i = pos + 1;
        let sawStart = false;
        let uflag = false;
        let escaping = false;
        let negate = false;
        let endPos = pos;
        let rangeStart = "";
        WHILE: while (i < glob.length) {
          const c = glob.charAt(i);
          if ((c === "!" || c === "^") && i === pos + 1) {
            negate = true;
            i++;
            continue;
          }
          if (c === "]" && sawStart && !escaping) {
            endPos = i + 1;
            break;
          }
          sawStart = true;
          if (c === "\\") {
            if (!escaping) {
              escaping = true;
              i++;
              continue;
            }
          }
          if (c === "[" && !escaping) {
            for (const [cls, [unip, u, neg]] of Object.entries(posixClasses)) {
              if (glob.startsWith(cls, i)) {
                if (rangeStart) {
                  return ["$.", false, glob.length - pos, true];
                }
                i += cls.length;
                if (neg) negs.push(unip);
                else ranges.push(unip);
                uflag = uflag || u;
                continue WHILE;
              }
            }
          }
          escaping = false;
          if (rangeStart) {
            if (c > rangeStart) {
              ranges.push(braceEscape(rangeStart) + "-" + braceEscape(c));
            } else if (c === rangeStart) {
              ranges.push(braceEscape(c));
            }
            rangeStart = "";
            i++;
            continue;
          }
          if (glob.startsWith("-]", i + 1)) {
            ranges.push(braceEscape(c + "-"));
            i += 2;
            continue;
          }
          if (glob.startsWith("-", i + 1)) {
            rangeStart = c;
            i += 2;
            continue;
          }
          ranges.push(braceEscape(c));
          i++;
        }
        if (endPos < i) {
          return ["", false, 0, false];
        }
        if (!ranges.length && !negs.length) {
          return ["$.", false, glob.length - pos, true];
        }
        if (negs.length === 0 && ranges.length === 1 && /^\\?.$/.test(ranges[0]) && !negate) {
          const r = ranges[0].length === 2 ? ranges[0].slice(-1) : ranges[0];
          return [regexpEscape(r), false, endPos - pos, false];
        }
        const sranges = "[" + (negate ? "^" : "") + rangesToString(ranges) + "]";
        const snegs = "[" + (negate ? "" : "^") + rangesToString(negs) + "]";
        const comb = ranges.length && negs.length ? "(" + sranges + "|" + snegs + ")" : ranges.length ? sranges : snegs;
        return [comb, uflag, endPos - pos, true];
      };
      exports2.parseClass = parseClass;
    },
  });

  // dist/commonjs/unescape.js
  var require_unescape = __commonJS({
    "dist/commonjs/unescape.js"(exports2: { unescape(s: string, options?: MinimatchOptions): string }) {
      "use strict";
      Object.defineProperty(exports2, "__esModule", { value: true });
      exports2.unescape = (void 0)!;
      var unescape = (s: string, { windowsPathsNoEscape = false, magicalBraces = true }: MinimatchOptions = {}) => {
        if (magicalBraces) {
          return windowsPathsNoEscape
            ? s.replace(/\[([^/\\])\]/g, "$1")
            : s.replace(/((?!\\).|^)\[([^/\\])\]/g, "$1$2").replace(/\\([^/])/g, "$1");
        }
        return windowsPathsNoEscape
          ? s.replace(/\[([^/\\{}])\]/g, "$1")
          : s.replace(/((?!\\).|^)\[([^/\\{}])\]/g, "$1$2").replace(/\\([^/{}])/g, "$1");
      };
      exports2.unescape = unescape;
    },
  });

  // dist/commonjs/ast.js
  var require_ast = __commonJS({
    "dist/commonjs/ast.js"(exports2: { AST: MinimatchASTConstructor }) {
      "use strict";
      var _a: typeof AST;
      Object.defineProperty(exports2, "__esModule", { value: true });
      exports2.AST = (void 0)!;
      var brace_expressions_js_1 = require_brace_expressions();
      var unescape_js_12 = require_unescape();
      var types = /* @__PURE__ */ new Set(["!", "?", "+", "*", "@"]);
      var isExtglobType = (c: string | null) => types.has(c!);
      var isExtglobAST = (c: { type: string | null }) => isExtglobType(c.type);
      var adoptionMap = /* @__PURE__ */ new Map([
        ["!", ["@"]],
        ["?", ["?", "@"]],
        ["@", ["@"]],
        ["*", ["*", "+", "?", "@"]],
        ["+", ["+", "@"]],
      ]);
      var adoptionWithSpaceMap = /* @__PURE__ */ new Map([
        ["!", ["?"]],
        ["@", ["?"]],
        ["+", ["?", "*"]],
      ]);
      var adoptionAnyMap = /* @__PURE__ */ new Map([
        ["!", ["?", "@"]],
        ["?", ["?", "@"]],
        ["@", ["?", "@"]],
        ["*", ["*", "+", "?", "@"]],
        ["+", ["+", "@", "?", "*"]],
      ]);
      var usurpMap = /* @__PURE__ */ new Map([
        ["!", /* @__PURE__ */ new Map([["!", "@"]])],
        [
          "?",
          /* @__PURE__ */ new Map([
            ["*", "*"],
            ["+", "*"],
          ]),
        ],
        [
          "@",
          /* @__PURE__ */ new Map([
            ["!", "!"],
            ["?", "?"],
            ["@", "@"],
            ["*", "*"],
            ["+", "+"],
          ]),
        ],
        [
          "+",
          /* @__PURE__ */ new Map([
            ["?", "*"],
            ["*", "*"],
          ]),
        ],
      ]);
      var startNoTraversal = "(?!(?:^|/)\\.\\.?(?:$|/))";
      var startNoDot = "(?!\\.)";
      var addPatternStart = /* @__PURE__ */ new Set(["[", "."]);
      var justDots = /* @__PURE__ */ new Set(["..", "."]);
      var reSpecials = new Set("().*{}+?[]^$\\!");
      var regExpEscape2 = (s: string) => s.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
      var qmark2 = "[^/]";
      var star2 = qmark2 + "*?";
      var starNoEmpty = qmark2 + "+?";
      var ID = 0;
      // The class has no name of its own: `this` is its type in a member, `(typeof this)["prototype"]` in a static one.
      var AST = class {
        type: string | null;
        #root: this;
        #hasMagic: boolean | undefined;
        #uflag = false;
        #parts: (string | this)[] = [];
        #parent: this | undefined;
        #parentIndex: number;
        #negs: this[];
        #filledNegs = false;
        #options: MinimatchOptions;
        #toString: string | undefined;
        // set to true if it's an extglob with no children
        // (which really means one child of '')
        #emptyExt = false;
        id = ++ID;
        get depth(): number {
          return (this.#parent?.depth ?? -1) + 1;
        }
        [/* @__PURE__ */ Symbol.for("nodejs.util.inspect.custom")]() {
          return {
            "@@type": "AST",
            id: this.id,
            type: this.type,
            root: this.#root.id,
            parent: this.#parent?.id,
            depth: this.depth,
            partsLength: this.#parts.length,
            parts: this.#parts,
          };
        }
        constructor(type: string | null, parent?: MinimatchAST, options: MinimatchOptions = {}) {
          this.type = type;
          if (type) this.#hasMagic = true;
          this.#parent = parent as this | undefined;
          this.#root = this.#parent ? this.#parent.#root : this;
          this.#options = this.#root === this ? options : this.#root.#options;
          this.#negs = this.#root === this ? [] : this.#root.#negs;
          if (type === "!" && !this.#root.#filledNegs) this.#negs.push(this);
          this.#parentIndex = this.#parent ? this.#parent.#parts.length : 0;
        }
        get hasMagic(): boolean | undefined {
          if (this.#hasMagic !== void 0) return this.#hasMagic;
          for (const p of this.#parts) {
            if (typeof p === "string") continue;
            if (p.type || p.hasMagic) return (this.#hasMagic = true);
          }
          return this.#hasMagic;
        }
        // reconstructs the pattern
        toString(): string {
          return this.#toString !== void 0
            ? this.#toString
            : !this.type
              ? (this.#toString = this.#parts.map(p => String(p)).join(""))
              : (this.#toString = this.type + "(" + this.#parts.map(p => String(p)).join("|") + ")");
        }
        #fillNegs() {
          if (this !== this.#root) throw new Error("should only call on root");
          if (this.#filledNegs) return this;
          this.toString();
          this.#filledNegs = true;
          let n: this | undefined;
          while ((n = this.#negs.pop())) {
            if (n.type !== "!") continue;
            let p = n;
            let pp = p.#parent;
            while (pp) {
              for (let i = p.#parentIndex + 1; !pp.type && i < pp.#parts.length; i++) {
                for (const part of n.#parts) {
                  if (typeof part === "string") {
                    throw new Error("string part in extglob AST??");
                  }
                  part.copyIn(pp.#parts[i]);
                }
              }
              p = pp;
              pp = p.#parent;
            }
          }
          return this;
        }
        push(...parts: (string | this)[]) {
          for (const p of parts) {
            if (p === "") continue;
            if (typeof p !== "string" && !(p instanceof _a && p.#parent === this)) {
              throw new Error("invalid part: " + p);
            }
            this.#parts.push(p);
          }
        }
        toJSON(): unknown[] {
          const ret: unknown[] =
            this.type === null
              ? this.#parts.slice().map(p => (typeof p === "string" ? p : p.toJSON()))
              : [this.type, ...this.#parts.map(p => (p as this).toJSON())];
          if (this.isStart() && !this.type) ret.unshift([]);
          if (this.isEnd() && (this === this.#root || (this.#root.#filledNegs && this.#parent?.type === "!"))) {
            ret.push({});
          }
          return ret;
        }
        isStart(): boolean {
          if (this.#root === this) return true;
          if (!this.#parent?.isStart()) return false;
          if (this.#parentIndex === 0) return true;
          const p = this.#parent;
          for (let i = 0; i < this.#parentIndex; i++) {
            const pp = p.#parts[i];
            if (!(pp instanceof _a && pp.type === "!")) {
              return false;
            }
          }
          return true;
        }
        isEnd(): boolean {
          if (this.#root === this) return true;
          if (this.#parent?.type === "!") return true;
          if (!this.#parent?.isEnd()) return false;
          if (!this.type) return this.#parent?.isEnd();
          const pl = this.#parent ? this.#parent.#parts.length : 0;
          return this.#parentIndex === pl - 1;
        }
        copyIn(part: string | this) {
          if (typeof part === "string") this.push(part);
          else this.push(part.clone(this));
        }
        clone(parent?: this): this {
          const c = new _a(this.type, parent) as this;
          for (const p of this.#parts) {
            c.copyIn(p);
          }
          return c;
        }
        static #parseAST(
          str: string,
          ast: (typeof this)["prototype"],
          pos: number,
          opt: MinimatchOptions,
          extDepth: number,
        ): number {
          const maxDepth = opt.maxExtglobRecursion ?? 2;
          let escaping = false;
          let inBrace = false;
          let braceStart = -1;
          let braceNeg = false;
          if (ast.type === null) {
            let i2 = pos;
            let acc2 = "";
            while (i2 < str.length) {
              const c = str.charAt(i2++);
              if (escaping || c === "\\") {
                escaping = !escaping;
                acc2 += c;
                continue;
              }
              if (inBrace) {
                if (i2 === braceStart + 1) {
                  if (c === "^" || c === "!") {
                    braceNeg = true;
                  }
                } else if (c === "]" && !(i2 === braceStart + 2 && braceNeg)) {
                  inBrace = false;
                }
                acc2 += c;
                continue;
              } else if (c === "[") {
                inBrace = true;
                braceStart = i2;
                braceNeg = false;
                acc2 += c;
                continue;
              }
              const doRecurse = !opt.noext && isExtglobType(c) && str.charAt(i2) === "(" && extDepth <= maxDepth;
              if (doRecurse) {
                ast.push(acc2);
                acc2 = "";
                const ext2 = new _a(c, ast);
                i2 = _a.#parseAST(str, ext2, i2, opt, extDepth + 1);
                ast.push(ext2);
                continue;
              }
              acc2 += c;
            }
            ast.push(acc2);
            return i2;
          }
          let i = pos + 1;
          let part = new _a(null, ast);
          const parts: (typeof ast)[] = [];
          let acc = "";
          while (i < str.length) {
            const c = str.charAt(i++);
            if (escaping || c === "\\") {
              escaping = !escaping;
              acc += c;
              continue;
            }
            if (inBrace) {
              if (i === braceStart + 1) {
                if (c === "^" || c === "!") {
                  braceNeg = true;
                }
              } else if (c === "]" && !(i === braceStart + 2 && braceNeg)) {
                inBrace = false;
              }
              acc += c;
              continue;
            } else if (c === "[") {
              inBrace = true;
              braceStart = i;
              braceNeg = false;
              acc += c;
              continue;
            }
            const doRecurse =
              !opt.noext &&
              isExtglobType(c) &&
              str.charAt(i) === "(" /* c8 ignore start - the maxDepth is sufficient here */ &&
              (extDepth <= maxDepth || (ast && ast.#canAdoptType(c)));
            if (doRecurse) {
              const depthAdd = ast && ast.#canAdoptType(c) ? 0 : 1;
              part.push(acc);
              acc = "";
              const ext2 = new _a(c, part);
              part.push(ext2);
              i = _a.#parseAST(str, ext2, i, opt, extDepth + depthAdd);
              continue;
            }
            if (c === "|") {
              part.push(acc);
              acc = "";
              parts.push(part);
              part = new _a(null, ast);
              continue;
            }
            if (c === ")") {
              if (acc === "" && ast.#parts.length === 0) {
                ast.#emptyExt = true;
              }
              part.push(acc);
              acc = "";
              ast.push(...parts, part);
              return i;
            }
            acc += c;
          }
          ast.type = null;
          ast.#hasMagic = void 0;
          ast.#parts = [str.substring(pos - 1)];
          return i;
        }
        #canAdoptWithSpace(child: string | this) {
          return this.#canAdopt(child, adoptionWithSpaceMap);
        }
        #canAdopt(child: string | this, map = adoptionMap) {
          if (
            !child ||
            typeof child !== "object" ||
            child.type !== null ||
            child.#parts.length !== 1 ||
            this.type === null
          ) {
            return false;
          }
          const gc = child.#parts[0];
          if (!gc || typeof gc !== "object" || gc.type === null) {
            return false;
          }
          return this.#canAdoptType(gc.type, map);
        }
        #canAdoptType(c: string, map = adoptionAnyMap) {
          return !!map.get(this.type!)?.includes(c);
        }
        #adoptWithSpace(child: this, index: number) {
          const gc = child.#parts[0] as this;
          const blank = new _a(null, gc, this.options) as this;
          blank.#parts.push("");
          gc.push(blank);
          this.#adopt(child, index);
        }
        #adopt(child: this, index: number) {
          const gc = child.#parts[0] as this;
          this.#parts.splice(index, 1, ...gc.#parts);
          for (const p of gc.#parts) {
            if (typeof p === "object") p.#parent = this;
          }
          this.#toString = void 0;
        }
        #canUsurpType(c: string) {
          const m = usurpMap.get(this.type!);
          return !!m?.has(c);
        }
        #canUsurp(child: string | this) {
          if (
            !child ||
            typeof child !== "object" ||
            child.type !== null ||
            child.#parts.length !== 1 ||
            this.type === null ||
            this.#parts.length !== 1
          ) {
            return false;
          }
          const gc = child.#parts[0];
          if (!gc || typeof gc !== "object" || gc.type === null) {
            return false;
          }
          return this.#canUsurpType(gc.type);
        }
        #usurp(child: this) {
          const m = usurpMap.get(this.type!);
          const gc = child.#parts[0] as this;
          const nt = m?.get(gc.type!);
          if (!nt) return false;
          this.#parts = gc.#parts;
          for (const p of this.#parts) {
            if (typeof p === "object") {
              p.#parent = this;
            }
          }
          this.type = nt;
          this.#toString = void 0;
          this.#emptyExt = false;
        }
        static fromGlob(pattern: string, options: MinimatchOptions = {}) {
          const ast = new _a(null, void 0, options);
          _a.#parseAST(pattern, ast, 0, options, 0);
          return ast;
        }
        // returns the regular expression if there's magic, or the unescaped
        // string if not.
        toMMPattern(): string | MinimatchRegExp {
          if (this !== this.#root) return this.#root.toMMPattern();
          const glob = this.toString();
          const [re, body, hasMagic, uflag] = this.toRegExpSource();
          const anyMagic =
            hasMagic ||
            this.#hasMagic ||
            (this.#options.nocase && !this.#options.nocaseMagicOnly && glob.toUpperCase() !== glob.toLowerCase());
          if (!anyMagic) {
            return body;
          }
          const flags = (this.#options.nocase ? "i" : "") + (uflag ? "u" : "");
          return Object.assign(new RegExp(`^${re}$`, flags), {
            _src: re,
          });
        }
        get options() {
          return this.#options;
        }
        // returns the string match, the regexp source, whether there's magic
        // in the regexp (so a regular expression is required) and whether or
        // not the uflag is needed for the regular expression (for posix classes)
        // TODO: instead of injecting the start/end at this point, just return
        // the BODY of the regexp, along with the start/end portions suitable
        // for binding the start/end in either a joined full-path makeRe context
        // (where we bind to (^|/), or a standalone matchPart context (where
        // we bind to ^, and not /).  Otherwise slashes get duped!
        //
        // In part-matching mode, the start is:
        // - if not isStart: nothing
        // - if traversal possible, but not allowed: ^(?!\.\.?$)
        // - if dots allowed or not possible: ^
        // - if dots possible and not allowed: ^(?!\.)
        // end is:
        // - if not isEnd(): nothing
        // - else: $
        //
        // In full-path matching mode, we put the slash at the START of the
        // pattern, so start is:
        // - if first pattern: same as part-matching mode
        // - if not isStart(): nothing
        // - if traversal possible, but not allowed: /(?!\.\.?(?:$|/))
        // - if dots allowed or not possible: /
        // - if dots possible and not allowed: /(?!\.)
        // end is:
        // - if last pattern, same as part-matching mode
        // - else nothing
        //
        // Always put the (?:$|/) on negated tails, though, because that has to be
        // there to bind the end of the negated pattern portion, and it's easier to
        // just stick it in now rather than try to inject it later in the middle of
        // the pattern.
        //
        // We can just always return the same end, and leave it up to the caller
        // to know whether it's going to be used joined or in parts.
        // And, if the start is adjusted slightly, can do the same there:
        // - if not isStart: nothing
        // - if traversal possible, but not allowed: (?:/|^)(?!\.\.?$)
        // - if dots allowed or not possible: (?:/|^)
        // - if dots possible and not allowed: (?:/|^)(?!\.)
        //
        // But it's better to have a simpler binding without a conditional, for
        // performance, so probably better to return both start options.
        //
        // Then the caller just ignores the end if it's not the first pattern,
        // and the start always gets applied.
        //
        // But that's always going to be $ if it's the ending pattern, or nothing,
        // so the caller can just attach $ at the end of the pattern when building.
        //
        // So the todo is:
        // - better detect what kind of start is needed
        // - return both flavors of starting pattern
        // - attach $ at the end of the pattern when creating the actual RegExp
        //
        // Ah, but wait, no, that all only applies to the root when the first pattern
        // is not an extglob. If the first pattern IS an extglob, then we need all
        // that dot prevention biz to live in the extglob portions, because eg
        // +(*|.x*) can match .xy but not .yx.
        //
        // So, return the two flavors if it's #root and the first child is not an
        // AST, otherwise leave it to the child AST to handle it, and there,
        // use the (?:^|/) style of start binding.
        //
        // Even simplified further:
        // - Since the start for a join is eg /(?!\.) and the start for a part
        // is ^(?!\.), we can just prepend (?!\.) to the pattern (either root
        // or start or whatever) and prepend ^ or / at the Regexp construction.
        toRegExpSource(allowDot?: boolean): MinimatchRegExpSource {
          const dot = allowDot ?? !!this.#options.dot;
          if (this.#root === this) {
            this.#flatten();
            this.#fillNegs();
          }
          if (!isExtglobAST(this)) {
            const noEmpty = this.isStart() && this.isEnd() && !this.#parts.some(s => typeof s !== "string");
            const src = this.#parts
              .map(p => {
                const [re, _, hasMagic, uflag] =
                  typeof p === "string" ? _a.#parseGlob(p, this.#hasMagic, noEmpty) : p.toRegExpSource(allowDot);
                this.#hasMagic = this.#hasMagic || hasMagic;
                this.#uflag = this.#uflag || uflag;
                return re;
              })
              .join("");
            let start2 = "";
            if (this.isStart()) {
              if (typeof this.#parts[0] === "string") {
                const dotTravAllowed = this.#parts.length === 1 && justDots.has(this.#parts[0]);
                if (!dotTravAllowed) {
                  const aps = addPatternStart;
                  const needNoTrav =
                    // dots are allowed, and the pattern starts with [ or .
                    (dot && aps.has(src.charAt(0))) || // the pattern starts with \., and then [ or .
                    (src.startsWith("\\.") && aps.has(src.charAt(2))) || // the pattern starts with \.\., and then [ or .
                    (src.startsWith("\\.\\.") && aps.has(src.charAt(4)));
                  const needNoDot = !dot && !allowDot && aps.has(src.charAt(0));
                  start2 = needNoTrav ? startNoTraversal : needNoDot ? startNoDot : "";
                }
              }
            }
            let end = "";
            if (this.isEnd() && this.#root.#filledNegs && this.#parent?.type === "!") {
              end = "(?:$|\\/)";
            }
            const final2 = start2 + src + end;
            return [final2, (0, unescape_js_12.unescape)(src), (this.#hasMagic = !!this.#hasMagic), this.#uflag];
          }
          const repeated = this.type === "*" || this.type === "+";
          const start = this.type === "!" ? "(?:(?!(?:" : "(?:";
          let body = this.#partsToRegExp(dot);
          if (this.isStart() && this.isEnd() && !body && this.type !== "!") {
            const s = this.toString();
            const me = this;
            me.#parts = [s];
            me.type = null;
            me.#hasMagic = void 0;
            return [s, (0, unescape_js_12.unescape)(this.toString()), false, false];
          }
          let bodyDotAllowed = !repeated || allowDot || dot || !startNoDot ? "" : this.#partsToRegExp(true);
          if (bodyDotAllowed === body) {
            bodyDotAllowed = "";
          }
          if (bodyDotAllowed) {
            body = `(?:${body})(?:${bodyDotAllowed})*?`;
          }
          let final = "";
          if (this.type === "!" && this.#emptyExt) {
            final = (this.isStart() && !dot ? startNoDot : "") + starNoEmpty;
          } else {
            const close =
              this.type === "!"
                ? // !() must match something,but !(x) can match ''
                  "))" + (this.isStart() && !dot && !allowDot ? startNoDot : "") + star2 + ")"
                : this.type === "@"
                  ? ")"
                  : this.type === "?"
                    ? ")?"
                    : this.type === "+" && bodyDotAllowed
                      ? ")"
                      : this.type === "*" && bodyDotAllowed
                        ? `)?`
                        : `)${this.type}`;
            final = start + body + close;
          }
          return [final, (0, unescape_js_12.unescape)(body), (this.#hasMagic = !!this.#hasMagic), this.#uflag];
        }
        #flatten() {
          if (!isExtglobAST(this)) {
            for (const p of this.#parts) {
              if (typeof p === "object") {
                p.#flatten();
              }
            }
          } else {
            let iterations = 0;
            let done = false;
            do {
              done = true;
              for (let i = 0; i < this.#parts.length; i++) {
                const c = this.#parts[i];
                if (typeof c === "object") {
                  c.#flatten();
                  if (this.#canAdopt(c)) {
                    done = false;
                    this.#adopt(c, i);
                  } else if (this.#canAdoptWithSpace(c)) {
                    done = false;
                    this.#adoptWithSpace(c, i);
                  } else if (this.#canUsurp(c)) {
                    done = false;
                    this.#usurp(c);
                  }
                }
              }
            } while (!done && ++iterations < 10);
          }
          this.#toString = void 0;
        }
        #partsToRegExp(dot: boolean) {
          return this.#parts
            .map(p => {
              if (typeof p === "string") {
                throw new Error("string type in extglob ast??");
              }
              const [re, _, _hasMagic, uflag] = p.toRegExpSource(dot);
              this.#uflag = this.#uflag || uflag;
              return re;
            })
            .filter(p => !(this.isStart() && this.isEnd()) || !!p)
            .join("|");
        }
        static #parseGlob(glob: string, hasMagic: boolean | undefined, noEmpty = false): MinimatchRegExpSource {
          let escaping = false;
          let re = "";
          let uflag = false;
          let inStar = false;
          for (let i = 0; i < glob.length; i++) {
            const c = glob.charAt(i);
            if (escaping) {
              escaping = false;
              re += (reSpecials.has(c) ? "\\" : "") + c;
              continue;
            }
            if (c === "*") {
              if (inStar) continue;
              inStar = true;
              re += noEmpty && /^[*]+$/.test(glob) ? starNoEmpty : star2;
              hasMagic = true;
              continue;
            } else {
              inStar = false;
            }
            if (c === "\\") {
              if (i === glob.length - 1) {
                re += "\\\\";
              } else {
                escaping = true;
              }
              continue;
            }
            if (c === "[") {
              const [src, needUflag, consumed, magic] = (0, brace_expressions_js_1.parseClass)(glob, i);
              if (consumed) {
                re += src;
                uflag = uflag || needUflag;
                i += consumed - 1;
                hasMagic = hasMagic || magic;
                continue;
              }
            }
            if (c === "?") {
              re += qmark2;
              hasMagic = true;
              continue;
            }
            re += regExpEscape2(c);
          }
          return [re, (0, unescape_js_12.unescape)(glob), !!hasMagic, uflag];
        }
      };
      exports2.AST = AST;
      _a = AST;
    },
  });

  // dist/commonjs/escape.js
  var require_escape = __commonJS({
    "dist/commonjs/escape.js"(exports2: { escape(s: string, options?: MinimatchOptions): string }) {
      "use strict";
      Object.defineProperty(exports2, "__esModule", { value: true });
      exports2.escape = (void 0)!;
      var escape = (s: string, { windowsPathsNoEscape = false, magicalBraces = false }: MinimatchOptions = {}) => {
        if (magicalBraces) {
          return windowsPathsNoEscape ? s.replace(/[?*()[\]{}]/g, "[$&]") : s.replace(/[?*()[\]\\{}]/g, "\\$&");
        }
        return windowsPathsNoEscape ? s.replace(/[?*()[\]]/g, "[$&]") : s.replace(/[?*()[\]\\]/g, "\\$&");
      };
      exports2.escape = escape;
    },
  });

  // dist/commonjs/index.js
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.unescape =
    exports.escape =
    exports.AST =
    exports.Minimatch =
    exports.match =
    exports.makeRe =
    exports.braceExpand =
    exports.defaults =
    exports.filter =
    exports.GLOBSTAR =
    exports.sep =
    exports.minimatch =
      (void 0)!;
  var brace_expansion_1 = require_commonjs2();
  var assert_valid_pattern_js_1 = require_assert_valid_pattern();
  var ast_js_1 = require_ast();
  var escape_js_1 = require_escape();
  var unescape_js_1 = require_unescape();
  var minimatch = (p: string, pattern: string, options: MinimatchOptions = {}) => {
    (0, assert_valid_pattern_js_1.assertValidPattern)(pattern);
    if (!options.nocomment && pattern.charAt(0) === "#") {
      return false;
    }
    return new Minimatch(pattern, options).match(p);
  };
  exports.minimatch = minimatch as MinimatchFunction;
  var starDotExtRE = /^\*+([^+@!?*[(]*)$/;
  var starDotExtTest = (ext2: string) => (f: string) => !f.startsWith(".") && f.endsWith(ext2);
  var starDotExtTestDot = (ext2: string) => (f: string) => f.endsWith(ext2);
  var starDotExtTestNocase = (ext2: string) => {
    ext2 = ext2.toLowerCase();
    return (f: string) => !f.startsWith(".") && f.toLowerCase().endsWith(ext2);
  };
  var starDotExtTestNocaseDot = (ext2: string) => {
    ext2 = ext2.toLowerCase();
    return (f: string) => f.toLowerCase().endsWith(ext2);
  };
  var starDotStarRE = /^\*+\.\*+$/;
  var starDotStarTest = (f: string) => !f.startsWith(".") && f.includes(".");
  var starDotStarTestDot = (f: string) => f !== "." && f !== ".." && f.includes(".");
  var dotStarRE = /^\.\*+$/;
  var dotStarTest = (f: string) => f !== "." && f !== ".." && f.startsWith(".");
  var starRE = /^\*+$/;
  var starTest = (f: string) => f.length !== 0 && !f.startsWith(".");
  var starTestDot = (f: string) => f.length !== 0 && f !== "." && f !== "..";
  var qmarksRE = /^\?+([^+@!?*[(]*)?$/;
  var qmarksTestNocase = ([m0, ext2 = ""]: string[]) => {
    const noext = qmarksTestNoExt([m0]);
    if (!ext2) return noext;
    ext2 = ext2.toLowerCase();
    return (f: string) => noext(f) && f.toLowerCase().endsWith(ext2);
  };
  var qmarksTestNocaseDot = ([m0, ext2 = ""]: string[]) => {
    const noext = qmarksTestNoExtDot([m0]);
    if (!ext2) return noext;
    ext2 = ext2.toLowerCase();
    return (f: string) => noext(f) && f.toLowerCase().endsWith(ext2);
  };
  var qmarksTestDot = ([m0, ext2 = ""]: string[]) => {
    const noext = qmarksTestNoExtDot([m0]);
    return !ext2 ? noext : (f: string) => noext(f) && f.endsWith(ext2);
  };
  var qmarksTest = ([m0, ext2 = ""]: string[]) => {
    const noext = qmarksTestNoExt([m0]);
    return !ext2 ? noext : (f: string) => noext(f) && f.endsWith(ext2);
  };
  var qmarksTestNoExt = ([m0]: string[]) => {
    const len = m0.length;
    return (f: string) => f.length === len && !f.startsWith(".");
  };
  var qmarksTestNoExtDot = ([m0]: string[]) => {
    const len = m0.length;
    return (f: string) => f.length === len && f !== "." && f !== "..";
  };
  var defaultPlatform =
    typeof process === "object" && process
      ? (typeof process.env === "object" && process.env && process.env.__MINIMATCH_TESTING_PLATFORM__) ||
        process.platform
      : "posix";
  var path = {
    win32: { sep: "\\" },
    posix: { sep: "/" },
  };
  exports.sep = defaultPlatform === "win32" ? path.win32.sep : path.posix.sep;
  exports.minimatch.sep = exports.sep;
  exports.GLOBSTAR = /* @__PURE__ */ Symbol("globstar **");
  exports.minimatch.GLOBSTAR = exports.GLOBSTAR;
  var qmark = "[^/]";
  var star = qmark + "*?";
  var twoStarDot = "(?:(?!(?:\\/|^)(?:\\.{1,2})($|\\/)).)*?";
  var twoStarNoDot = "(?:(?!(?:\\/|^)\\.).)*?";
  var filter =
    (pattern: string, options: MinimatchOptions = {}) =>
    (p: string) =>
      (0, exports.minimatch)(p, pattern, options);
  exports.filter = filter;
  exports.minimatch.filter = exports.filter;
  var ext = (a: MinimatchOptions, b: MinimatchOptions = {}): MinimatchOptions => Object.assign({}, a, b);
  var defaults = (def: MinimatchOptions): MinimatchFunction => {
    if (!def || typeof def !== "object" || !Object.keys(def).length) {
      return exports.minimatch;
    }
    const orig = exports.minimatch;
    const m = (p: string, pattern: string, options: MinimatchOptions = {}) => orig(p, pattern, ext(def, options));
    return Object.assign(m, {
      Minimatch: class Minimatch extends orig.Minimatch {
        constructor(pattern: string, options: MinimatchOptions = {}) {
          super(pattern, ext(def, options));
        }
        static defaults(options: MinimatchOptions) {
          return orig.defaults(ext(def, options)).Minimatch;
        }
      },
      AST: class AST extends orig.AST {
        /* c8 ignore start */
        constructor(type: string | null, parent?: MinimatchAST, options: MinimatchOptions = {}) {
          super(type, parent, ext(def, options));
        }
        /* c8 ignore stop */
        static fromGlob(pattern: string, options: MinimatchOptions = {}) {
          return orig.AST.fromGlob(pattern, ext(def, options));
        }
      },
      unescape: (s: string, options: MinimatchOptions = {}) => orig.unescape(s, ext(def, options)),
      escape: (s: string, options: MinimatchOptions = {}) => orig.escape(s, ext(def, options)),
      filter: (pattern: string, options: MinimatchOptions = {}) => orig.filter(pattern, ext(def, options)),
      defaults: (options: MinimatchOptions) => orig.defaults(ext(def, options)),
      makeRe: (pattern: string, options: MinimatchOptions = {}) => orig.makeRe(pattern, ext(def, options)),
      braceExpand: (pattern: string, options: MinimatchOptions = {}) => orig.braceExpand(pattern, ext(def, options)),
      match: (list: string[], pattern: string, options: MinimatchOptions = {}) =>
        orig.match(list, pattern, ext(def, options)),
      sep: orig.sep,
      GLOBSTAR: exports.GLOBSTAR,
    });
  };
  exports.defaults = defaults;
  exports.minimatch.defaults = exports.defaults;
  var braceExpand = (pattern: string, options: MinimatchOptions = {}) => {
    (0, assert_valid_pattern_js_1.assertValidPattern)(pattern);
    if (options.nobrace || !/\{(?:(?!\{).)*\}/.test(pattern)) {
      return [pattern];
    }
    return (0, brace_expansion_1.expand)(pattern, { max: options.braceExpandMax });
  };
  exports.braceExpand = braceExpand;
  exports.minimatch.braceExpand = exports.braceExpand;
  var makeRe = (pattern: string, options: MinimatchOptions = {}) => new Minimatch(pattern, options).makeRe();
  exports.makeRe = makeRe;
  exports.minimatch.makeRe = exports.makeRe;
  var match = (list: string[], pattern: string, options: MinimatchOptions = {}) => {
    const mm = new Minimatch(pattern, options);
    list = list.filter(f => mm.match(f));
    if (mm.options.nonull && !list.length) {
      list.push(pattern);
    }
    return list;
  };
  exports.match = match;
  exports.minimatch.match = exports.match;
  var globMagic = /[?*]|[+@!]\(.*?\)|\[|\]/;
  var regExpEscape = (s: string) => s.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
  var Minimatch = class {
    options: MinimatchOptions;
    set: PatternPart[][];
    pattern: string;
    windowsPathsNoEscape: boolean;
    nonegate: boolean;
    negate: boolean;
    comment: boolean;
    empty: boolean;
    preserveMultipleSlashes: boolean;
    partial: boolean;
    globSet: string[];
    globParts: string[][];
    nocase: boolean;
    isWindows: boolean;
    platform: string;
    windowsNoMagicRoot: boolean;
    maxGlobstarRecursion: number;
    regexp: false | null | MinimatchRegExp;
    constructor(pattern: string, options: MinimatchOptions = {}) {
      (0, assert_valid_pattern_js_1.assertValidPattern)(pattern);
      options = options || {};
      this.options = options;
      this.maxGlobstarRecursion = options.maxGlobstarRecursion ?? 200;
      this.pattern = pattern;
      this.platform = options.platform || defaultPlatform;
      this.isWindows = this.platform === "win32";
      const awe = "allowWindowsEscape";
      this.windowsPathsNoEscape = !!options.windowsPathsNoEscape || options[awe] === false;
      if (this.windowsPathsNoEscape) {
        this.pattern = this.pattern.replace(/\\/g, "/");
      }
      this.preserveMultipleSlashes = !!options.preserveMultipleSlashes;
      this.regexp = null;
      this.negate = false;
      this.nonegate = !!options.nonegate;
      this.comment = false;
      this.empty = false;
      this.partial = !!options.partial;
      this.nocase = !!this.options.nocase;
      this.windowsNoMagicRoot =
        options.windowsNoMagicRoot !== void 0 ? options.windowsNoMagicRoot : !!(this.isWindows && this.nocase);
      this.globSet = [];
      this.globParts = [];
      this.set = [];
      this.make();
    }
    hasMagic() {
      if (this.options.magicalBraces && this.set.length > 1) {
        return true;
      }
      for (const pattern of this.set) {
        for (const part of pattern) {
          if (typeof part !== "string") return true;
        }
      }
      return false;
    }
    debug(..._args: unknown[]) {}
    make() {
      const pattern = this.pattern;
      const options = this.options;
      if (!options.nocomment && pattern.charAt(0) === "#") {
        this.comment = true;
        return;
      }
      if (!pattern) {
        this.empty = true;
        return;
      }
      this.parseNegate();
      this.globSet = [...new Set(this.braceExpand())];
      if (options.debug) {
        this.debug = (...args: unknown[]) => console.error(...args);
      }
      this.debug(this.pattern, this.globSet);
      const rawGlobParts = this.globSet.map(s => this.slashSplit(s));
      this.globParts = this.preprocess(rawGlobParts);
      this.debug(this.pattern, this.globParts);
      let set = this.globParts.map(s => {
        if (this.isWindows && this.windowsNoMagicRoot) {
          const isUNC = s[0] === "" && s[1] === "" && (s[2] === "?" || !globMagic.test(s[2])) && !globMagic.test(s[3]);
          const isDrive = /^[a-z]:/i.test(s[0]);
          if (isUNC) {
            return [...s.slice(0, 4), ...s.slice(4).map(ss => this.parse(ss))];
          } else if (isDrive) {
            return [s[0], ...s.slice(1).map(ss => this.parse(ss))];
          }
        }
        return s.map(ss => this.parse(ss));
      });
      this.debug(this.pattern, set);
      this.set = set.filter(s => s.indexOf(false) === -1) as PatternPart[][];
      if (this.isWindows) {
        for (let i = 0; i < this.set.length; i++) {
          const p = this.set[i];
          if (
            p[0] === "" &&
            p[1] === "" &&
            this.globParts[i][2] === "?" &&
            typeof p[3] === "string" &&
            /^[a-z]:$/i.test(p[3])
          ) {
            p[2] = "?";
          }
        }
      }
      this.debug(this.pattern, this.set);
    }
    // various transforms to equivalent pattern sets that are
    // faster to process in a filesystem walk.  The goal is to
    // eliminate what we can, and push all ** patterns as far
    // to the right as possible, even if it increases the number
    // of patterns that we have to process.
    preprocess(globParts: string[][]) {
      if (this.options.noglobstar) {
        for (const partset of globParts) {
          for (let j = 0; j < partset.length; j++) {
            if (partset[j] === "**") {
              partset[j] = "*";
            }
          }
        }
      }
      const { optimizationLevel = 1 } = this.options;
      if (optimizationLevel >= 2) {
        globParts = this.firstPhasePreProcess(globParts);
        globParts = this.secondPhasePreProcess(globParts);
      } else if (optimizationLevel >= 1) {
        globParts = this.levelOneOptimize(globParts);
      } else {
        globParts = this.adjascentGlobstarOptimize(globParts);
      }
      return globParts;
    }
    // just get rid of adjascent ** portions
    adjascentGlobstarOptimize(globParts: string[][]) {
      return globParts.map(parts => {
        let gs = -1;
        while (-1 !== (gs = parts.indexOf("**", gs + 1))) {
          let i = gs;
          while (parts[i + 1] === "**") {
            i++;
          }
          if (i !== gs) {
            parts.splice(gs, i - gs);
          }
        }
        return parts;
      });
    }
    // get rid of adjascent ** and resolve .. portions
    levelOneOptimize(globParts: string[][]) {
      return globParts.map(parts => {
        parts = parts.reduce((set: string[], part) => {
          const prev = set[set.length - 1];
          if (part === "**" && prev === "**") {
            return set;
          }
          if (part === "..") {
            if (prev && prev !== ".." && prev !== "." && prev !== "**") {
              set.pop();
              return set;
            }
          }
          set.push(part);
          return set;
        }, []);
        return parts.length === 0 ? [""] : parts;
      });
    }
    levelTwoFileOptimize(parts: string | string[]) {
      if (!Array.isArray(parts)) {
        parts = this.slashSplit(parts);
      }
      let didSomething = false;
      do {
        didSomething = false;
        if (!this.preserveMultipleSlashes) {
          for (let i = 1; i < parts.length - 1; i++) {
            const p = parts[i];
            if (i === 1 && p === "" && parts[0] === "") continue;
            if (p === "." || p === "") {
              didSomething = true;
              parts.splice(i, 1);
              i--;
            }
          }
          if (parts[0] === "." && parts.length === 2 && (parts[1] === "." || parts[1] === "")) {
            didSomething = true;
            parts.pop();
          }
        }
        let dd = 0;
        while (-1 !== (dd = parts.indexOf("..", dd + 1))) {
          const p = parts[dd - 1];
          if (p && p !== "." && p !== ".." && p !== "**" && !(this.isWindows && /^[a-z]:$/i.test(p))) {
            didSomething = true;
            parts.splice(dd - 1, 2);
            dd -= 2;
          }
        }
      } while (didSomething);
      return parts.length === 0 ? [""] : parts;
    }
    // First phase: single-pattern processing
    // <pre> is 1 or more portions
    // <rest> is 1 or more portions
    // <p> is any portion other than ., .., '', or **
    // <e> is . or ''
    //
    // **/.. is *brutal* for filesystem walking performance, because
    // it effectively resets the recursive walk each time it occurs,
    // and ** cannot be reduced out by a .. pattern part like a regexp
    // or most strings (other than .., ., and '') can be.
    //
    // <pre>/**/../<p>/<p>/<rest> -> {<pre>/../<p>/<p>/<rest>,<pre>/**/<p>/<p>/<rest>}
    // <pre>/<e>/<rest> -> <pre>/<rest>
    // <pre>/<p>/../<rest> -> <pre>/<rest>
    // **/**/<rest> -> **/<rest>
    //
    // **/*/<rest> -> */**/<rest> <== not valid because ** doesn't follow
    // this WOULD be allowed if ** did follow symlinks, or * didn't
    firstPhasePreProcess(globParts: string[][]) {
      let didSomething = false;
      do {
        didSomething = false;
        for (let parts of globParts) {
          let gs = -1;
          while (-1 !== (gs = parts.indexOf("**", gs + 1))) {
            let gss = gs;
            while (parts[gss + 1] === "**") {
              gss++;
            }
            if (gss > gs) {
              parts.splice(gs + 1, gss - gs);
            }
            let next = parts[gs + 1];
            const p = parts[gs + 2];
            const p2 = parts[gs + 3];
            if (next !== "..") continue;
            if (!p || p === "." || p === ".." || !p2 || p2 === "." || p2 === "..") {
              continue;
            }
            didSomething = true;
            parts.splice(gs, 1);
            const other = parts.slice(0);
            other[gs] = "**";
            globParts.push(other);
            gs--;
          }
          if (!this.preserveMultipleSlashes) {
            for (let i = 1; i < parts.length - 1; i++) {
              const p = parts[i];
              if (i === 1 && p === "" && parts[0] === "") continue;
              if (p === "." || p === "") {
                didSomething = true;
                parts.splice(i, 1);
                i--;
              }
            }
            if (parts[0] === "." && parts.length === 2 && (parts[1] === "." || parts[1] === "")) {
              didSomething = true;
              parts.pop();
            }
          }
          let dd = 0;
          while (-1 !== (dd = parts.indexOf("..", dd + 1))) {
            const p = parts[dd - 1];
            if (p && p !== "." && p !== ".." && p !== "**") {
              didSomething = true;
              const needDot = dd === 1 && parts[dd + 1] === "**";
              const splin = needDot ? ["."] : [];
              parts.splice(dd - 1, 2, ...splin);
              if (parts.length === 0) parts.push("");
              dd -= 2;
            }
          }
        }
      } while (didSomething);
      return globParts;
    }
    // second phase: multi-pattern dedupes
    // {<pre>/*/<rest>,<pre>/<p>/<rest>} -> <pre>/*/<rest>
    // {<pre>/<rest>,<pre>/<rest>} -> <pre>/<rest>
    // {<pre>/**/<rest>,<pre>/<rest>} -> <pre>/**/<rest>
    //
    // {<pre>/**/<rest>,<pre>/**/<p>/<rest>} -> <pre>/**/<rest>
    // ^-- not valid because ** doens't follow symlinks
    secondPhasePreProcess(globParts: string[][]) {
      for (let i = 0; i < globParts.length - 1; i++) {
        for (let j = i + 1; j < globParts.length; j++) {
          const matched = this.partsMatch(globParts[i], globParts[j], !this.preserveMultipleSlashes);
          if (matched) {
            globParts[i] = [];
            globParts[j] = matched;
            break;
          }
        }
      }
      return globParts.filter(gs => gs.length);
    }
    partsMatch(a: string[], b: string[], emptyGSMatch = false) {
      let ai = 0;
      let bi = 0;
      let result: string[] = [];
      let which = "";
      while (ai < a.length && bi < b.length) {
        if (a[ai] === b[bi]) {
          result.push(which === "b" ? b[bi] : a[ai]);
          ai++;
          bi++;
        } else if (emptyGSMatch && a[ai] === "**" && b[bi] === a[ai + 1]) {
          result.push(a[ai]);
          ai++;
        } else if (emptyGSMatch && b[bi] === "**" && a[ai] === b[bi + 1]) {
          result.push(b[bi]);
          bi++;
        } else if (a[ai] === "*" && b[bi] && (this.options.dot || !b[bi].startsWith(".")) && b[bi] !== "**") {
          if (which === "b") return false;
          which = "a";
          result.push(a[ai]);
          ai++;
          bi++;
        } else if (b[bi] === "*" && a[ai] && (this.options.dot || !a[ai].startsWith(".")) && a[ai] !== "**") {
          if (which === "a") return false;
          which = "b";
          result.push(b[bi]);
          ai++;
          bi++;
        } else {
          return false;
        }
      }
      return a.length === b.length && result;
    }
    parseNegate() {
      if (this.nonegate) return;
      const pattern = this.pattern;
      let negate = false;
      let negateOffset = 0;
      for (let i = 0; i < pattern.length && pattern.charAt(i) === "!"; i++) {
        negate = !negate;
        negateOffset++;
      }
      if (negateOffset) this.pattern = pattern.slice(negateOffset);
      this.negate = negate;
    }
    // set partial to true to test if, for example,
    // "/a/b" matches the start of "/*/b/*/d"
    // Partial means, if you run out of file before you run
    // out of pattern, then that's fine, as long as all
    // the parts match.
    matchOne(file: string[], pattern: PatternPart[], partial = false) {
      let fileStartIndex = 0;
      let patternStartIndex = 0;
      if (this.isWindows) {
        const fileDrive = typeof file[0] === "string" && /^[a-z]:$/i.test(file[0]);
        const fileUNC = !fileDrive && file[0] === "" && file[1] === "" && file[2] === "?" && /^[a-z]:$/i.test(file[3]);
        const patternDrive = typeof pattern[0] === "string" && /^[a-z]:$/i.test(pattern[0]);
        const patternUNC =
          !patternDrive &&
          pattern[0] === "" &&
          pattern[1] === "" &&
          pattern[2] === "?" &&
          typeof pattern[3] === "string" &&
          /^[a-z]:$/i.test(pattern[3]);
        const fdi = fileUNC ? 3 : fileDrive ? 0 : void 0;
        const pdi = patternUNC ? 3 : patternDrive ? 0 : void 0;
        if (typeof fdi === "number" && typeof pdi === "number") {
          const [fd, pd] = [file[fdi], pattern[pdi] as string];
          if (fd.toLowerCase() === pd.toLowerCase()) {
            pattern[pdi] = fd;
            patternStartIndex = pdi;
            fileStartIndex = fdi;
          }
        }
      }
      const { optimizationLevel = 1 } = this.options;
      if (optimizationLevel >= 2) {
        file = this.levelTwoFileOptimize(file);
      }
      if (pattern.includes(exports.GLOBSTAR)) {
        return this.#matchGlobstar(file, pattern, partial, fileStartIndex, patternStartIndex);
      }
      return this.#matchOne(file, pattern, partial, fileStartIndex, patternStartIndex);
    }
    #matchGlobstar(file: string[], pattern: PatternPart[], partial: boolean, fileIndex: number, patternIndex: number) {
      const firstgs = pattern.indexOf(exports.GLOBSTAR, patternIndex);
      const lastgs = pattern.lastIndexOf(exports.GLOBSTAR);
      const [head, body, tail] = partial
        ? [pattern.slice(patternIndex, firstgs), pattern.slice(firstgs + 1), []]
        : [pattern.slice(patternIndex, firstgs), pattern.slice(firstgs + 1, lastgs), pattern.slice(lastgs + 1)];
      const headLength = head.length;
      if (headLength) {
        const fileHead = file.slice(fileIndex, fileIndex + headLength);
        if (!this.#matchOne(fileHead, head, partial, 0, 0)) {
          return false;
        }
        fileIndex += headLength;
        patternIndex += headLength;
      }
      let fileTailMatch = 0;
      const tailLength = tail.length;
      if (tailLength) {
        if (tailLength + fileIndex > file.length) return false;
        let tailStart = file.length - tailLength;
        if (this.#matchOne(file, tail, partial, tailStart, 0)) {
          fileTailMatch = tailLength;
        } else {
          if (file[file.length - 1] !== "" || fileIndex + tailLength === file.length) {
            return false;
          }
          tailStart--;
          if (!this.#matchOne(file, tail, partial, tailStart, 0)) {
            return false;
          }
          fileTailMatch = tailLength + 1;
        }
      }
      if (!body.length) {
        let sawSome = !!fileTailMatch;
        for (let i2 = fileIndex; i2 < file.length - fileTailMatch; i2++) {
          const f = String(file[i2]);
          sawSome = true;
          if (f === "." || f === ".." || (!this.options.dot && f.startsWith("."))) {
            return false;
          }
        }
        return partial || sawSome;
      }
      const bodySegments: [parts: PatternPart[], lastStart: number][] = [[[], 0]];
      let currentBody = bodySegments[0];
      let nonGsParts = 0;
      const nonGsPartsSums = [0];
      for (const b of body) {
        if (b === exports.GLOBSTAR) {
          nonGsPartsSums.push(nonGsParts);
          currentBody = [[], 0];
          bodySegments.push(currentBody);
        } else {
          currentBody[0].push(b);
          nonGsParts++;
        }
      }
      let i = bodySegments.length - 1;
      const fileLength = file.length - fileTailMatch;
      for (const b of bodySegments) {
        b[1] = fileLength - (nonGsPartsSums[i--] + b[0].length);
      }
      return !!this.#matchGlobStarBodySections(file, bodySegments, fileIndex, 0, partial, 0, !!fileTailMatch);
    }
    // return false for "nope, not matching"
    // return null for "not matching, cannot keep trying"
    #matchGlobStarBodySections(
      file: string[],
      bodySegments: [parts: PatternPart[], lastStart: number][],
      fileIndex: number,
      bodyIndex: number,
      partial: boolean,
      globStarDepth: number,
      sawTail: boolean,
    ): boolean | null {
      const bs = bodySegments[bodyIndex];
      if (!bs) {
        for (let i = fileIndex; i < file.length; i++) {
          sawTail = true;
          const f = file[i];
          if (f === "." || f === ".." || (!this.options.dot && f.startsWith("."))) {
            return false;
          }
        }
        return sawTail;
      }
      const [body, after] = bs;
      while (fileIndex <= after) {
        const m = this.#matchOne(file.slice(0, fileIndex + body.length), body, partial, fileIndex, 0);
        if (m && globStarDepth < this.maxGlobstarRecursion) {
          const sub = this.#matchGlobStarBodySections(
            file,
            bodySegments,
            fileIndex + body.length,
            bodyIndex + 1,
            partial,
            globStarDepth + 1,
            sawTail,
          );
          if (sub !== false) {
            return sub;
          }
        }
        const f = file[fileIndex];
        if (f === "." || f === ".." || (!this.options.dot && f.startsWith("."))) {
          return false;
        }
        fileIndex++;
      }
      return partial || null;
    }
    #matchOne(
      file: string[],
      pattern: (PatternPart | false)[],
      partial: boolean,
      fileIndex: number,
      patternIndex: number,
    ) {
      let fi: number;
      let pi: number;
      let pl: number;
      let fl: number;
      for (fi = fileIndex, pi = patternIndex, fl = file.length, pl = pattern.length; fi < fl && pi < pl; fi++, pi++) {
        this.debug("matchOne loop");
        let p = pattern[pi];
        let f = file[fi];
        this.debug(pattern, p, f);
        if (p === false || p === exports.GLOBSTAR) {
          return false;
        }
        let hit: boolean;
        if (typeof p === "string") {
          hit = f === p;
          this.debug("string match", p, f, hit);
        } else {
          hit = (p as RegExp).test(f);
          this.debug("pattern match", p, f, hit);
        }
        if (!hit) return false;
      }
      if (fi === fl && pi === pl) {
        return true;
      } else if (fi === fl) {
        return partial;
      } else if (pi === pl) {
        return fi === fl - 1 && file[fi] === "";
      } else {
        throw new Error("wtf?");
      }
    }
    braceExpand() {
      return (0, exports.braceExpand)(this.pattern, this.options);
    }
    parse(pattern: string): PatternPart | false {
      (0, assert_valid_pattern_js_1.assertValidPattern)(pattern);
      const options = this.options;
      if (pattern === "**") return exports.GLOBSTAR;
      if (pattern === "") return "";
      let m: RegExpMatchArray | null;
      let fastTest: ((file: string) => boolean) | null = null;
      if ((m = pattern.match(starRE))) {
        fastTest = options.dot ? starTestDot : starTest;
      } else if ((m = pattern.match(starDotExtRE))) {
        fastTest = (
          options.nocase
            ? options.dot
              ? starDotExtTestNocaseDot
              : starDotExtTestNocase
            : options.dot
              ? starDotExtTestDot
              : starDotExtTest
        )(m[1]);
      } else if ((m = pattern.match(qmarksRE))) {
        fastTest = (
          options.nocase
            ? options.dot
              ? qmarksTestNocaseDot
              : qmarksTestNocase
            : options.dot
              ? qmarksTestDot
              : qmarksTest
        )(m);
      } else if ((m = pattern.match(starDotStarRE))) {
        fastTest = options.dot ? starDotStarTestDot : starDotStarTest;
      } else if ((m = pattern.match(dotStarRE))) {
        fastTest = dotStarTest;
      }
      const re = ast_js_1.AST.fromGlob(pattern, this.options).toMMPattern();
      if (fastTest && typeof re === "object") {
        Reflect.defineProperty(re, "test", { value: fastTest });
      }
      return re;
    }
    makeRe() {
      const regexp = this.regexp;
      if (regexp || regexp === false) return regexp;
      const set = this.set;
      if (!set.length) {
        this.regexp = false;
        return this.regexp;
      }
      const options = this.options;
      const twoStar = options.noglobstar ? star : options.dot ? twoStarDot : twoStarNoDot;
      const flags = new Set(options.nocase ? ["i"] : []);
      let re = set
        .map(pattern => {
          const pp = pattern.map(p => {
            if (p instanceof RegExp) {
              for (const f of p.flags.split("")) flags.add(f);
            }
            return typeof p === "string"
              ? regExpEscape(p)
              : p === exports.GLOBSTAR
                ? exports.GLOBSTAR
                : (p as MinimatchRegExp)._src;
          });
          pp.forEach((p, i) => {
            const next = pp[i + 1];
            const prev = pp[i - 1];
            if (p !== exports.GLOBSTAR || prev === exports.GLOBSTAR) {
              return;
            }
            if (prev === void 0) {
              if (next !== void 0 && next !== exports.GLOBSTAR) {
                pp[i + 1] = "(?:\\/|" + twoStar + "\\/)?" + (next as string);
              } else {
                pp[i] = twoStar;
              }
            } else if (next === void 0) {
              pp[i - 1] = (prev as string) + "(?:\\/|\\/" + twoStar + ")?";
            } else {
              const GLOBSTAR = exports.GLOBSTAR;
              if (next !== GLOBSTAR) {
                pp[i - 1] = (prev as string) + "(?:\\/|\\/" + twoStar + "\\/)" + (next as string);
                pp[i + 1] = GLOBSTAR;
              }
            }
          });
          const filtered = pp.filter(p => p !== exports.GLOBSTAR);
          let filteredLength: number;
          if (this.partial && (filteredLength = filtered.length) >= 1) {
            const prefixes: string[] = [];
            for (let i = 1; i <= filteredLength; i++) {
              prefixes.push(filtered.slice(0, i).join("/"));
            }
            return "(?:" + prefixes.join("|") + ")";
          }
          return filtered.join("/");
        })
        .join("|");
      const [open, close] = set.length > 1 ? ["(?:", ")"] : ["", ""];
      re = "^" + open + re + close + "$";
      if (this.partial) {
        re = "^(?:\\/|" + open + re.slice(1, -1) + close + ")$";
      }
      if (this.negate) re = "^(?!" + re + ").+$";
      try {
        this.regexp = new RegExp(re, [...flags].join(""));
      } catch {
        this.regexp = false;
      }
      return this.regexp;
    }
    slashSplit(p: string) {
      if (this.preserveMultipleSlashes) {
        return p.split("/");
      } else if (this.isWindows && /^\/\/[^/]+/.test(p)) {
        return ["", ...p.split(/\/+/)];
      } else {
        return p.split(/\/+/);
      }
    }
    match(f: string, partial = this.partial) {
      this.debug("match", f, this.pattern);
      if (this.comment) {
        return false;
      }
      if (this.empty) {
        return f === "";
      }
      if (f === "/" && partial) {
        return true;
      }
      const options = this.options;
      if (this.isWindows) {
        f = f.split("\\").join("/");
      }
      const ff = this.slashSplit(f);
      this.debug(this.pattern, "split", ff);
      const set = this.set;
      this.debug(this.pattern, "set", set);
      let filename = ff[ff.length - 1];
      if (!filename) {
        for (let i = ff.length - 2; !filename && i >= 0; i--) {
          filename = ff[i];
        }
      }
      for (const pattern of set) {
        let file = ff;
        if (options.matchBase && pattern.length === 1) {
          file = [filename];
        }
        const hit = this.matchOne(file, pattern, partial);
        if (hit) {
          if (options.flipNegate) {
            return true;
          }
          return !this.negate;
        }
      }
      if (options.flipNegate) {
        return false;
      }
      return this.negate;
    }
    static defaults(def: MinimatchOptions) {
      return exports.minimatch.defaults(def).Minimatch;
    }
  };
  exports.Minimatch = Minimatch;
  var ast_js_2 = require_ast();
  Object.defineProperty(exports, "AST", {
    enumerable: true,
    get: function () {
      return ast_js_2.AST;
    },
  });
  var escape_js_2 = require_escape();
  Object.defineProperty(exports, "escape", {
    enumerable: true,
    get: function () {
      return escape_js_2.escape;
    },
  });
  var unescape_js_2 = require_unescape();
  Object.defineProperty(exports, "unescape", {
    enumerable: true,
    get: function () {
      return unescape_js_2.unescape;
    },
  });
  exports.minimatch.AST = ast_js_1.AST;
  exports.minimatch.Minimatch = Minimatch;
  exports.minimatch.escape = escape_js_1.escape;
  exports.minimatch.unescape = unescape_js_1.unescape;

  // --- end vendored minimatch ---
  return (_minimatch = module.exports);
}
