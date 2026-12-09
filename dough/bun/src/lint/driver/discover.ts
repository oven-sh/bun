"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../rust/formatting.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { Records, recordsOf, recordsOver } from "../../../rust/records.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../rust/vec.ts";
import { ch, int, letters, subarray, u64 } from "dough";
import { replaceOwned } from "../../bun-core/index.ts";
import { split } from "../../bun-core/string/immutable.ts";
import { mergeSortSliceBy2 } from "../../collections/index-sort.ts";
import { OfBytes4 } from "../../common/manuals.ts";
import { ThrownFatal, ThrownVecU8 } from "../../common/records.ts";
import { SEARCH_TABLE } from "../../common/tables.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import type { Pattern } from "../../glob/pattern.ts";
import { globParent, isGlob as scanIsGlob } from "../../glob/scan.ts";
import type { Severity } from "../context.ts";
import type { BunfigPlugin, BunfigRule } from "./bunfig.ts";
import { Options, type Override, type ToolSpecificFlag, type Wildcard } from "./cli.ts";
import { Flavor, type Loaded, Loader, inheritFrameworks, readFrameworks } from "./configs.ts";
import type { Framework } from "./embedded.ts";
import { hasEslintrcFile } from "./eslintrc.ts";
import { exclusionsMatches, exclusionsPush } from "./fmt/files.ts";
import { type Entry, Kind, type Listing, kind as driverFsKind, kindAndSize, linkTargetKind, list, realPath } from "./fs.ts";
import { type Files, GitIgnores, isRoot } from "./gitignore.ts";
import { walk } from "./index.ts";
import { dropFsListing } from "./members.ts";
import type { Environment, Pool } from "./run.ts";
import { Minimatch, MinimatchOptions } from "../glob.ts";
import type { Host } from "../js-plugin/host.ts";
import { Route } from "../js-plugin/processor.ts";
import { Dotfiles, type FileConfig, FileConfigKind, type Seen } from "../linter/config/index.ts";
import type { Linter } from "../linter/index.ts";
import { NativePluginsKind } from "../linter/registry.ts";
import type { ResolvedConfig } from "../linter/resolved.ts";
import { Listed } from "../modules.ts";
import { basename, dirname, fromNative, inside, isAtOrInside, join, relative as lintPathsRelative, resolve, toNative } from "../paths.ts";
import type { Frameworks } from "../rule.ts";
import { type Cow, CowKind, cowDeref } from "../../model/alloc/borrow.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import "../../model/rustc-hash.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { LazyLock } from "../../model/std/sync/lazy-lock.ts";
import type { Json } from "../../sema/json.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { GuardedBy } from "../../threading/guarded.ts";

const WERE_FOUND_PLEASE: Bytes = letters('" were found.\nPlease check for typing mistakes in the pattern.');

const COULD_NOT_FIND: Bytes = letters("Could not find config file.\n  No eslint.config.* was found next to ");

const YOU_ARE_LINTING: Bytes = letters(
  'You are linting "$", but all of the files matching the glob pattern "$" are ignored.\n\nIf you don\'t want to lint these files, remove the pattern "$" from the list of arguments.\n\nIf you do want to lint these files, explicitly list one or more of the files from this glob that you\'d like to lint to see more details about why they are ignored.\n\n  * If the file is ignored because of a matching ignore pattern, check global ignores in your config file.\n    https://eslint.org/docs/latest/use/configure/ignore\n\n  * If the file is ignored because no matching configuration was supplied, check file patterns in your config file.\n    https://eslint.org/docs/latest/use/configure/configuration-files#specify-files-with-arbitrary-extensions\n\n  * If the file is ignored because it is located outside of the base path, change the location of your config file to be in a parent directory.',
);

/** A file's status under the configuration: ESLint's `getConfigStatus`. */
export const enum StatusKind {
  Matched,
  Ignored,
  External,
  Unconfigured,
}
export type Status =
  | { readonly kind: StatusKind.Matched; readonly value: Pinned<ResolvedConfig> }
  | { readonly kind: StatusKind.Ignored }
  | { readonly kind: StatusKind.External }
  | { readonly kind: StatusKind.Unconfigured };

export function statusFrom(config: FileConfig): Status {
  switch (config.kind) {
    case FileConfigKind.Matched: {
      const config2 = config.value;
      return { kind: StatusKind.Matched, value: config2 };
    }
    case FileConfigKind.Ignored:
      return { kind: StatusKind.Ignored };
    case FileConfigKind.External:
      return { kind: StatusKind.External };
    case FileConfigKind.Unconfigured:
      return { kind: StatusKind.Unconfigured };
  }
}

/** A file to lint, or one that was passed on the command line but isn't linted. */
export class Target implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    /** Size in bytes when it was found. */
    public size: u64,
    public loaded: Pinned<Loaded>,
    public status: Status,
  ) {}

  moved(): Target {
    return new Target(this.path.moved(), this.size, this.loaded, this.status);
  }

  become(this: Pinned<Target>, other: Target): void {
    this.path.become(other.path);
    this.size = other.size;
    this.loaded = other.loaded;
    this.status = other.status;
  }

  /** Its `Framework`, if its embedded scripts are what gets linted. */
  framework(this: Pinned<Target>): Framework | null {
    return this.loaded.framework(this.path.bytes());
  }

  /** How it's linted. */
  route(this: Pinned<Target>): Route {
    "use inline";
    const status = this.status;
    if (status.kind === StatusKind.Matched) {
      const config = status.value;
      return this.loaded.routes(config, this.path.bytes());
    }
    return Route.Native;
  }
}

/** A pattern, relative to the directory being searched. */
const enum MatcherKind {
  /** `**` */
  Everything,
  Pattern,
}
type Matcher = { readonly kind: MatcherKind.Everything } | { readonly kind: MatcherKind.Pattern; readonly value: Minimatch };

