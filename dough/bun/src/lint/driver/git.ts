"use on demand";
"use among threads";
import { Buf, concat, stripSuffix, trimAscii, trimAsciiEnd } from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWithText,
  isAsciiHexDigit,
  isSame,
  isText,
  startsWithText,
} from "../../../rust/bytes.ts";
import { Ref, caught, isSomeAnd } from "../../../rust/core.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, u64 } from "dough";
import { parseDecimal } from "../../bun-core/fmt.ts";
import {
  containsChar,
  count,
  immutableCountChar,
  immutableLastIndexOfChar,
  rsplitOnceChar,
  split,
  splitOnceChar,
} from "../../bun-core/string/immutable.ts";
import { sortSliceUnstable_VecU8 } from "../../collections/index-sort.ts";
import { usizeTryFromTryFrom, usizeTryFromWide } from "../../common/answers.ts";
import { OfBuf } from "../../common/manuals.ts";
import { ThrownFatal } from "../../common/records.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { error_Unit } from "./args.ts";
import { frameworkOf } from "./embedded.ts";
import { LinkKind, linkKindAndSize, read as driverFsRead, realPath } from "./fs.ts";
import type { Environment } from "./run.ts";
import { MAX_STRING_LENGTH } from "../fix.ts";
import { basename, dirname, fromNative as pathsFromNative, inside, join, relative, resolve } from "../paths.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { asRead, fromNative as driverHostFromNative } from "../../sema/driver/host.ts";
import { scriptKindFromFileName } from "../../sema/resolve.ts";
import { SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { TAG_read } from "../../sys/index.ts";

const STAGE_THE_REST: Bytes = letters("\n  Stage the rest with git add, or put it away with git stash --keep-index. Then run this again.");

const READ_INDEX_TABLE: Lasting<Bytes[]> = [letters("--raw"), letters("--no-abbrev")];

const READ_INDEX_CAT_FILE_ETC: Lasting<Bytes[]> = [letters("cat-file"), letters("--batch")];

const READ_REV_PARSE_ETC: Lasting<Bytes[]> = [letters("rev-parse"), letters("--show-toplevel"), letters("--show-cdup")];

/** Added, modified or type-changed files. Skips deleted and conflicted ones. */
const EXISTING_FILES_FILTER: Bytes = bytesOf("--diff-filter=AMT");

const READ_CACHED: Lasting<Bytes[]> = [letters("--cached"), EXISTING_FILES_FILTER];

const STAGE_TABLE: Lasting<Bytes[]> = [letters("update-index"), letters("-z"), letters("--stdin")];

export function cloneOnly(only: Only): Only {
  switch (only.kind) {
    case OnlyKind.Staged:
      return { kind: OnlyKind.Staged };
    case OnlyKind.Changed: {
      const buf = only.value;
      return { kind: OnlyKind.Changed, value: buf !== null ? pinned(buf.clone()) : null };
    }
  }
}

function equalsOnly(only: Only, only2: Only): boolean {
  switch (only.kind) {
    case OnlyKind.Staged:
      return only2.kind === OnlyKind.Staged;
    case OnlyKind.Changed:
      return (
        only2.kind === OnlyKind.Changed &&
        (only.value === null || only2.value === null
          ? only.value === null && only2.value === null
          : isSame(only.value.bytes(), only2.value.bytes()))
      );
  }
}

/** Selects the files to ask git for. */
export const enum OnlyKind {
  /** `--staged` */
  Staged,
  /** `--changed`, or `--changed=<ref>`. */
  Changed,
}
export type Only = { readonly kind: OnlyKind.Staged } | { readonly kind: OnlyKind.Changed; readonly value: Pinned<Buf> | null };

/** One git invocation. */
export class Command implements Value {
  constructor(
    /** Arguments after `git`. */
    readonly args: Lasting<Bytes[]>,
    /** Written to git's stdin. */
    readonly input: Bytes,
    readonly cwd: Bytes,
  ) {}
}

/** Set on top of this process's environment. Stops a partial clone from fetching the objects it's missing. */
export const COMMAND_VARIABLES: [[Bytes, Bytes]] = [[letters("GIT_NO_LAZY_FETCH"), letters("1")]];

/** Result of a git invocation that ran. */
export class Finished implements Value {
  constructor(
    /** The exit code was 0. */
    readonly isOk: boolean,
    readonly stdout: Pinned<Buf>,
    readonly stderr: Pinned<Buf>,
  ) {}
}

/** Why git couldn't run. */
export const enum NotRunKind {
  /** `git` isn't in `PATH`. */
  NotFound,
  Failed,
}
export type NotRun = { readonly kind: NotRunKind.NotFound } | { readonly kind: NotRunKind.Failed; readonly value: Pinned<Buf> };

/** `git diff` that prints NUL-terminated paths relative to the repository root, whatever the user's git config says. */
const DIFF: Lasting<Bytes[]> = [
  letters("--no-optional-locks"),
  letters("-c"),
  letters("diff.relative=false"),
  letters("diff"),
  letters("-z"),
  letters("--no-renames"),
  letters("--ignore-submodules=all"),
  letters("--no-ext-diff"),
  letters("--no-textconv"),
];

/** Refs to try for the default branch, each with the short name used in error messages. */
const DEFAULT_BRANCHES: [[Bytes, string], [Bytes, string], [Bytes, string]] = [
  [letters("refs/remotes/origin/HEAD"), "origin/HEAD"],
  [letters("refs/heads/main"), "main"],
  [letters("refs/heads/master"), "master"],
];

/** Applies one flag. `name` is `staged` or `changed`. */
export function onlySet(into: Ref<Only | null>, name: Bytes, value: Bytes | null, isOn: boolean): void {
  const gitOnly: Only = isText(name, "staged")
    ? { kind: OnlyKind.Staged }
    : { kind: OnlyKind.Changed, value: value !== null && value.length !== 0 ? pinned(Buf.of(value)) : null };
  const other = into.value;
  if (!isOn) {
    // `--no-staged`
    const old = into.value;
    into.value = null as Only | null;
    into.value = old !== null && !equalsOnly(old, gitOnly) ? old : null;
  } else {
    if (other !== null && onlyFlag(into.value!) !== onlyFlag(gitOnly)) {
      error_Unit([letters("--staged and --changed cannot be used together")]);
      return;
    }
    into.value = gitOnly as Only | null;
  }
}

function onlyFlag(self: Only): string {
  "use inline";
  if (self.kind === OnlyKind.Staged) return "--staged";
  return "--changed";
}

/** Error for combining this with `flag`, which makes the run read stdin. There's no file list to filter then. */
export function onlyStdinConflictError(self: Only, flag: string): Buf {
  "use inline";
  return Buf.ofText(`${onlyFlag(self)} and ${flag} cannot be used together`);
}

/** An error that starts with `first`, with git's stderr indented below it. */
function withGitStderr(first: string, finished: Finished): Buf {
  const text = pinned(Buf.ofText(first));
  const iterator = split(finished.stderr.bytes(), letters("\n"));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const line = trimAsciiEnd(next);
    if (line.length !== 0) {
      text.addShort(0x20200an, 3);
      text.add(line);
    }
  }
  return text.moved();
}

