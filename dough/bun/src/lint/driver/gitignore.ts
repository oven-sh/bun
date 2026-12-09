"use on demand";
"use among threads";
import { Buf, stripPrefix, stripPrefixBytes } from "../../../rust/buf.ts";
import { type Bytes, cut, endsWithText, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { caught, orNull, unreachable } from "../../../rust/core.ts";
import { both, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { bitOf, ch, letters } from "dough";
import { containsChar, immutableIndexOfChar, immutableLastIndexOfChar, split } from "../../bun-core/string/immutable.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { Kind, kind as driverFsKind, namedPipesRead, read } from "./fs.ts";
import { ThrownVecU8AndSysErrorError } from "./records.ts";
import { IS_ROOT_TABLE } from "./tables.ts";
import { IgnoreOptions, IgnoreRules, Verdict } from "../ignore.ts";
import { basename, dirname, fromNative, inside as lintPathsInside, isAtOrInside, join, relative, resolve } from "../paths.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { exists } from "../../sys/index.ts";

/** The ignore files that apply in a directory: the ones in it and the ones above it. */
export class Ignores implements Value {
  constructor(
    /** The lines are relative to this directory. */
    readonly directory: Inline<Pinned<Buf>>,
    readonly rules: Inline<Pinned<IgnoreRules>>,
    /** Parsed and matched the way Prettier does it. */
    readonly matchesLikePrettier: boolean,
    /** From `info/exclude`, which doesn't apply to anything outside the working tree. */
    readonly isInfoExclude: boolean,
    readonly above: Pinned<Ignores> | null,
  ) {}

  /**
   * True if one of the leading `..` in `path` is ignored. The `ignore` package treats them like any other directory,
   * so `.*` matches them, and with them everything outside the ignore file's directory.
   */
  ignoresLeadingDotdot(this: Pinned<Ignores>, path: Bytes): boolean {
    const iterator = split(path, letters("/"));
    let count = 0;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (!isText(next, "..")) break;
      count++;
    }
    const end = count + 1;
    let found: boolean = false;
    for (let item = 1; item < end; item++) {
      const to = 3 * item - 1;
      if (to <= path.length) {
        const above = cut(path, 0, to);
        if (this.rules.verdict(above, true) === Verdict.Ignored) {
          found = true;
          break;
        }
      }
    }
    return found;
  }
}

/** How oxlint and oxfmt parse the lines, with the `ignore` crate: `{a,b}` means `a` or `b`. */
export const OXC_OPTIONS: IgnoreOptions = new IgnoreOptions(true, false);

/** How Prettier parses them, with the `ignore` package: braces are literal, and `readme.md` also matches `README.md`. */
const PRETTIER_OPTIONS: IgnoreOptions = new IgnoreOptions(false, true);

export function withRules(
  chain: Pinned<Ignores> | null,
  directory: Bytes,
  rules: Pinned<IgnoreRules>,
  isForOxc: boolean,
  isInfoExclude: boolean,
): Pinned<Ignores> | null {
  "use inline";
  if (rules.isEmpty()) return chain;
  return new Ignores(Buf.of(directory), rules.moved(), /* matchesLikePrettier */ !isForOxc, isInfoExclude, /* above */ chain);
}

function rulesOf(text: Bytes, isForOxc: boolean): IgnoreRules {
  return IgnoreRules.fromText(text, isForOxc ? OXC_OPTIONS : PRETTIER_OPTIONS);
}

/**
 * Returns `chain` plus the lines of `text`, an ignore file's contents. They're relative to `directory`. With
 * `isForOxc` they're parsed like oxlint and oxfmt do, otherwise like Prettier does.
 */
export function withText(chain: Pinned<Ignores> | null, directory: Bytes, text: Bytes, isForOxc: boolean): Pinned<Ignores> | null {
  const rules = pinned(rulesOf(text, isForOxc));
  return withRules(chain, directory, rules, isForOxc, false);
}

/** Returns `chain` plus `file`, whose lines are relative to `directory`. */
function withFile(chain: Pinned<Ignores> | null, directory: Bytes, file: Bytes, isForOxc: boolean): Pinned<Ignores> | null {
  const text = caught((): Pinned<Buf> => read(file), ThrownSysErrorError);
  if (!(text instanceof ThrownSysErrorError)) return withText(chain, directory, text.bytes(), isForOxc);
  return chain;
}

/**
 * Returns `chain` plus `text`, the contents of a repository's `info/exclude`. The lines are relative to `root`, the
 * root of the working tree.
 */
export function withExcludes(chain: Pinned<Ignores> | null, root: Bytes, text: Bytes, isForOxc: boolean): Pinned<Ignores> | null {
  return withRules(chain, root, rulesOf(text, isForOxc), isForOxc, true);
}

/**
 * Returns the directory that holds `info/exclude` for the repository with the `.git` at `dotGit`. In a submodule, and
 * in a working tree made by `git worktree add`, `.git` is a file. A submodule's points to a directory without
 * `commondir`, which holds `info/exclude` itself. With `isForOxc`, this copies the `ignore` crate: without
 * `commondir` nothing is read, and a relative path is resolved from the process's working directory, not from the
 * repository.
 */
function commonDirectory(dotGit: Pinned<Buf>, kind: Kind, isForOxc: boolean): Pinned<Buf> | null {
  if (kind === Kind.Directory) return dotGit;
  const f = (file: Bytes): Pinned<Buf> | null => {
    const text: Pinned<Buf> | null = orNull(() => read(file), ThrownSysErrorError);
    if (text === null) return null;
    const end = immutableIndexOfChar(text.bytes(), 10);
    if (end !== null) text.truncate(end);
    if (endsWithText(text.bytes(), "\r")) text.length > 0 ? text.pop() : null;
    return text;
  };
  const pointer = f(dotGit.bytes());
  if (pointer === null) return null;
  const gitDirectory = stripPrefix(pointer.bytes(), "gitdir: ");
  if (gitDirectory === null) return null;
  if (!isForOxc) {
    const gitDirectory2 = pinned(resolve(dirname(dotGit.bytes()), fromNative(gitDirectory).bytes()));
    const f2 = (file: Bytes): Pinned<Buf> | null => {
      const text: Pinned<Buf> | null = orNull(() => read(file), ThrownSysErrorError);
      if (text === null) return null;
      const end = immutableIndexOfChar(text.bytes(), 10);
      if (end !== null) text.truncate(end);
      if (endsWithText(text.bytes(), "\r")) text.length > 0 ? text.pop() : null;
      return text;
    };
    const common = f2(join(gitDirectory2.bytes(), letters("commondir")).bytes());
    if (common !== null) {
      const directory = gitDirectory2.bytes();
      return resolve(directory, fromNative(common.bytes()).bytes());
    }
    return gitDirectory2;
  }
  const f2 = (file: Bytes): Pinned<Buf> | null => {
    const text: Pinned<Buf> | null = orNull(() => read(file), ThrownSysErrorError);
    if (text === null) return null;
    const end = immutableIndexOfChar(text.bytes(), 10);
    if (end !== null) text.truncate(end);
    if (endsWithText(text.bytes(), "\r")) text.length > 0 ? text.pop() : null;
    return text;
  };
  const common = f2(join(gitDirectory, letters("commondir")).bytes());
  if (common === null) return null;
  return startsWithText(common.bytes(), ".") ? join(gitDirectory, common.bytes()) : common;
}

/** Returns the root of the working tree that contains `directory`, and the path of its repository's `info/exclude`. */
function excludeFileAbove(directory: Bytes): [Bytes, Pinned<Buf>] | null {
  let next: Bytes | null = directory;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  let found: [Bytes, Pinned<Buf>, Kind] | null = null;
  for (let root = next2(); root !== null; root = next2()) {
    const dotGit = pinned(join(root, letters(".git")));
    const kind2 = driverFsKind(dotGit.bytes());
    if (kind2 !== null) {
      found = [root, dotGit, kind2];
      break;
    }
  }
  if (found === null) return null;
  const [root, dotGit, kind] = found;
  const common = commonDirectory(dotGit, kind, false);
  if (common === null) return null;
  return [root, join(common.bytes(), letters("info/exclude"))];
}

/**
 * Returns the `info/exclude` of the repository that contains `directory`, parsed like Prettier would. `Err` if the
 * file exists but can't be read.
 */
export function excludesAbove(directory: Bytes): Pinned<Ignores> | null {
  const fileAbove = excludeFileAbove(directory);
  if (fileAbove === null) return null;
  const [root, file] = fileAbove;
  const text = caught((): Pinned<Buf> => read(file.bytes()), ThrownSysErrorError);
  if (!(text instanceof ThrownSysErrorError)) return withExcludes(null, root, text.bytes(), false);
  if (text instanceof ThrownSysErrorError) {
    if (text.error.getErrno() === SystemErrno.ENOENT) return null;
  }
  if (!(text instanceof ThrownSysErrorError)) unreachable();
  throw new ThrownVecU8AndSysErrorError([file, text.error]);
}

/**
 * If `file` is a repository's `info/exclude`, returns the root of its working tree. A repository can have several
 * working trees. The one that contains `cwd` wins.
 */
export function rootOfExcludeFile(file: Bytes, cwd: Bytes): Pinned<Buf> | null {
  if (!endsWithText(file, "/info/exclude")) return null;
  const fileAbove = excludeFileAbove(cwd);
  if (fileAbove !== null && isSame(fileAbove[1].bytes(), file)) {
    const root = fileAbove[0];
    return Buf.of(root);
  }
  const dotGit = dirname(dirname(file));
  return isText(basename(dotGit), ".git") ? Buf.of(dirname(dotGit)) : null;
}

/** True if `directory` is the top of a Git or Jujutsu repository. */
export function isRoot(directory: Bytes): boolean {
  return IS_ROOT_TABLE.some(x => exists(join(directory, x).bytes()));
}

/** `.gitignore` and `info/exclude` for a search like oxlint's and oxfmt's, read the way the `ignore` crate reads them. */
export class GitIgnores implements Value {
  constructor(
    readonly ignores: Pinned<Ignores> | null,
    /** `info/exclude`. Every `.gitignore` takes precedence over it. */
    readonly excludes: Pinned<Ignores> | null,
    /** Ignore files above a repository's root don't apply inside it. */
    readonly stopsAtRoots: boolean,
    /** Find `info/exclude` the way the crate does. See `commonDirectory`. */
    readonly isForOxc: boolean,
    /** Parse the lines the way Prettier does. See `PRETTIER_OPTIONS`. */
    readonly readsLikePrettier: boolean,
  ) {}

  withStopsAtRoots(value: boolean): GitIgnores {
    "use inline";
    return new GitIgnores(this.ignores, this.excludes, /* stopsAtRoots */ value, this.isForOxc, this.readsLikePrettier);
  }

  withIgnores(value: Pinned<Ignores> | null): GitIgnores {
    "use inline";
    return new GitIgnores(/* ignores */ value, this.excludes, this.stopsAtRoots, this.isForOxc, this.readsLikePrettier);
  }

  withExcludes(value: Pinned<Ignores> | null): GitIgnores {
    "use inline";
    return new GitIgnores(this.ignores, /* excludes */ value, this.stopsAtRoots, this.isForOxc, this.readsLikePrettier);
  }

  static default(): GitIgnores {
    return new GitIgnores(
      /* ignores */ null,
      /* excludes */ null,
      /* stopsAtRoots */ false,
      /* isForOxc */ false,
      /* readsLikePrettier */ false,
    );
  }

  /**
   * For a search that starts in `directory`. `null` if `directory` or one of its parents is ignored, so it isn't
   * searched. If any search in the run is outside a repository, repository roots stop none of them.
   */
  static forSearch(directory: Bytes, isForOxc: boolean, areAllInRepositories: () => boolean): GitIgnores | null {
    "use inline";
    const own = GitIgnores.aboveAndIn(directory, true, isForOxc);
    if (own.isDirectoryIgnoredAnywhere(directory)) return null;
    return own.stopsAtRoots && !areAllInRepositories() ? GitIgnores.aboveAndIn(directory, false, isForOxc) : own;
  }

  /** Reads the files in `directory` and above it, up to the repository root, or all the way up outside a repository. */
  static aboveAndIn(directory: Bytes, stopsAtRoots: boolean, isForOxc: boolean): GitIgnores {
    return new GitIgnores(/* ignores */ null, /* excludes */ null, stopsAtRoots, isForOxc, /* readsLikePrettier */ false).withAllAboveAndIn(
      directory,
      null,
    );
  }

  /**
   * Like `GitIgnores.aboveAndIn`, for `bun fmt` without another tool's config. Lines are parsed the same way as
   * in `.prettierignore`. Outside a repository, Git ignores nothing and Prettier only reads the file in `cwd`, so
   * files above `cwd` are skipped.
   */
  static aboveAndInForFmt(directory: Bytes, cwd: Bytes): GitIgnores {
    return new GitIgnores(
      /* ignores */ null,
      /* excludes */ null,
      /* stopsAtRoots */ true,
      /* isForOxc */ false,
      /* readsLikePrettier */ true,
    ).withAllAboveAndIn(directory, cwd);
  }

  /** Outside a repository, the walk up stops at `top`. If `directory` isn't inside `top`, only `directory` is read. */
  withAllAboveAndIn(directory: Bytes, top: Bytes | null): GitIgnores {
    let self: GitIgnores = this;
    let next: Bytes | null = directory;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    const directories = pinned(new Vec<Bytes>());
    for (let item = next2(); item !== null; item = next2()) directories.push(item);
    const bytess = directories.all();
    const nearest = positionFrom(0, bytess.length, i => isRoot(bytess[i]));
    self = self.withStopsAtRoots(both(self.stopsAtRoots, nearest !== null));
    if (nearest !== null && self.stopsAtRoots) {
      directories.truncate(nearest + 1);
    } else if (top !== null) {
      const bytess = directories.all();
      let count = 0;
      for (const item of bytess) {
        if (!isAtOrInside(top, item)) break;
        count++;
      }
      directories.truncate(Math.max(count, 1));
    }
    const directoriesBytess = directories.all();
    for (let i = directoriesBytess.length - 1; i >= 0; i--) {
      const directory = directoriesBytess[i];
      const canBeRoot = nearest !== null && nearest <= i;
      self = self.andIn(directory, name => canBeRoot || isText(name, ".gitignore"));
    }
    return self;
  }

  /**
   * Adds the files in `directory`, which the search has just entered. `has` returns whether the directory may have
   * an entry with that name.
   */
  andIn(directory: Bytes, has: (a: Bytes) => boolean): GitIgnores {
    let self: GitIgnores = this;
    const isForOxc = !self.readsLikePrettier;
    const dotGit: Pinned<Buf> | null = has(letters(".git")) ? join(directory, letters(".git")) : null;
    // When roots don't stop the walk, the crate doesn't check what `.git` is.
    const kind: Kind | null =
      dotGit !== null && (self.stopsAtRoots || !self.isForOxc) ? driverFsKind(dotGit.bytes()) : dotGit !== null ? Kind.Directory : null;
    if (self.stopsAtRoots && (kind !== null || (has(letters(".jj")) && exists(join(directory, letters(".jj")).bytes())))) {
      self = self.withIgnores(null);
      self = self.withExcludes(null);
    }
    if (dotGit !== null && kind !== null) {
      const common = commonDirectory(dotGit, kind, self.isForOxc);
      if (common !== null) {
        const file = join(common.bytes(), letters("info/exclude")).bytes();
        const next = withFile(self.excludes, directory, file, isForOxc);
        self = self.withExcludes(next);
      }
    }
    if (has(letters(".gitignore"))) {
      const file = join(directory, letters(".gitignore")).bytes();
      const next = withFile(self.ignores, directory, file, isForOxc);
      self = self.withIgnores(next);
    }
    return self;
  }

  decide(path: Bytes, isDirectory: boolean): boolean | null {
    "use inline";
    return decide(this.ignores, path, isDirectory, false) ?? decide(this.excludes, path, isDirectory, false);
  }

  /** True if `path` is ignored, assuming its parent directory isn't. */
  isIgnored(path: Bytes, isDirectory: boolean): boolean {
    return this.decide(path, isDirectory) ?? false;
  }

  /** True if the directory at `path` or any directory above it is ignored. */
  isDirectoryIgnoredAnywhere(path: Bytes): boolean {
    let next: Bytes | null = path;
    const next2 = (): Bytes | null => {
      const current = next;
      if (current === null) return null;
      const parent = dirname(current);
      next = parent.length < current.length ? parent : null;
      return current;
    };
    let found: boolean = false;
    for (let item = next2(); item !== null; item = next2()) {
      if (this.isIgnored(item, true)) {
        found = true;
        break;
      }
    }
    return found;
  }

  /** True if the file at `path` or any directory above it is ignored. */
  isFileIgnoredAnywhere(path: Bytes): boolean {
    return this.isDirectoryIgnoredAnywhere(dirname(path)) || this.isIgnored(path, false);
  }
}

/**
 * The ignore files that a `bun lint` search consults, in the order of the `ignore` crate, which oxlint walks with.
 * Wherever they are, files with the custom name take precedence over Git's.
 */
export class Files implements Value {
  constructor(
    readonly named: Pinned<Ignores> | null,
    readonly gitIgnores: GitIgnores,
  ) {}

  withNamed(value: Pinned<Ignores> | null): Files {
    "use inline";
    return new Files(value, this.gitIgnores);
  }

  withGitIgnores(value: GitIgnores): Files {
    "use inline";
    return new Files(this.named, value);
  }

  static default(): Files {
    return new Files(null, GitIgnores.default());
  }

  /**
   * Reads what applies in `directory`, where a search starts. `name` is `.eslintignore` or the `--ignore-path`
   * value. A repository root doesn't stop the walk up for it. Above `directory`, `name` is joined to each directory,
   * so a relative path works too, and an absolute path is read once per directory. From `directory` down, it's
   * looked up among the directory entries.
   */
  static aboveAndIn(directory: Bytes, name: Bytes | null, gitIgnores: GitIgnores, pipes: Pinned<Vec<[Pinned<Buf>, Pinned<Buf>]>>): Files {
    let named: Pinned<Ignores> | null = null;
    if (name !== null) {
      const isPath = containsChar(name, ch("/"));
      let next: Bytes | null = directory;
      const next2 = (): Bytes | null => {
        const current = next;
        if (current === null) return null;
        const parent = dirname(current);
        next = parent.length < current.length ? parent : null;
        return current;
      };
      const directories = pinned(new Vec<Bytes>());
      let count = 0;
      for (let item = next2(); item !== null; item = next2()) {
        if (!(count++ >= bitOf(isPath))) continue;
        directories.push(item);
      }
      const bytess = directories.all();
      for (let i = bytess.length - 1; i >= 0; i--) {
        const directory = bytess[i];
        const text = caught((): Pinned<Buf> => namedPipesRead(pipes, resolve(directory, name).bytes()), ThrownSysErrorError);
        if (!(text instanceof ThrownSysErrorError)) named = withText(named, directory, text.bytes(), true);
      }
    }
    return new Files(named, gitIgnores);
  }

  /**
   * Adds the files in `directory`, which the search has just entered. `has` returns whether the directory has an
   * entry with that name.
   */
  andIn(directory: Bytes, name: Bytes | null, has: (a: Bytes) => boolean): Files {
    let self: Files = this;
    if (name !== null && has(name)) {
      const file = pinned(join(directory, name));
      const next = withFile(self.named, directory, file.bytes(), true);
      self = self.withNamed(next);
    }
    const next = self.gitIgnores.andIn(directory, has);
    self = self.withGitIgnores(next);
    return self;
  }

  /** True if `path` is ignored, assuming its parent directory isn't. */
  isIgnored(path: Bytes, isDirectory: boolean): boolean {
    return decide(this.named, path, isDirectory, false) ?? this.gitIgnores.decide(path, isDirectory) ?? false;
  }
}

/**
 * True if the ignore file `file`, whose contents are `text`, ignores `argument`, a file passed to oxlint on the
 * command line. oxlint calls the `ignore` crate with both paths as typed:
 * `Gitignore.new(file).matched(argument, false)`. If `argument` doesn't start with `file`'s directory, the lines are
 * matched against all of `argument`.
 */
export function ignoresArgument(text: Bytes, file: Bytes, argument: Bytes): boolean {
  let root = cut(file, 0, immutableLastIndexOfChar(file, ch("/")) ?? 0);
  for (;;) {
    if (!(root.length >= 1 && root[root.length - 1] === ch("/"))) break;
    const rest = cut(root, 0, root.length - 1);
    root = rest;
  }
  const root2 = stripPrefix(root, "./") ?? root;
  // `Gitignore.strip`
  let path: Bytes = stripPrefix(argument, "./") ?? argument;
  if (!isText(root2, ".") && containsChar(path, ch("/"))) {
    const rest = stripPrefixBytes(path, root2);
    if (rest !== null) path = stripPrefix(rest, "/") ?? rest;
  }
  return IgnoreRules.fromText(text, OXC_OPTIONS).verdict(path, false) === Verdict.Ignored;
}

/**
 * True if `path` is ignored, assuming its parent directory isn't. The nearest file with a matching line decides, and
 * within that file the last matching line.
 */
export function isIgnored(chain: Pinned<Ignores> | null, path: Bytes, isDirectory: boolean): boolean {
  return decide(chain, path, isDirectory, false) ?? false;
}

/**
 * Same, for a path that a `bun fmt` search reaches. There oxfmt passes the `ignore` crate a path outside the ignore
 * file's directory unchanged, so a pattern without a `/` can match the name. It doesn't check an argument that's
 * outside the directory.
 */
export function isIgnoredInSearch(chain: Pinned<Ignores> | null, path: Bytes, isDirectory: boolean): boolean {
  return decide(chain, path, isDirectory, true) ?? false;
}

/** True if `below` is `above` or inside it. */
function isAtOrAbove(above: Bytes, below: Bytes): boolean {
  "use inline";
  return isSame(above, below) || lintPathsInside(above, below) !== null;
}

/** `null` if no file has a line that matches it. */
function decide(chain: Pinned<Ignores> | null, path: Bytes, isDirectory: boolean, isInSearch: boolean): boolean | null {
  let next = chain;
  for (;;) {
    if (next === null) break;
    const directory = next.directory.bytes();
    const directoryInside = lintPathsInside(directory, path);
    let fromOutside: Pinned<Buf>;
    let inside: Bytes | null;
    if (directoryInside !== null) {
      inside = directoryInside;
    } else if (directoryInside === null && (isAtOrAbove(path, directory) || next.isInfoExclude)) {
      // No pattern applies to the ignore file's own directory or to its parents.
      inside = null;
    } else if (directoryInside === null && next.matchesLikePrettier) {
      // Prettier passes the `ignore` package `../src/a.js`, where a pattern without a `/` can match the name.
      fromOutside = relative(directory, path);
      if (next.ignoresLeadingDotdot(fromOutside.bytes())) return true;
      inside = fromOutside.bytes();
    } else if (directoryInside === null && isInSearch) {
      inside = path;
    } else {
      inside = null;
    }
    if (inside !== null && inside.length !== 0) {
      switch (next.rules.verdict(inside, isDirectory)) {
        case Verdict.Ignored:
          return true;
        case Verdict.Unignored:
          return false;
        default:
          break;
      }
    }
    next = next.above;
  }
  return null;
}

/** True if the directory at `path` or any directory above it is ignored. */
export function isDirectoryIgnoredAnywhere(chain: Pinned<Ignores> | null, path: Bytes): boolean {
  let next: Bytes | null = path;
  const next2 = (): Bytes | null => {
    const current = next;
    if (current === null) return null;
    const parent = dirname(current);
    next = parent.length < current.length ? parent : null;
    return current;
  };
  const directories = pinned(new Vec<Bytes>());
  for (let item = next2(); item !== null; item = next2()) directories.push(item);
  const bytess = directories.all();
  let found: boolean = false;
  for (let i = bytess.length - 1; i >= 0; i--) {
    if (isIgnored(chain, bytess[i], true)) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * True if the file at `path` or any directory above it is ignored. For a file that wasn't reached by walking its
 * parent directories.
 */
export function isFileIgnoredAnywhere(chain: Pinned<Ignores> | null, path: Bytes): boolean {
  "use inline";
  return isDirectoryIgnoredAnywhere(chain, dirname(path)) || isIgnored(chain, path, false);
}