function newMatcher(relative: Bytes): Matcher {
  "use inline";
  if (isText(relative, "**")) return { kind: MatcherKind.Everything };
  // `src/!(a).js` is searched for as `!(a).js`. Without `nonegate`, minimatch would read that as the
  // negation of `(a).js`.
  return {
    kind: MatcherKind.Pattern,
    value: Minimatch.with(
      relative,
      new MinimatchOptions(
        /* dot */ true,
        /* nocomment */ false,
        /* nonegate */ true,
        /* flipNegate */ false,
        /* matchBase */ false,
        /* nocase */ false,
        /* noext */ false,
        /* isVersion3 */ false,
      ),
    ),
  };
}

/** True if something in the directory could match. */
function matcherMatchesPartially(self: Matcher, relative: Bytes): boolean {
  "use inline";
  if (self.kind === MatcherKind.Everything) return true;
  return self.value.mayMatchInside(relative);
}

function matcherMatches(self: Matcher, relative: Bytes): boolean {
  "use inline";
  if (self.kind === MatcherKind.Everything) return true;
  return self.value.matches(relative);
}

/** An argument that is a directory or a pattern. */
class Wanted implements Value {
  constructor(
    /** Absolute. */
    readonly pattern: Inline<Pinned<Buf>>,
    /** As written. */
    readonly raw: Inline<Pinned<Buf>>,
    /**
     * True if it's a pattern. ESLint 8 lints everything a pattern matches, but in a directory only what it has `files`
     * for.
     */
    public isGlob: boolean,
  ) {}

  moved(): Wanted {
    return new Wanted(this.pattern.moved(), this.raw.moved(), this.isGlob);
  }

  become(this: Pinned<Wanted>, other: Wanted): void {
    this.pattern.become(other.pattern);
    this.raw.become(other.raw);
    this.isGlob = other.isGlob;
  }
}

/** ESLint's `GlobSearch`, plus the directory. */
class Search implements Value {
  constructor(
    readonly basePath: Inline<Pinned<Buf>>,
    /** `dotfilesFor` of the arguments. */
    public dotfiles: Dotfiles,
    readonly patterns: Inline<Pinned<Records<Wanted>>>,
  ) {}

  moved(): Search {
    return new Search(this.basePath.moved(), this.dotfiles, this.patterns.moved());
  }

  become(this: Pinned<Search>, other: Search): void {
    this.basePath.become(other.basePath);
    this.dotfiles = other.dotfiles;
    this.patterns.become(other.patterns);
  }
}

/**
 * ESLint 8's `dotfilesPattern`: checks whether a path segment in `argument` starts with a dot and is neither `.` nor
 * `..`.
 */
function dotfilesFor(argument: Bytes): Dotfiles {
  const iterator = split(argument, letters("/"));
  let found: boolean = false;
  for (let name = iterator.iteratorNext(); name !== null; name = iterator.iteratorNext()) {
    if (name.length >= 2 && name[0] === ch(".") && !(name[1] === 46 || name[1] === 92)) {
      found = true;
      break;
    }
  }
  if (found) return Dotfiles.Linted;
  return Dotfiles.AsConfigured;
}

/** A directory on the path from a search's starting directory to a listed directory. */
class Trail implements Value {
  constructor(
    /** Its real path, with symlinks resolved. */
    readonly real: Inline<Pinned<Buf>>,
    /** The directory it was found in. `null` if the search starts here. */
    readonly above: Pinned<Trail> | null,
  ) {}

  /** True if the directory at the real path `real` is on this path. */
  has(this: Pinned<Trail>, real: Bytes): boolean {
    const room = pinned(
      new Successors<Pinned<Trail>>(this, it => {
        return it.above;
      }),
    );
    let found: boolean = false;
    for (let next = room.iteratorNext(); next !== null; next = room.iteratorNext()) {
      if (isSame(next.real.bytes(), real)) {
        found = true;
        break;
      }
    }
    return found;
  }
}

/** A directory to list. */
export class Directory implements Value {
  constructor(
    readonly path: Inline<Pinned<Buf>>,
    public trail: Pinned<Trail>,
    /** Relative to the directory being searched. Empty for that directory. */
    readonly relative: Inline<Pinned<Buf>>,
    /** Its parent directory's configuration or, for the directory being searched, its own. */
    public inherited: Pinned<Loaded>,
    /** `inherited`'s `Seen` for this directory, if it's already known. */
    public seen: Seen | null,
    /**
     * The ignore files in its parent directories and, for the directory being searched, also its own. They're only
     * read where they apply.
     */
    public ignores: Files,
    /**
     * True if `inherited` ignores it. It's then only read for the oxlint configuration files in and below it, each of
     * which is the only config consulted for the files it's nearest to.
     */
    public isHidden: boolean,
    /** `Loader.detectFrameworks` of the parent directory, or of the directory itself if it's the search root. */
    public frameworks: Frameworks,
  ) {}

  moved(): Directory {
    return new Directory(
      this.path.moved(),
      this.trail,
      this.relative.moved(),
      this.inherited,
      this.seen,
      this.ignores,
      this.isHidden,
      this.frameworks,
    );
  }

  become(this: Pinned<Directory>, other: Directory): void {
    this.path.become(other.path);
    this.trail = other.trail;
    this.relative.become(other.relative);
    this.inherited = other.inherited;
    this.seen = other.seen;
    this.ignores = other.ignores;
    this.isHidden = other.isHidden;
    this.frameworks = other.frameworks;
  }
}

function noFilesFound(pattern: Bytes): Buf {
  "use inline";
  return concat(letters('No files matching the pattern "'), pattern, WERE_FOUND_PLEASE);
}