/**
 * Returns the blob `stored`, converted to the line endings a checkout would write. Git can store LF for a file that it
 * checks out with CRLF (`eol=crlf`, `core.autocrlf`). Every other file in the run is read as checked out, so this one
 * has to match. Asking git whether it converts the file costs another call, so this looks at the file at `path` on
 * disk instead: it's converted if every line there ends in CRLF.
 */
function withCheckoutLineEndings(path: Bytes, stored: Bytes): Buf {
  let isConverted: boolean =
    !containsChar(stored, 13) && isSomeAnd(linkKindAndSize(path), linkKindAndSize2 => linkKindAndSize2[0] === LinkKind.File);
  if (isConverted) {
    const onDisk = caught((): Pinned<Buf> => driverFsRead(path), ThrownSysErrorError);
    if (!(onDisk instanceof ThrownSysErrorError)) {
      const converted = count(onDisk.bytes(), letters("\r\n"));
      isConverted = converted > 0 && converted === immutableCountChar(onDisk.bytes(), 10);
    } else {
      isConverted = false;
    }
  }
  if (isConverted) {
    const iterator = split(stored, letters("\n"));
    const all = pinned(new Vec<Bytes>());
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) all.push(next);
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const item of all.all()) {
      if (!isFirst) buf.addShort(0xa0dn, 2);
      isFirst = false;
      buf.add(item);
    }
    return buf.moved();
  }
  return Buf.of(stored);
}