/** The error Node's `fs.statSync(path)` throws. */
function cannotFollow(code: string, label: string, path: Bytes): Buf {
  const path2 = pinned(toNative(Buf.of(path)));
  const parts: Lasting<Bytes[]> = [bytesNear(code), letters(": "), bytesNear(label), letters(", stat '"), path2.bytes(), letters("'")];
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  return all.moved();
}

/** ESLint 8's `statSafeSync`: `null` if nothing exists at `path`. */
function eslint8StatError(error: Pinned<SysErrorError>, path: Bytes): Pinned<Buf> | null {
  const uvCodeLabel = error.uvCodeLabel();
  if (uvCodeLabel === null) return null;
  const [code, label] = uvCodeLabel;
  return error.getErrno() !== SystemErrno.ENOENT ? cannotFollow(code, label, path) : null;
}

/** ESLint's `assertConfigurationExists`, for the file at `path`. */
function configFileMissing(path: Bytes): Buf {
  const path2 = pinned(toNative(Buf.of(path)));
  return concat(COULD_NOT_FIND, path2.bytes(), letters(" or in a parent directory."));
}

function allFilesIgnored(pattern: Bytes): Buf {
  "use inline";
  //eslint.org/docs/latest/use/configure/ignore
  //eslint.org/docs/latest/use/configure/configuration-files#specify-files-with-arbitrary-extensions
  return replaceOwned(YOU_ARE_LINTING, letters("$"), pattern);
}

/** ESLint's `globMatch`: true if any file at all matches. */
function matchesAnyFile(basePath: Bytes, matcher: Matcher): boolean {
  const pending = pinned(vecOf<[Pinned<Buf>, Pinned<Buf>]>([[Buf.of(basePath), new Buf()]]));
  while (pending.length > 0) {
    const [path, relative] = pending.pop();
    const listing = list(path.bytes());
    let entrys: Pinned<Records<Entry>>;
    if (listing !== null) {
      const f = (it: Pinned<Listing>): Pinned<Records<Entry>> => {
        try {
          return it.entries;
        } finally {
          dropFsListing(it);
        }
      };
      entrys = f(listing);
    } else {
      entrys = new Records<Entry>();
    }
    for (const entry of entrys.all()) {
      const relative2 = relative.length === 0 ? pinned(entry.name.clone()) : pinned(join(relative.bytes(), entry.name.bytes()));
      if (entry.isDirectory) {
        if (matcherMatchesPartially(matcher, relative2.bytes())) pending.push([join(path.bytes(), entry.name.bytes()), relative2]);
      } else if (matcherMatches(matcher, relative2.bytes())) {
        return true;
      }
    }
  }
  return false;
}

/**
 * ESLint's `globSearch`. Adds the files to `found`. Returns the index of the first pattern that didn't match any file
 * with a configuration.
 */