/** Returns the object ID git printed. `null` if git failed or printed anything else. */
function objectId(finished: Finished): Bytes | null {
  "use inline";
  const id = trimAscii(finished.stdout.bytes());
  return finished.isOk && id.length !== 0 && id.every(x => isAsciiHexDigit(x)) ? id : null;
}

/** The files git listed for `--staged` or `--changed`. */
export class Files implements Value {
  constructor(
    readonly only: Only,
    readonly environment: Pinned<Environment>,
    /** The root of the work tree. It comes from `getcwd`, so it contains no symlinks. */
    readonly top: Inline<Pinned<Buf>>,
    /** Absolute paths, in `top`. */
    readonly listedPaths: Inline<Pinned<HashSet<Pinned<Buf>, typeof OfBuf>>>,
    /**
     * For `--staged`: index contents of files that differ on disk or were deleted there, keyed by absolute path.
     * Covers the files in `listedPaths` and, in a run that follows imports, every file they could import.
     */
    readonly indexContents: Inline<Pinned<HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>>>,
    /**
     * Files in `listedPaths` that a disk search can't find, because they were deleted after staging or are no longer
     * regular files.
     */
    readonly notOnDisk: Inline<Pinned<Vec<Pinned<Buf>>>>,
  ) {}

  moved(): Files {
    return new Files(
      this.only,
      this.environment,
      this.top.moved(),
      this.listedPaths.moved(),
      this.indexContents.moved(),
      this.notOnDisk.moved(),
    );
  }

  static read(only: Only, environment: Pinned<Environment>, followsImports: boolean): Files {
    const files = pinned(
      new Files(
        only,
        environment,
        /* top */ new Buf(),
        /* listedPaths */ HashSet.default2(OfBuf),
        /* indexContents */ HashMap.default2(OfBuf),
        /* notOnDisk */ new Vec<Pinned<Buf>>(),
      ),
    );
    const flag = onlyFlag(only);
    // `--show-toplevel` is only here to fail where there's no work tree, like inside `.git`. `--show-cdup` is the
    // relative path from here to the root, so it doesn't matter how `cwd` is spelled.
    const finished = files.git(READ_REV_PARSE_ETC, NOTHING);
    if (!finished.isOk) {
      const first = `${flag} needs a git repository`;
      throw new ThrownFatal(withGitStderr(first, finished));
    }
    const printed = stripSuffix(finished.stdout.bytes(), "\n") ?? finished.stdout.bytes();
    const lastIndex = immutableLastIndexOfChar(printed, 10);
    const up = lastIndex !== null ? cut(printed, lastIndex + 1) : printed;
    const top: Pinned<Buf> = resolve(environment.cwd.bytes(), pathsFromNative(up).bytes());
    files.top.become(top.clone());
    if (only.kind === OnlyKind.Staged) {
      files.listedPaths.become(files.diff(top.bytes(), READ_CACHED));
      if (files.listedPaths.all.length !== 0) files.readIndex(top.bytes(), followsImports);
    } else {
      const since = only.value;
      const since2 = since !== null ? pinned(files.commit(since.bytes())) : pinned(files.mergeBaseWithDefaultBranch());
      files.listedPaths.become(files.diff(top.bytes(), [EXISTING_FILES_FILTER, since2.bytes(), letters("--")]));
      const up2 = up.length === 0 ? letters(".") : up;
      files.listedPaths.extend2HashSet(
        files.names(top.bytes(), [
          letters("--literal-pathspecs"),
          letters("ls-files"),
          letters("--others"),
          letters("--exclude-standard"),
          letters("--full-name"),
          letters("-z"),
          letters("--"),
          up2,
        ]),
      );
    }
    return files.moved();
  }

  git(this: Pinned<Files>, args: Lasting<Bytes[]>, input: Bytes): Finished {
    const command = new Command(args, input, this.environment.cwd.bytes());
    try {
      return this.environment.runGit(command);
    } catch (e) {
      if (!(e instanceof ThrownNotRun)) throw e;
      const why = e.error;
      let error: Pinned<Buf>;
      if (why.kind === NotRunKind.NotFound) {
        const flag = onlyFlag(this.only);
        error = Buf.ofText(`Cannot find git in PATH\n  ${flag} asks git for the files`);
      } else {
        const why2 = why.value;
        error = concat(letters("Cannot run git\n  "), why2.bytes());
      }
      throw new ThrownFatal(error);
    }
  }