function discoverSearch(
  loader: Pinned<Loader>,
  pool: Pool,
  search: Pinned<Search>,
  exclusions: Pinned<Records<Pattern>>,
  areAllInRepositories: () => boolean,
  found: Pinned<Records<Target>>,
): usize | null {
  const all = search.patterns.all();
  const matchers = pinned(new Vec<Matcher>());
  matchers.reserve(all.length);
  for (const item of all) matchers.push(newMatcher(lintPathsRelative(search.basePath.bytes(), item.pattern.bytes()).bytes()));
  const matchesEverything = matchers.all().every(x => x.kind === MatcherKind.Everything);
  const dotfiles = search.dotfiles;
  const isMatched = mappedList<Matcher, boolean>(matchers.all(), item => false);
  const registry = loader.linter.registry;
  const allFound = GuardedBy.new<Pinned<Records<Target>>, never>(pinned(found.taken()));
  let root: Pinned<Directory> | null = null;
  if (driverFsKind(search.basePath.bytes()) === Kind.Directory) {
    const inherited = loader.forDirectory(search.basePath.bytes());
    // From here on, a directory is only listed if it isn't ignored. ESLint always lists the starting directory,
    // because the base path can be further down.
    const isHidden =
      inherited.config.isDirectoryIgnored(search.basePath.bytes(), dotfiles) && !inherited.config.isOutside(search.basePath.bytes());
    const name = basename(search.basePath.bytes());
    if (!isHidden || loader.looksForConfigurationsIn(inherited, name)) {
      const ignores = loader.ignoreFilesAt(search.basePath.bytes(), inherited, areAllInRepositories);
      if (ignores !== null) {
        const real = realPath(search.basePath.bytes());
        if (loader.collectsTsconfigs()) {
          using made = loader.searchedFrom.lock();
          made.unsynchronizedValue.push(search.basePath.clone());
        }
        const path = pinned(search.basePath.clone());
        const trail = pinned(new Trail(real !== null ? real.moved() : search.basePath.clone(), null));
        const frameworks = loader.detectFrameworks(inherited, search.basePath.bytes());
        root = new Directory(path.moved(), trail, /* relative */ new Buf(), inherited, /* seen */ null, ignores, isHidden, frameworks);
      }
    }
  }
  const visit = (directory: Pinned<Directory>, awaitTurn: () => boolean): Pinned<Records<Directory>> => {
    const listing = list(directory.path.bytes());
    if (listing === null) return new Records<Directory>();
    using listing2: Pinned<Listing> = listing;
    const entries = pinned(listing.entries.taken());
    if (loader.collectsTsconfigs()) {
      // TypeScript reads one even if an ignore file excludes it. The consumer knows whether file names are
      // case-sensitive here.
      for (const entry of entries.all()) {
        if (entry.isDirectory) continue;
        if (!SEARCH_TABLE.some(x => eqIgnoreAsciiCase(entry.name.bytes(), x))) continue;
        awaitTurn();
        using made = loader.tsconfigs.lock();
        made.unsynchronizedValue.push(join(directory.path.bytes(), entry.name.bytes()));
      }
    }
    const x = directory.relative.length === 0;
    let own: Pinned<Loaded>;
    if (x) {
      own = directory.inherited;
    } else {
      const entrys = entries.all();
      const inherited = directory.inherited;
      const vec = pinned(new Vec<Bytes>());
      for (const entry of entrys) {
        if (entry.isDirectory) continue;
        vec.push(entry.name.bytes());
      }
      own = loader.forListedDirectory(directory.path.bytes(), vec.all(), inherited, awaitTurn);
    }
    const own2 = own;
    // ESLint looks up the configuration for anything that isn't a directory, whatever its name.
    const lacksFile = loader.lacksEslintConfigFile(own2);
    if (lacksFile) {
      const file = entries.all().find(item => !item.isDirectory) ?? null;
      if (file !== null) {
        const path = pinned(join(directory.path.bytes(), file.name.bytes()));
        throw new ThrownFatal(configFileMissing(path.bytes()));
      }
    }
    const isHidden = directory.isHidden && own2 === directory.inherited;
    // The listing already tells us whether there's a package.json, so most directories inherit the answer.
    const detects = directory.relative.length !== 0 && own2.flavor === Flavor.BuiltIn;
    const decides = detects && entries.all().some(x => isText(x.name.bytes(), "package.json"));
    const packageFrameworks = decides ? readFrameworks(directory.path.bytes()) : undefined;
    const ownFrameworks = packageFrameworks !== undefined ? packageFrameworks : null;
    const isRepositoryRoot = detects && entries.all().some(x => isText(x.name.bytes(), ".git") || isText(x.name.bytes(), ".jj"));
    const frameworks = inheritFrameworks(directory.frameworks, ownFrameworks, isRepositoryRoot);
    const readsIgnoreFiles = loader.readsIgnoreFiles(own2);
    let ignores = directory.ignores;
    if (readsIgnoreFiles && !loader.readsIgnoreFiles(directory.inherited)) {
      // Ignore files start to apply here.
      const own = loader.ignoreFilesAt(directory.path.bytes(), own2, areAllInRepositories);
      if (own !== null) ignores = own;
      else return new Records<Directory>();
    } else if (readsIgnoreFiles && directory.relative.length !== 0) {
      const has = (name: Bytes): boolean => {
        return entries.all().some(x => isSame(x.name.bytes(), name));
      };
      ignores = ignores.andIn(directory.path.bytes(), loader.ignoreFileName(own2), has);
    }
    const files = pinned(new Records<Target>());
    const directories = pinned(new Records<Directory>());
    const directorySeen = directory.seen;
    const seen = directorySeen !== null && own2 === directory.inherited ? directorySeen : own2.config.see(directory.path.bytes());
    const within = pinned(own2.config.within(directory.path.bytes(), seen));
    const within2 = pinned(within.withFrameworks(frameworks));
    for (const entry of entries.all()) {
      const path = pinned(join(directory.path.bytes(), entry.name.bytes()));
      let real: Pinned<Buf> | null = null;
      let isLoop: boolean = false;
      // ESLint treats a link as a file, and finds out what it is when it reads it. ESLint 8 and oxlint
      // resolve the link and follow it. As in the `ignore` crate, which oxlint walks with, a loop is a link
      // to one of the directories on the path from the search's starting directory.
      if (entry.isLink && own2.flavor !== Flavor.Eslint) {
        const caught2 = caught(() => linkTargetKind(path.bytes()), ThrownSysErrorError);
        if (!(caught2 instanceof ThrownSysErrorError) && caught2 !== null && caught2 === Kind.Directory) {
          const end = realPath(path.bytes());
          if (end === null) continue;
          isLoop = directory.trail.has(end.bytes());
          if (isLoop && own2.flavor !== Flavor.EslintRc) continue;
          real = end as Pinned<Buf> | null;
          entry.isDirectory = true;
        } else if (!!(caught2 instanceof ThrownSysErrorError)) {
          if (!(caught2 instanceof ThrownSysErrorError)) unreachable();
          const error = caught2.error;
          // ESLint 8 throws regardless of the link's name.
          if (own2.flavor === Flavor.EslintRc) {
            const thrown = eslint8StatError(error, path.bytes());
            if (thrown !== null) throw new ThrownFatal(thrown);
          }
          // A dangling link is skipped.
          continue;
        }
      }
      if (readsIgnoreFiles && ignores.isIgnored(path.bytes(), entry.isDirectory)) continue;
      if (exclusionsMatches(exclusions, loader.environment.cwd.bytes(), path.bytes())) continue;
      const x = directory.relative.length === 0;
      const relative =
        !entry.isDirectory && matchesEverything
          ? pinned(new Buf())
          : x
            ? pinned(entry.name.clone())
            : pinned(join(directory.relative.bytes(), entry.name.bytes()));
      if (entry.isDirectory) {
        if (!matchers.all().some(x => matcherMatchesPartially(x, relative.bytes()))) continue;
        const cwd = loader.environment.cwd.bytes();
        const isHidden2 = isHidden || within2.isDirectoryIgnored(path.bytes(), dotfiles) || (lacksFile && !isAtOrInside(cwd, path.bytes()));
        if (!isHidden2 || loader.looksForConfigurationsIn(own2, entry.name.bytes())) {
          // ESLint 8 keeps following the loop until the system returns ELOOP.
          if (isLoop) {
            const label = "too many symbolic links encountered";
            throw new ThrownFatal(cannotFollow("ELOOP", label, path.bytes()));
          }
          const real2 = real ?? pinned(join(directory.trail.real.bytes(), entry.name.bytes()));
          const seen = within2.seeChild(path.bytes());
          const trail = pinned(new Trail(real2.moved(), directory.trail));
          directories.push(
            new Directory(path.moved(), trail, relative.moved(), /* inherited */ own2, seen, ignores, isHidden2, frameworks),
          );
        }
        continue;
      }
      if (isHidden) continue;
      // The file's configuration as a file in a directory, and as a file selected by an ESLint 8 pattern.
      const config: Gc<Ref<FileConfig | null>> = new Ref<FileConfig | null>(null);
      const selected: Gc<Ref<FileConfig | null>> = new Ref<FileConfig | null>(null);
      const matchers2 = matchers.all();
      const wanteds = search.patterns.all();
      const count = Math.min(matchers2.length, wanteds.length);
      const all = isMatched.all();
      const count2 = Math.min(count, all.length);
      for (let i = 0; i < count2; i++) {
        const matcher = matchers2[i];
        const wanted = wanteds[i];
        const selects = wanted.isGlob && own2.flavor === Flavor.EslintRc;
        const config2 = selects ? selected : config;
        // The rest only matters until the pattern is known to match something.
        if ((config2.value !== null && all[i]) || !matcherMatches(matcher, relative.bytes())) continue;
        if (config2.value === null) config2.value = within2.get(registry, path.bytes(), dotfiles, selects);
        if (config2.value.kind === FileConfigKind.Matched) all[i] = true;
      }
      const fileConfig = selected.value ?? config.value;
      if (fileConfig !== null && fileConfig.kind === FileConfigKind.Matched) {
        const config = fileConfig.value;
        const size = listing.sizeOf(entry.name.bytes());
        if (size !== null) files.push(new Target(path.moved(), size, /* loaded */ own2, { kind: StatusKind.Matched, value: config }));
      }
    }
    if (files.length !== 0) {
      using made = allFound.lock();
      made.unsynchronizedValue.add(files.all());
      files.length = 0;
    }
    return directories;
  };
  let walked: true | ThrownFatal;
  try {
    if (root !== null) walk(pool, root, visit);
    walked = true;
  } catch (e) {
    if (!(e instanceof ThrownFatal)) throw e;
    walked = e;
  }
  found.become(pinned(allFound.getMut().taken()));
  if (walked instanceof ThrownFatal) throw walked;
  const isMatchedAll = isMatched.all();
  return positionFrom(0, isMatchedAll.length, i => !isMatchedAll[i]);
}

/**
 * Returns what ESLint 8 and 9's `new FileEnumerator({ extensions }).iterateFiles(patterns)` yields. It searches from
 * the working directory using ESLint 8's configuration files, regardless of the run's own configuration and command
 * line. Sorted by path. `Err` has the message of the error it throws.
 */
export function listAsEslint8(
  given: [Linter, Pinned<Environment>, Pinned<Host>],
  pool: Pool,
  patterns: Lasting<Bytes[]>,
  extensions: Lasting<Bytes[]>,
): Vec<Listed> {
  const [linter, environment, jsPlugins] = given;
  const ext = mappedList<Bytes, Pinned<Buf>>(extensions, item => Buf.of(item));
  const options = pinned(
    new Options(
      /* patterns */ new Vec<Pinned<Buf>>(),
      /* config */ null,
      /* configLookup */ true,
      /* flavor */ null,
      new Vec<ToolSpecificFlag>(),
      ext,
      /* global */ new Vec<Pinned<Buf>>(),
      /* globals */ new Vec<[Pinned<Buf>, Json]>(),
      /* parser */ null,
      /* parserOptions */ new Vec<[Pinned<Buf>, Json]>(),
      /* settings */ new Vec<[Pinned<Buf>, Json]>(),
      /* plugin */ new Vec<Pinned<Buf>>(),
      new Vec<BunfigPlugin>(),
      /* rule */ new Vec<[Pinned<Buf>, Json]>(),
      new Records<BunfigRule>(),
      /* bunfig */ Buf.ofText("bunfig.toml"),
      /* hasBunfigSection */ false,
      /* isBunfigFromFlag */ false,
      /* configIsFromBunfig */ false,
      /* suppressionsLocationIsFromFlag */ false,
      /* wildcards */ new Vec<Wildcard>(),
      /* overrides */ new Records<Override>(),
      /* commandLineOptions */ null,
      /* fix */ false,
      /* fixDryRun */ false,
      /* fixType */ null,
      /* ignore */ true,
      /* ignorePattern */ new Vec<Pinned<Buf>>(),
      /* bunfigIgnorePatternCount */ 0,
      /* only */ null,
      /* stdin */ false,
      /* stdinFilename */ null,
      /* quiet */ false,
      /* maxWarnings */ -1n,
      /* outputFile */ null,
      /* format */ null,
      /* color */ null,
      /* inlineConfig */ true,
      /* reportUnusedDisableDirectives */ false,
      /* reportUnusedDisableDirectivesSeverity */ null,
      /* reportUnusedInlineConfigs */ null,
      /* errorOnUnmatchedPattern */ true,
      /* exitOnFatalError */ false,
      /* warnIgnored */ true,
      /* passOnNoPatterns */ false,
      /* printConfig */ null,
      /* doctor */ false,
      /* suppressAll */ false,
      /* suppressRule */ null,
      /* suppressionsLocation */ null,
      /* pruneSuppressions */ false,
      /* passOnUnprunedSuppressions */ false,
      /* envInfo */ false,
      /* version */ false,
      /* help */ false,
      /* ignoredFlags */ new Vec<Bytes>(),
      /* fixSuggestions */ false,
      /* fixDangerously */ false,
      /* fixSafely */ false,
      /* rules */ false,
      /* explain */ null,
      /* plugins */ new Vec<[Bytes, boolean]>(),
      /* typeAware */ null,
      /* inferGlobals */ null,
      /* infersGlobalsByOptions */ false,
      /* tsconfig */ null,
      /* threads */ 0,
      /* timing */ false,
      /* all */ false,
      /* listFiles */ false,
      /* init */ false,
      /* typeCheck */ false,
      /* cwd */ null,
      /* filters */ new Vec<[Severity, Pinned<Buf>]>(),
      /* denyWarnings */ false,
      /* silent */ false,
      /* ignorePath */ null,
      /* bunfigIgnoreFileName */ null,
      /* pipes */ new Vec<[Pinned<Buf>, Pinned<Buf>]>(),
      /* disableNestedConfig */ false,
      /* allowUnsupported */ false,
      /* nativePluginRules */ { kind: NativePluginsKind.All },
      /* bunFormatDefaults */ null,
      /* eslintrc */ true,
      /* env */ new Vec<Pinned<Buf>>(),
      /* rulesdir */ new Vec<Pinned<Buf>>(),
      /* resolvePluginsRelativeTo */ null,
    ),
  );
  const loader = pinned(Loader.forEslint8(linter, options, environment, jsPlugins));
  const patterns2 = mappedList<Bytes, Pinned<Buf>>(patterns, item => Buf.of(item));
  let targets: Pinned<Records<Target>>;
  try {
    targets = findFiles(loader, pool, patterns2.all(), true);
  } catch (e) {
    if (!(e instanceof ThrownFatal)) throw e;
    throw new ThrownVecU8(e.error);
  }
  mergeSortSliceBy2(targets.all(), (a: Pinned<Target>, b: Pinned<Target>): int => orderOfBytes(a.path.bytes(), b.path.bytes()));
  // `ConfigurationNotFoundError`
  let left = targets.all();
  let directory: Bytes | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const it = dirname(left2[0].path.bytes());
    let next: Bytes | null = it;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let holds: boolean = false;
    for (let item = next2(); item !== null; item = next2()) {
      if (hasEslintrcFile(item)) {
        holds = true;
        break;
      }
    }
    if (!holds) {
      directory = it;
      break;
    }
  }
  if (directory !== null) throw new ThrownVecU8(concat(letters("No ESLint configuration found in "), directory, letters(".")));
  const targets2 = targets.all();
  const vec = pinned(new Vec<Listed>());
  for (const item of targets2) {
    const f = (it: Pinned<Target>): Listed | null => {
      const status = it.status;
      let isIgnored: boolean;
      switch (status.kind) {
        case StatusKind.Matched:
          isIgnored = false;
          break;
        case StatusKind.Ignored:
          isIgnored = true;
          break;
        case StatusKind.External:
        case StatusKind.Unconfigured:
          return null;
      }
      return new Listed(it.path);
    };
    const listed = f(item);
    if (listed === null) continue;
    vec.push(listed);
  }
  return vec.moved();
}