  /** Runs git and parses its output, which is NUL-terminated paths relative to `top`. */
  names(this: Pinned<Files>, top: Bytes, args: Lasting<Bytes[]>): HashSet<Pinned<Buf>, typeof OfBuf> {
    const finished = this.git(args, NOTHING);
    if (!finished.isOk) throw new ThrownFatal(this.unreadable(finished));
    const iterator = split(finished.stdout.bytes(), letters("\u0000"));
    const set = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (next.length === 0) continue;
      const value = pinned(join(top, next));
      set.insert(value);
    }
    return set.moved();
  }

  diff(this: Pinned<Files>, top: Bytes, args: Lasting<Bytes[]>): HashSet<Pinned<Buf>, typeof OfBuf> {
    "use inline";
    const all = pinned(new Vec<Bytes>());
    all.add(DIFF);
    all.pushAll(letters("--name-only"));
    all.add(args);
    return this.names(top, all.all());
  }

  unreadable(this: Pinned<Files>, finished: Finished): Buf {
    "use inline";
    const first = `${onlyFlag(this.only)} cannot read the git repository`;
    return withGitStderr(first, finished);
  }

  /** Fills in `indexContents`. An index entry that's a symlink doesn't count as a file, whatever it is on disk. */
  readIndex(this: Pinned<Files>, top: Bytes, followsImports: boolean): void {
    const all = pinned(new Vec<Bytes>());
    all.add(DIFF);
    all.add(READ_INDEX_TABLE);
    const finished = this.git(all.all(), NOTHING);
    if (!finished.isOk) throw new ThrownFatal(this.unreadable(finished));
    // Each entry is `:<mode in the index> <mode on disk> <ID in the index> <zeros> <status>`, NUL, the path, NUL.
    const parts = split(finished.stdout.bytes(), letters("\u0000"));
    const notRegularFiles = pinned(HashSet.default2<Pinned<Buf>, typeof OfBuf>(OfBuf));
    const blobsToRead = pinned(new Vec<[Pinned<Buf>, Bytes]>());
    for (;;) {
      const entry = parts.next();
      if (!(entry !== null && entry.length !== 0)) break;
      const fields = split(entry, letters(" "));
      const mode = fields.next();
      const modeOnDisk = fields.next();
      const id = fields.next();
      const name = parts.next();
      if (!(mode !== null && modeOnDisk !== null && id !== null && name !== null)) throw new ThrownFatal(this.unreadable(finished));
      const path = pinned(join(top, name));
      // A conflicted file has one entry with a zero mode and a second entry for "our" side. Skip both.
      let startsWithText2 = !startsWithText(mode, ":100");
      if (!startsWithText2) {
        startsWithText2 = notRegularFiles.has(path);
      }
      if (startsWithText2) {
        this.listedPaths.remove_10(path);
        notRegularFiles.insert(path);
        continue;
      }
      const canBeImported =
        followsImports && (scriptKindFromFileName(name) !== null || endsWithText(name, ".json") || frameworkOf(name) !== null);
      const isListed = this.listedPaths.has(path);
      if (isListed && !startsWithText(modeOnDisk, "100")) this.notOnDisk.push(path.clone());
      if (canBeImported || isListed) blobsToRead.push([path, id]);
    }
    if (blobsToRead.length === 0) return;
    const bufs = blobsToRead.all();
    const ids = pinned(new Vec<Bytes>());
    ids.reserve(bufs.length);
    for (const buf of bufs) ids.push(buf[1]);
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const id of ids.all()) {
      if (!isFirst) buf.push(10);
      isFirst = false;
      buf.add(id);
    }
    const input = pinned(concat(buf.bytes(), letters("\n")));
    const read = this.git(READ_INDEX_CAT_FILE_ETC, input.bytes());
    let rest = read.stdout.bytes();
    const blobsToReadBufs = blobsToRead.all();
    for (const [path, id] of blobsToReadBufs) {
      // The output is `<ID> blob <size>`, a line break, the content, a line break. In a partial clone it can be
      // `<ID> missing`.
      const parts = splitOnceChar(rest, 10);
      let content2: [Bytes, Bytes] | null;
      if (parts !== null) {
        const f = ([first, after]: [Bytes, Bytes]): [Bytes, Bytes] | null => {
          const parts = rsplitOnceChar(first, ch(" "));
          if (parts === null) return null;
          const size = parts[1];
          const decimal = parseDecimal<usize>(size, usizeTryFromTryFrom, usizeTryFromWide);
          if (decimal === null) return null;
          return decimal <= after.length ? [cut(after, 0, decimal), cut(after, decimal)] : null;
        };
        content2 = f(parts);
      } else {
        content2 = null;
      }
      if (!(content2 !== null && read.isOk)) {
        const displayPath = pinned(relative(this.environment.cwd.bytes(), path.bytes()));
        const displayPath2 = displayPath.bytes();
        const first = `--staged cannot read what is staged of ${asUtf8(displayPath2)} (blob ${asUtf8(id)})`;
        throw new ThrownFatal(withGitStderr(first, read));
      }
      const [content, after] = content2;
      const content3 = pinned(withCheckoutLineEndings(path.bytes(), content));
      this.indexContents.insert_4<Pinned<Buf>>(path, content3);
      rest = 1 <= after.length ? cut(after, 1) : NOTHING;
    }
  }

  /**
   * Resolves `revision` to a commit ID. Later git calls only get the ID, because they could parse `revision` as a
   * flag or a range.
   */
  commit(this: Pinned<Files>, revision: Bytes): Buf {
    if (startsWithText(revision, "-"))
      throw new ThrownFatal(concat(letters('"'), revision, letters('" is not a branch, tag or commit in this repository')));
    const name = pinned(concat(revision, letters("^{commit}")));
    const objectId2 = objectId(this.git([letters("rev-parse"), letters("--verify"), letters("--quiet"), name.bytes()], NOTHING));
    if (objectId2 === null)
      throw new ThrownFatal(concat(letters('"'), revision, letters('" is not a branch, tag or commit in this repository')));
    return Buf.of(objectId2);
  }

  /** Returns the merge base of `HEAD` and the default branch. */
  mergeBaseWithDefaultBranch(this: Pinned<Files>): Buf {
    for (const [branch] of [DEFAULT_BRANCHES[0], DEFAULT_BRANCHES[1], DEFAULT_BRANCHES[2]] as const) {
      const id = objectId(this.git([letters("merge-base"), letters("HEAD"), branch], NOTHING));
      if (id !== null) return Buf.of(id);
    }
    const result = caught((): Pinned<Buf> => this.commit(letters("HEAD")), ThrownFatal);
    if (result instanceof ThrownFatal)
      throw new ThrownFatal(
        Buf.ofText(
          "--changed has nothing to compare with, because this repository has no commits\n  Use --staged for the files that you have added",
        ),
      );
    const first = DEFAULT_BRANCHES[0][1];
    const second = DEFAULT_BRANCHES[1][1];
    const third = DEFAULT_BRANCHES[2][1];
    throw new ThrownFatal(
      Buf.ofText(
        `--changed cannot find the default branch\n  It tried ${first}, ${second} and ${third}. Name a branch or a commit with --changed=<ref>`,
      ),
    );
  }

  /**
   * Returns `path` (absolute) spelled the way the lists spell it. An argument can reach the work tree through a
   * symlink: `/tmp/repo/a.js` on macOS, or `$PWD/a.js` in a shell that got here through one. Only the directory is
   * resolved, because a symlink to a file doesn't count as that file. A path in `top` is used as is, so an ordinary
   * run resolves nothing.
   */
  asListed(this: Pinned<Files>, path: Bytes): Cow<Bytes, Pinned<Buf>> {
    if (inside(this.top.bytes(), path) !== null) return { kind: CowKind.Borrowed, value: path };
    const directory = realPath(dirname(path));
    if (directory !== null) return { kind: CowKind.Owned, value: pinned(join(directory.bytes(), basename(path))) };
    return { kind: CowKind.Borrowed, value: path };
  }

  /** True if git listed the file at `path` (absolute). A symlink doesn't count, even if it points to a file. */
  has(this: Pinned<Files>, path: Bytes): boolean {
    const value = cowDeref_U8s(this.asListed(path));
    if (!this.listedPaths.hasBytes(value)) return false;
    const kindAndSize = linkKindAndSize(path);
    return kindAndSize !== null && kindAndSize[0] === LinkKind.File;
  }

  /** True if writing `path` and staging it again would also stage changes the user didn't stage. */
  isPartlyStaged(this: Pinned<Files>, path: Bytes): boolean {
    return this.stagedText(path) !== null;
  }

  /**
   * Returns the text that will be committed for a [partly staged](Files::is_partly_staged) file. The file on disk
   * differs.
   */
  stagedText(this: Pinned<Files>, path: Bytes): Bytes | null {
    if (this.indexContents.rows.keys.length === 0) return null;
    const k = cowDeref_U8s(this.asListed(path));
    const isSame2 = this.indexContents.lookUpBytes(k);
    return isSame2 !== undefined ? isSame2.bytes() : null;
  }

  /**
   * Converts `indexContents` for code that follows imports, so an imported file is read as it will be committed,
   * even if it isn't staged itself.
   */
  alreadyRead(this: Pinned<Files>, keepsByteOrderMarks: boolean): HashMap<Pinned<Buf>, Pinned<Buf>, typeof OfBuf> {
    const iterator = pinned(this.indexContents.iter<Pinned<Buf>, Pinned<Buf>>());
    const map = pinned(HashMap.default2<Pinned<Buf>, Pinned<Buf>, typeof OfBuf>(OfBuf));
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      const path = next[0];
      const text = pinned(asRead(path.bytes(), next[1].clone(), keepsByteOrderMarks));
      const k = pinned(driverHostFromNative(path.bytes()));
      map.insert_4<Pinned<Buf>>(k, text);
    }
    return map.moved();
  }

  /** Message for a run with no files left. `verb` is what the run does to files, like "lint". */
  noFilesMessage(this: Pinned<Files>, verb: string): string {
    "use inline";
    if (this.only.kind === OnlyKind.Staged) {
      return `No staged files to ${verb}`;
    }
    return `No changed files to ${verb}`;
  }

  /**
   * Explains why `files` (absolute paths, all [partly staged](Files::is_partly_staged)) weren't written. `done` is
   * what didn't happen to them, like "fixed".
   */
  partlyStagedError(this: Pinned<Files>, files: Lasting<Pinned<Buf>[]>, done: string): Buf {
    sortSliceUnstable_VecU8(files);
    const count = files.length;
    if (count === 1) {
      const all = pinned(new Vec<Pinned<Buf>>());
      all.reserve(files.length);
      for (const file of files) all.push(relative(this.environment.cwd.bytes(), file.bytes()));
      const buf = pinned(new Buf());
      for (const item of all.all()) buf.add(item.bytes());
      return concat(
        buf.bytes(),
        letters(" has"),
        letters(" both staged and unstaged changes, so "),
        letters("it was not "),
        bytesNear(done),
        STAGE_THE_REST,
      );
    }
    const text = pinned(
      concat(
        bytesNear(String(count)),
        letters(" files have"),
        letters(" both staged and unstaged changes, so "),
        letters("they were not "),
        bytesNear(done),
      ),
    );
    for (const file of files) {
      const name = pinned(relative(this.environment.cwd.bytes(), file.bytes()));
      text.addShort(0x20200an, 3);
      text.add(name.bytes());
    }
    text.addText("\n  Stage the rest with git add, or put it away with git stash --keep-index. Then run this again.");
    return text.moved();
  }

  /**
   * Re-stages `rewrittenFiles`: absolute paths of files that were fully staged and that this run rewrote. Same as
   * `git add`, except that paths are never treated as patterns and there can be any number of them.
   */
  stage(this: Pinned<Files>, rewrittenFiles: Lasting<Pinned<Buf>[]>): void {
    if (this.only.kind !== OnlyKind.Staged || rewrittenFiles.length === 0) return;
    const input = pinned(new Buf());
    for (const path of rewrittenFiles) {
      const path2 = this.asListed(path.bytes());
      input.add(relative(this.environment.cwd.bytes(), cowDeref_U8s(path2)).bytes());
      input.push(0);
    }
    const finished = this.git(STAGE_TABLE, input.bytes());
    if (finished.isOk) return;
    throw new ThrownFatal(withGitStderr("Cannot stage the files that were written\n  Stage them with git add", finished));
  }
}

/**
 * Returns the text a run reads for the file at `path` (absolute): the staged text if there is one, otherwise the file
 * on disk.
 */
export function read(only: Pinned<Files> | null, path: Bytes, room: Bytes = NOTHING): Buf {
  const text = only !== null ? only.stagedText(path) : null;
  if (text !== null && u64(text.length) > MAX_STRING_LENGTH)
    throw new ThrownSysErrorError(SysErrorError.fromCode(SystemErrno.EFBIG, TAG_read));
  if (text !== null) return Buf.of(text);
  return driverFsRead(path, room);
}

export class ThrownNotRun {
  constructor(readonly error: NotRun) {}
}