/**
 * Splits the arguments in `patterns` into those that select files and those that exclude files. An argument excludes
 * files if it starts with `!` and no file or directory has that name, as in `bun fmt`. ESLint rejects these arguments
 * and oxlint ignores them. If every argument is an exclusion, oxfmt searches the working directory, so a run with an
 * oxlint config does too.
 */
function splitExclusions(
  loader: Pinned<Loader>,
  patterns: Lasting<Pinned<Buf>[]>,
): [Cow<Lasting<Pinned<Buf>[]>, Pinned<Vec<Pinned<Buf>>>>, Pinned<Records<Pattern>>] {
  const exclusions = pinned(new Records<Pattern>());
  if (!patterns.some(x => startsWithText(x.bytes(), "!"))) return [{ kind: CowKind.Borrowed, value: patterns }, exclusions];
  const cwd = loader.environment.cwd;
  const selecting = pinned(new Vec<Pinned<Buf>>());
  for (const rawPattern of patterns) {
    const pattern = pinned(fromNative(rawPattern.bytes()));
    const rest = stripPrefix(pattern.bytes(), "!");
    if (rest !== null && driverFsKind(resolve(cwd.bytes(), pattern.bytes()).bytes()) === null) exclusionsPush(exclusions, rest);
    else selecting.push(rawPattern.clone());
  }
  if (selecting.length === 0) {
    const result = caught(() => loader.forDirectory(cwd.bytes()), ThrownFatal);
    if (!(result instanceof ThrownFatal) && result.flavor === Flavor.Oxlint) selecting.push(Buf.ofText("."));
  }
  return [{ kind: CowKind.Owned, value: selecting }, exclusions];
}

/** ESLint's `findFiles`. `patterns` is the list of arguments. The files are in no particular order, without duplicates. */
export function findFiles(
  loader: Pinned<Loader>,
  pool: Pool,
  patterns: Lasting<Pinned<Buf>[]>,
  errorOnUnmatchedPattern: boolean,
): Records<Target> {
  const cwd = loader.environment.cwd;
  const first = patterns.length > 0 ? patterns[0] : null;
  const [partsPatterns, exclusions] = splitExclusions(loader, patterns);
  const patterns2 = cowDeref<Pinned<Buf>>(partsPatterns);
  if (patterns2.length === 0 && errorOnUnmatchedPattern && first !== null) throw new ThrownFatal(noFilesFound(first.bytes()));
  const found = pinned(new Records<Target>());
  const searches = pinned(recordsOver(recordsOf<Search>([new Search(cwd.clone(), Dotfiles.AsConfigured, new Records<Wanted>())])));
  // This has to happen before any configuration lookup.
  for (const pattern of patterns2) {
    const path = pinned(resolve(cwd.bytes(), fromNative(pattern.bytes()).bytes()));
    const kind2 = driverFsKind(path.bytes());
    if (kind2 !== null && kind2 === Kind.File) loader.withName(dirname(path.bytes()));
    else if (kind2 !== null && kind2 === Kind.Directory) loader.withName(path.bytes());
  }
  let missing: Pinned<Buf> | null = null;
  let excludedArgument: Pinned<Buf> | null = null;
  for (const pattern of patterns2) {
    const pattern2 = pinned(fromNative(pattern.bytes()));
    const path = pinned(resolve(cwd.bytes(), pattern2.bytes()));
    const existing = kindAndSize(path.bytes());
    if (existing === null) {
      const result = caught(() => linkTargetKind(path.bytes()), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const thrown = eslint8StatError(result.error, path.bytes());
        if (thrown !== null) {
          const basePath = dirname(path.bytes());
          const loaded = caught(() => loader.forDirectory(basePath), ThrownFatal);
          if (!(loaded instanceof ThrownFatal) && loaded.flavor === Flavor.EslintRc) throw new ThrownFatal(thrown);
        }
      }
    }
    if (existing !== null && existing[0] === Kind.File && exclusionsMatches(exclusions, cwd.bytes(), path.bytes())) {
      if (excludedArgument === null) excludedArgument = pattern2;
    } else if (existing !== null && existing[0] === Kind.File) {
      const size = existing[1];
      const loaded = loader.forDirectory(dirname(path.bytes()));
      if (loader.lacksEslintConfigFile(loaded)) throw new ThrownFatal(configFileMissing(path.bytes()));
      const status: Status = loader.ignoresNamedFile(pattern2.bytes(), path.bytes(), loaded)
        ? { kind: StatusKind.Ignored }
        : statusFrom(loader.configOf(loaded, path.bytes()));
      found.push(new Target(path.moved(), size, loaded, status));
    } else if (existing !== null && existing[0] === Kind.Directory) {
      const everything = pinned(join(path.bytes(), letters("**")));
      const wanted = pinned(new Wanted(everything.moved(), pattern2.moved(), false));
      const dotfilesFor2 = dotfilesFor(wanted.raw.bytes());
      let dotfiles: Dotfiles = Dotfiles.AsConfigured;
      if (dotfilesFor2 === Dotfiles.Linted) {
        const basePath = path.bytes();
        const loaded = caught(() => loader.forDirectory(basePath), ThrownFatal);
        if (!(loaded instanceof ThrownFatal) && loaded.flavor === Flavor.EslintRc) dotfiles = Dotfiles.Linted;
      }
      const all = searches.all();
      const x = positionFrom(0, all.length, i => {
        const it = all[i];
        return isSame(it.basePath.bytes(), path.bytes()) && it.dotfiles === dotfiles;
      });
      let at: usize;
      if (x !== null) {
        at = x;
      } else {
        searches.push(new Search(path.moved(), dotfiles, new Records<Wanted>()));
        at = searches.length - 1;
      }
      searches.room[at].patterns.push(wanted);
    } else if (existing === null && scanIsGlob(pattern2.bytes())) {
      const basePath = pinned(resolve(cwd.bytes(), globParent(pattern2.bytes()).bytes()));
      const wanted = pinned(new Wanted(path.moved(), pattern2.moved(), true));
      // Other configurations ignore it, so their arguments are searched together.
      const dotfilesFor2 = dotfilesFor(wanted.raw.bytes());
      let dotfiles: Dotfiles = Dotfiles.AsConfigured;
      if (dotfilesFor2 === Dotfiles.Linted) {
        const basePath2 = basePath.bytes();
        const loaded = caught(() => loader.forDirectory(basePath2), ThrownFatal);
        if (!(loaded instanceof ThrownFatal) && loaded.flavor === Flavor.EslintRc) dotfiles = Dotfiles.Linted;
      }
      const all = searches.all();
      const x = positionFrom(0, all.length, i => {
        const it = all[i];
        return isSame(it.basePath.bytes(), basePath.bytes()) && it.dotfiles === dotfiles;
      });
      let at: usize;
      if (x !== null) {
        at = x;
      } else {
        searches.push(new Search(basePath.moved(), dotfiles, new Records<Wanted>()));
        at = searches.length - 1;
      }
      searches.room[at].patterns.push(wanted);
    } else if (missing === null) {
      missing = pattern2;
    }
  }
  if (missing !== null && errorOnUnmatchedPattern) throw new ThrownFatal(noFilesFound(missing.bytes()));
  if (excludedArgument !== null && errorOnUnmatchedPattern) throw new ThrownFatal(allFilesIgnored(excludedArgument.bytes()));
  let unmatched: [usize, usize] | null = null;
  const areAllInRepositories = pinned(
    new LazyLock<boolean, boolean | null, boolean>(null, () => {
      const all = found.all();
      if (found.length === 0) {
        const searchs = searches.all();
        let count = 0;
        for (const search2 of searchs) {
          if (search2.patterns.length === 0) continue;
          count++;
        }
        if (count === 1) return true;
      }
      const searchs = searches.all();
      const vec = pinned(new Vec<Bytes>());
      for (const search2 of searchs) {
        if (search2.patterns.length === 0) continue;
        vec.push(search2.basePath.bytes());
      }
      let searched = vec.all();
      const vec2 = pinned(new Vec<Bytes>());
      for (const item of all) {
        if (item.status.kind === StatusKind.Ignored) continue;
        vec2.push(dirname(item.path.bytes()));
      }
      let argumentDirectories = vec2.all();
      const known = pinned(HashSet.default2<Bytes, typeof OfBytes4>(OfBytes4));
      let holds: boolean = true;
      for (;;) {
        const left = searched;
        if (left.length === 0) break;
        searched = subarray(left, 1);
        const it = left[0];
        let next: Bytes | null = it;
        const next2 = (): Bytes | null => {
          const current = next;
          if (current === null) return null;
          const parent = dirname(current);
          next = parent.length < current.length ? parent : null;
          return current;
        };
        let root: Bytes | null = null as Bytes | null;
        for (;;) {
          const it = next2();
          if (it === null) break;
          if (known.has(it) || isRoot(it)) {
            root = it;
            break;
          }
        }
        const shortest = root !== null ? root.length : USIZE_MAX;
        let nextBytes: Bytes | null = it;
        const next3 = (): Bytes | null => {
          const current = nextBytes;
          if (current === null) return null;
          const parent = dirname(current);
          nextBytes = parent.length < current.length ? parent : null;
          return current;
        };
        for (let value = next3(); value !== null; value = next3()) {
          if (value.length < shortest) break;
          known.insert(value);
        }
        if (!(root !== null || GitIgnores.aboveAndIn(it, true, true).isDirectoryIgnoredAnywhere(it))) {
          holds = false;
          break;
        }
      }
      if (!holds) return false;
      let holds2: boolean = true;
      for (;;) {
        const left = argumentDirectories;
        if (left.length === 0) break;
        argumentDirectories = subarray(left, 1);
        const it = left[0];
        let next: Bytes | null = it;
        const next2 = (): Bytes | null => {
          const current = next;
          if (current === null) return null;
          const parent = dirname(current);
          next = parent.length < current.length ? parent : null;
          return current;
        };
        let root: Bytes | null = null as Bytes | null;
        for (;;) {
          const it = next2();
          if (it === null) break;
          if (known.has(it) || isRoot(it)) {
            root = it;
            break;
          }
        }
        const shortest = root !== null ? root.length : USIZE_MAX;
        let nextBytes: Bytes | null = it;
        const next3 = (): Bytes | null => {
          const current = nextBytes;
          if (current === null) return null;
          const parent = dirname(current);
          nextBytes = parent.length < current.length ? parent : null;
          return current;
        };
        for (let value = next3(); value !== null; value = next3()) {
          if (value.length < shortest) break;
          known.insert(value);
        }
        if (root === null) {
          holds2 = false;
          break;
        }
      }
      return holds2;
    }),
  );
  const searched = pinned(new Records<Target>());
  const all = searches.all();
  for (let i = 0; i < all.length; i++) {
    const it = all[i];
    if (it.patterns.length === 0) continue;
    const pattern = discoverSearch(loader, pool, it, exclusions, () => areAllInRepositories.deref_2(), searched);
    if (pattern !== null) {
      if (unmatched === null) unmatched = [i, pattern];
    }
  }
  found.add(searched.all());
  searched.length = 0;
  if (unmatched !== null) {
    const [index, pattern] = unmatched;
    if (errorOnUnmatchedPattern) {
      const search = searches.room[index];
      const wanted = searches.room[index].patterns.room[pattern];
      const matcher = newMatcher(lintPathsRelative(search.basePath.bytes(), wanted.pattern.bytes()).bytes());
      throw new ThrownFatal(
        matchesAnyFile(search.basePath.bytes(), matcher) ? allFilesIgnored(wanted.raw.bytes()) : noFilesFound(wanted.raw.bytes()),
      );
    }
  }
  pool.sortByPath(found.all(), (it: Pinned<Target>): Bytes => it.path.bytes());
  found.dedupAt((i, k) => isSame(found.room[i].path.bytes(), found.room[k].path.bytes()));
  return found.moved();
}

/**
 * Returns the `files` that `findFiles` would find if they were on disk. `files` are absolute paths, each with the
 * size of its text. `--staged` reads them from the index. A file is included if it's an argument, is inside a
 * directory argument, or matches a pattern, and neither the config nor an ignore file excludes it.
 */
export function findFilesNotOnDisk(
  loader: Pinned<Loader>,
  patterns: Lasting<Pinned<Buf>[]>,
  files: Lasting<[Bytes, u64][]>,
): Records<Target> {
  const cwd = loader.environment.cwd;
  const [partsPatterns, exclusions] = splitExclusions(loader, patterns);
  const found = pinned(new Records<Target>());
  for (const file of files) {
    const file2 = file[0];
    let next: Bytes | null = file2;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let holds: boolean = false;
    for (let item = next2(); item !== null; item = next2()) {
      if (exclusionsMatches(exclusions, cwd.bytes(), item)) {
        holds = true;
        break;
      }
    }
    if (holds) continue;
    const found2 = cowDeref<Pinned<Buf>>(partsPatterns).some(item => {
      // A search doesn't enter an excluded directory.
      const pattern = pinned(fromNative(item.bytes()));
      const resolved = pinned(resolve(cwd.bytes(), pattern.bytes()));
      if (isAtOrInside(resolved.bytes(), file2)) return true;
      const basePath = pinned(resolve(cwd.bytes(), globParent(pattern.bytes()).bytes()));
      const it =
        scanIsGlob(pattern.bytes()) &&
        isSomeAnd(inside(basePath.bytes(), file2), inside2 =>
          matcherMatches(newMatcher(lintPathsRelative(basePath.bytes(), resolved.bytes()).bytes()), inside2),
        );
      return it;
    });
    if (!found2) continue;
    const [file3, size] = file;
    const directory = dirname(file3);
    const loaded = loader.forDirectory(directory);
    if (loader.lacksEslintConfigFile(loaded)) throw new ThrownFatal(configFileMissing(file3));
    const it = loader.ignoreFilesAt(directory, loaded, () => true);
    if (it !== null) {
      if (!it.isIgnored(file3, false)) {
        let next: Bytes | null = directory;
        const next2 = (): Bytes | null => {
          const current = next;
          if (current === null) return null;
          const parent = dirname(current);
          next = parent.length < current.length ? parent : null;
          return current;
        };
        let holds: boolean = false;
        for (let item = next2(); item !== null; item = next2()) {
          if (it.isIgnored(item, true)) {
            holds = true;
            break;
          }
        }
        if (!holds) {
          const configOf = loader.configOf(loaded, file3);
          if (configOf.kind === FileConfigKind.Matched) {
            const config = configOf.value;
            found.push(new Target(/* path */ Buf.of(file3), size, loaded, { kind: StatusKind.Matched, value: config }));
          }
        }
      }
    }
  }
  return found.moved();
}
