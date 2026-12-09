"use on demand";
import {
  Buf,
  concat,
  oneByte,
  orderOfBytes,
  stripPrefix,
  stripSuffix,
  trimAscii,
  trimAsciiEnd,
  twoBytes,
  utf8Of,
  zeros,
} from "../../../rust/buf.ts";
import {
  type Bytes,
  NOTHING,
  bytesNear,
  bytesOf,
  cut,
  endsWith,
  endsWithText,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiDigit,
  isAsciiLower,
  isSame,
  isText,
  lower,
  startsWith,
  startsWithText,
  storeWtf8,
} from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, caught, failureOf, holdsFor, orNull, orderOf, unreachable, wrappingSub } from "../../../rust/core.ts";
import { Formatter, displayed, formatted, isAsciiCode } from "../../../rust/formatting.ts";
import { addAsUtf8, asUtf8 } from "../../../rust/highway.ts";
import { absDiff, divCeil, maxI64, nextMultipleOf, usizeOf } from "../../../rust/integers.ts";
import { ThrownUsize, at4, at5, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { type Aim, type One, oneOf } from "../../../rust/pointers.ts";
import { mappedBytes } from "../../../rust/rare.ts";
import { Vec, filled, isSameList, only, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { Relaxed, bitOf, ch, latin1, letters, subarray, swap, wrapU64 } from "dough";
import { openMemory } from "../../archive/index.ts";
import { normalizeNpmEntryPath } from "../../archive/npm-path.ts";
import type { EObject } from "../../ast/e.ts";
import { type ArrayIterator, type Expr, arrayIteratorNext, dataEObject } from "../../ast/expr.ts";
import type { Property } from "../../ast/g.ts";
import { Indentation, IndentationCharacter, Log, Source } from "../../ast/index.ts";
import { Loader } from "../../ast/loader.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { COLORTERM, COLUMNS, HOME } from "../../bun-core/env-var.ts";
import {
  HighlighterOptions,
  type JSONFormatterUTF8,
  bytesToHexLowerString,
  dependencyUrl,
  fmtJavascript,
  formatJsonStringUtf8,
  itoa,
  jsonFormatterUTF8OptionsDefault,
  redactedNpmUrl,
} from "../../bun-core/fmt.ts";
import { replaceChar, withoutTrailingSlash } from "../../bun-core/index.ts";
import {
  Destination,
  argumentsIntoPrettyBufPrettyFmtInput,
  enableAnsiColorsStderr,
  enableAnsiColorsStdout,
  enableColorFor,
  err as outputErr,
  errGeneric,
  errSys,
  fileFrom,
  isStderrTty,
  isStdoutTty,
  outputPrintError,
  pretty,
  print,
  printBytes,
  printTintedTo,
  printTo,
} from "../../bun-core/output.ts";
import { fileWinsize } from "../../bun-core/progress.ts";
import {
  contains,
  containsChar,
  eqlComptime,
  hasPrefixComptime,
  immutableCountChar,
  immutableEndsWith,
  immutableIndexOfChar,
  immutableLastIndexOfChar,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  isValidUtf8,
  splitOnceChar,
} from "../../bun-core/string/immutable.ts";
import { MutableString } from "../../bun-core/string/mutable-string.ts";
import {
  type Fd,
  FileKind,
  STACK_CHECK_THRESHOLD,
  fdCwd,
  fdStderr,
  fdStdout,
  kindFromMode,
  zBoxAsBytes,
  zBoxAsZstr,
  zStrFromSliceWithNul,
  zStrIsEmpty,
} from "../../bun-core/util.ts";
import { defaultLoadersGet } from "../../bundler/options.ts";
import { sortVecUnstableBy } from "../../collections/index-sort.ts";
import { vecSlice } from "../../collections/vec-ext.ts";
import { boxU8sCmp, vecU8CmpOrd } from "../../common/answers.ts";
import { dropAsyncHTTP, dropOwnedIterator } from "../../common/members.ts";
import { ThrownLogAndInstallErrorError, ThrownUsizeAndUsize } from "../../common/records.ts";
import { Prepared, hasExtglobPrefix } from "../../glob/index.ts";
import { Method } from "../../http-types/method.ts";
import { ThrownHttpErrorError, errorErrNameName as httpErrorErrNameName } from "../../http/error.ts";
import { HeaderBuilder } from "../../http/header-builder.ts";
import type { HTTPResponseMetadata } from "../../http/index.ts";
import { DependencyVersionTag } from "../../install-types/resolver-hooks.ts";
import { dependencyVersionTagInfer, splitNameAndVersionOrLatest } from "../../install/dependency.ts";
import {
  ErrorKind as InstallErrorErrorKind,
  type InstallErrorError,
  ThrownInstallErrorError,
  errorErrNameName,
} from "../../install/error.ts";
import { buildUrlWithPrinter_VecU8AllocErrorFn } from "../../install/extract-tarball.ts";
import { type Integrity, tagIsSupported } from "../../install/integrity.ts";
import { LoadResultKind, Lockfile } from "../../install/lockfile.ts";
import { multiArrayListItemsDependencies, multiArrayListItemsName, multiArrayListItemsResolution } from "../../install/lockfile/package.ts";
import { TreeIteratorNodeModules } from "../../install/lockfile/tree.ts";
import { PackageManifest, type Scope, normalizeTarballUrl, responseError } from "../../install/npm.ts";
import { registryRequest } from "../../install/package-manager.ts";
import { DO_VERIFY_INTEGRITY, LogLevel } from "../../install/package-manager/package-manager-options.ts";
import { scopeForPackageName } from "../../install/package-manager/package-manager-resolution.ts";
import type { PackageManager } from "../../install/package-manager/process-dependency-list.ts";
import { WorkspaceManifests } from "../../install/package-manager/workspace-manifests.ts";
import { TAG_Npm } from "../../install/resolution.ts";
import { sendWithRetries } from "../../install/retry-timer.ts";
import { ThrownJsPrinterErrorError } from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson as jsPrinterPrintJson } from "../../js-printer/index.ts";
import { detectLightBackgroundProbing } from "../../md/ansi-renderer.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import {
  BTreeMap,
  Keys,
  Range,
  before,
  firstNot,
  mapAfter,
  placeOf,
  placeOf_VecU8U8s,
  put,
} from "../../model/alloc/collections/btree/map.ts";
import { BTreeSet } from "../../model/alloc/collections/btree/set.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { exit } from "../../model/core.ts";
import { Write } from "../../model/core/fmt.ts";
import { type Bound, BoundKind } from "../../model/core/ops/range.ts";
import { errorWriter, flush } from "../../model/core/output.ts";
import { SplitInclusiveMut } from "../../model/core/slice/iter.ts";
import { getThreadCount, init, remaining as utilRemaining } from "../../model/core/util.ts";
import { threadPoolEachWhile } from "../../model/index.ts";
import { verify } from "../../model/install/integrity.ts";
import type { Stat } from "../../model/libc/unix/linux-like/linux.ts";
import { countTokens, writeStr } from "../../model/runtime/cli/pm-diff-command.ts";
import { sha256Final, sha256Init, sha256Update } from "../../model/sha-hmac/sha/evp.ts";
import { canResolveBeneath } from "../../model/sys/linux-syscall.ts";
import {
  threadPoolEachIter,
  threadPoolEachPtr_UnitPmDiffCommandMemoryAndMutMutFileChangesFn,
  threadPoolHasWorkersForDiff,
  threadPoolMaxThreadsForDiff,
} from "../../model/threading/thread-pool.ts";
import { ErrorKind as ParsersErrorErrorKind, ThrownParsersErrorError } from "../../parsers/error.ts";
import { parsePackageJsonUtf8, parseUtf8 } from "../../parsers/json.ts";
import { basename, extension, isAbsolute } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { fromPortable } from "../../paths/portable.ts";
import { filled9Usize } from "./members.ts";
import { dropShadowedProperties, forEachDependency, publishedFiles, substitutionForSpec, substitutionPublished } from "./pack-command.ts";
import { packageManagerCommandHandleLoadLockfileErrorsFor } from "./package-manager-command.ts";
import {
  MAX_BYTES,
  type Normalized,
  OPTIONS_KEY,
  Options,
  Otherwise,
  PairKind,
  PmDiffNormalizeKindKind,
  type PmDiffNormalizePair,
  SIGNALS,
  countSignals,
  kindFor,
  looksMinified,
  normalize,
  normalizeKeyPair,
  normalizeMinifiedPair,
  notableBuiltin,
  parseOnly,
  standsFor,
  standsForRenamed,
} from "./pm-diff-normalize.ts";
import { type Op, Operation, type Projection, type Side, lineOps, project } from "./pm-diff-semantic.ts";
import { defang, defangControls, gainedInvisible as pmDiffUnseenGainedInvisible } from "./pm-diff-unseen.ts";
import { ThrownStrAndString } from "./records.ts";
import { type RuntimeErrorError, ThrownRuntimeErrorError, errorFromInstallErrorError, runtimeErrorErrorFromAllocError } from "../error.ts";
import { SlicedString, stringSlice } from "../../semver/index.ts";
import { versionTypeParse } from "../../semver/version.ts";
import { Dir } from "../../sys/dir.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";
import { type IteratorResult, existsZ, fstatat, fstatat_Dir, iterateOwned, lstatat, openDirAt, typedSpelling } from "../../sys/index.ts";
import { ErrorKind as TarErrorErrorKind, type TarErrorError, ThrownTarErrorError } from "../../tar/error.ts";
import { Dialect } from "../../tar/reader.ts";
import { Condition } from "../../threading/condition.ts";
import { GuardedBy } from "../../threading/guarded.ts";
import { URL } from "../../url/index.ts";

const ALSO_TABLE: Lasting<Bytes[]> = [
  letters(".bat"),
  letters(".c"),
  letters(".cc"),
  letters(".cmd"),
  letters(".cpp"),
  letters(".cs"),
  letters(".csv"),
  letters(".flow"),
  letters(".gyp"),
  letters(".gypi"),
  letters(".h"),
  letters(".hpp"),
  letters(".htm"),
  letters(".html"),
  letters(".jsonc"),
  letters(".less"),
  letters(".mdx"),
  letters(".ps1"),
  letters(".py"),
  letters(".scss"),
  letters(".svelte"),
  letters(".svg"),
  letters(".toml"),
  letters(".vue"),
  letters(".xml"),
  letters(".yaml"),
  letters(".yml"),
];

const APPLICATION_VND_NPM: Bytes = letters("application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8, */*");

const SCRIPT_KEYS_TABLE: Lasting<Bytes[]> = [
  letters("preinstall"),
  letters("install"),
  letters("postinstall"),
  letters("prepare"),
  letters("prepublish"),
  letters("preuninstall"),
  letters("postuninstall"),
];

class TintedAsWrite_2 extends Write {
  constructor(readonly it: Pinned<Tinted>) {
    super();
  }

  writeStr(a: string): true | null {
    return writeStr(this.it, a);
  }

  writeChar(a: u32): true | null {
    return this.it.writeChar(a);
  }

  writeFmt(a: string): true | null {
    return writeStr(this.it, a);
  }
}

export class DiffFlags implements Value {
  constructor(
    /** Compare bytes, not the canonical re-print of JS/CSS/JSON. */
    readonly raw: boolean,
    /** One JSON document instead of text. */
    readonly json: boolean,
    /** Lockstep-rename short locals in every JS file, not only ones that look minified. */
    readonly unminify: boolean,
    /** Fold equivalent syntax as well as layout. */
    readonly minify: boolean,
    /** Files differing only in whitespace count as unchanged. */
    readonly ignoreSpace: boolean,
    readonly nameOnly: boolean,
    readonly stat: boolean,
    readonly context: usize,
  ) {}
}

/** One side of the comparison, as the user wrote it. */
const enum SpecKind {
  Registry,
  Dir,
  Tarball,
}
type Spec =
  | { readonly kind: SpecKind.Registry; readonly name: Pinned<Buf>; readonly version: Pinned<Buf> }
  | { readonly kind: SpecKind.Dir; readonly value: Pinned<Buf> }
  | { readonly kind: SpecKind.Tarball; readonly value: Pinned<Buf> };

/** A materialized side: every file's contents by relative path. */
class Tree implements Value {
  constructor(
    readonly label: Inline<Pinned<Buf>>,
    readonly files: Inline<Pinned<BTreeMap<Pinned<Buf>, Pinned<Buf>>>>,
    /** Permission bits per path (0o755…), when the source records them. */
    readonly modes: Inline<Pinned<BTreeMap<Pinned<Buf>, u32>>>,
    /**
     * The registry manifest's entry for this version, as JSON. `null` unless this side came from a
     * registry.
     */
    readonly registryEntry: Pinned<Buf> | null,
    /** The tarball that holds the files, until `unpack` has read it. */
    public packed: Pinned<Buf> | null,
  ) {}

  moved(): Tree {
    return new Tree(this.label.moved(), this.files.moved(), this.modes.moved(), this.registryEntry, this.packed);
  }

  unpack(this: Pinned<Tree>): void {
    "use inline";
    const bytes = this.packed;
    this.packed = null;
    if (bytes !== null) readTarballInto(bytes.bytes(), this);
  }
}

/**
 * `original_cwd` is the folder the user ran the command from; inside a workspace the manager has since `chdir`ed
 * to its root, so relative paths and the no-argument form resolve against it.
 */
export function exec(
  pm: PackageManager,
  positionals: Lasting<Bytes[]>,
  diffArgs: Lasting<Bytes[]>,
  flags: DiffFlags,
  originalCwd: Bytes,
): void {
  "use tool";
  // `:path` (alone, or as a suffix on a registry spec) and anything after the two sides narrow the diff to files.
  const filters = pinned(new Vec<Pinned<Buf>>());
  const typed = pinned(new Vec<Bytes>());
  for (const arg of diffArgs) {
    const only = stripPrefix(arg, ":");
    if (only !== null) {
      filters.push(Buf.of(only));
    } else if (typed.length === 2) {
      filters.push(Buf.of(arg));
    } else {
      const parts = splitFilter(arg);
      if (parts !== null) {
        const [spec, only] = parts;
        typed.push(spec);
        filters.push(Buf.of(only));
      } else {
        typed.push(arg);
      }
    }
  }
  for (let i = 1; i < positionals.length; i++) {
    const arg = positionals[i];
    const only = stripPrefix(arg, ":");
    if (only !== null) {
      filters.push(Buf.of(only));
    } else if (typed.length === 2) {
      filters.push(Buf.of(arg));
    } else {
      const parts = splitFilter(arg);
      if (parts !== null) {
        const [spec, only] = parts;
        typed.push(spec);
        filters.push(Buf.of(only));
      } else {
        typed.push(arg);
      }
    }
  }
  filters.retain((f): boolean => f.length !== 0);
  const all = typed.all();
  const args = pinned(new Vec<Pinned<Buf>>());
  args.reserve(all.length);
  for (const item of all) {
    const f = (given: Bytes): Pinned<Buf> => {
      const home = HOME.getNotEmpty();
      const rest = stripPrefix(given, "~/");
      let base: Pinned<GenericPath<Pinned<HeapBackend>>>;
      let typed: Bytes;
      if (rest !== null && home !== null) {
        base = GenericPath.resolve([originalCwd, home]);
        typed = rest;
      } else if (looksLikePath(given) && !isAbsolute(given)) {
        base = GenericPath.fromU8(originalCwd);
        typed = given;
      } else {
        return Buf.of(given);
      }
      const spelling = typedSpelling(base.asSlice(), typed, fromPortable);
      const path = pinned(GenericPath.resolve([base.asSlice(), cowDeref_U8s(spelling)]));
      // The trailing separator is what tells a directory named `lib.tgz/` from a tarball.
      path.copyTrailingSepFrom(given);
      return Buf.of(path.asSlice());
    };
    args.push(f(item));
  }
  const [leftSpec, rightSpec] = resolveSides(pm, args.all(), originalCwd);
  // Two folders are compared as written, because the patch between them has to apply to the files
  // on disk.
  const asPublished = !(leftSpec.kind === SpecKind.Dir && rightSpec.kind === SpecKind.Dir);
  // `bun pm diff ./pkg` / `./pkg 2.0.0`: a registry side without a name takes it from the local side's package.json.
  let leftEarly: Pinned<Tree> | null = null;
  if ((leftSpec.kind === SpecKind.Dir || leftSpec.kind === SpecKind.Tarball) && rightSpec.kind === SpecKind.Registry) {
    const name = rightSpec.name;
    if (name.length === 0) {
      const local = pinned(materialize(pm, leftSpec, asPublished));
      viaUnreadable(() => local.unpack());
      name.become(packageNameIn(local));
      leftEarly = local;
    }
  }
  const right = pinned(materialize(pm, rightSpec, asPublished));
  if (leftSpec.kind === SpecKind.Registry) {
    const name = leftSpec.name;
    if (name.length === 0) {
      viaUnreadable(() => right.unpack());
      name.become(packageNameIn(right));
    }
  }
  const left = leftEarly ?? pinned(materialize(pm, leftSpec, asPublished));
  const threads = threadsWithStackOfThisOne();
  const packed = (tree: Pinned<Tree>): usize => {
    const treePacked = tree.packed;
    return treePacked !== null ? treePacked.length : 0;
  };
  const x = threadsJoin(
    threads,
    Math.min(packed(right), packed(left)),
    (): void => {
      right.unpack();
    },
    (): void => {
      left.unpack();
    },
  );
  const [unpackedRight, unpackedLeft] = x;
  try {
    if (unpackedRight instanceof ThrownUnreadable) throw unpackedRight;
    if (unpackedLeft instanceof ThrownUnreadable) throw unpackedLeft;
  } catch (e) {
    if (!(e instanceof ThrownUnreadable)) throw e;
    throw new ThrownRuntimeErrorError(unreadableReport(e.error));
  }
  // Show local paths the way they were typed, not as resolved against the invoking folder.
  const trees: Lasting<[Pinned<Tree>, Spec][]> = [
    [left, leftSpec],
    [right, rightSpec],
  ];
  for (const [tree, spec] of trees) {
    if (spec.kind === SpecKind.Dir || spec.kind === SpecKind.Tarball) {
      const p = spec.value;
      const bufs = args.all();
      const i = positionFrom(0, bufs.length, i => isSame(bufs[i].bytes(), p.bytes()));
      if (i !== null) tree.label.become(Buf.of(typed.room[i]));
      else if (i === null && args.length === 0) tree.label.become(Buf.ofText("."));
    }
  }
  if (filters.length !== 0) {
    const beforeL = left.files.len;
    const beforeR = right.files.len;
    const bufs = filters.all();
    const prepared = pinned(new Vec<Filter>());
    prepared.reserve(bufs.length);
    for (const buf of bufs) prepared.push(Filter.new(buf.bytes()));
    for (const tree of [left, right] as const) {
      tree.files.retain((path: Pinned<Buf>, given: Pinned<Buf>): boolean => {
        return prepared.all().some(x => x.matches(path.bytes()));
      });
      tree.modes.retainU32((path: Pinned<Buf>, given: Aim<u32>): boolean => {
        return prepared.all().some(x => x.matches(path.bytes()));
      });
    }
    if (left.files.keys.length === 0 && right.files.keys.length === 0 && beforeL + beforeR > 0) {
      Status.clear();
      const fmt = "no file in either side matches {}";
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const filter of filters.all()) {
        if (!isFirst) buf.addShort(0x202cn, 2);
        isFirst = false;
        buf.add(filter.bytes());
      }
      errGeneric(fmt, [asUtf8(buf.bytes())]);
      exit(1);
    }
  }
  printDiff(left, right, flags, threads);
  flush();
}

/** `name@1.2.3:lib/x.js` → (`name@1.2.3`, `lib/x.js`). Paths, URLs and drive letters keep their colons. */
function splitFilter(arg: Bytes): [Bytes, Bytes] | null {
  if (
    looksLikePath(arg) ||
    contains(arg, letters("://")) ||
    hasPrefixComptime(arg, letters("file:")) ||
    hasPrefixComptime(arg, letters("npm:"))
  )
    return null;
  const at = immutableIndexOfChar(arg, ch(":"));
  if (at === null) return null;
  return at > 0 ? [arg.subarray(0, at), arg.subarray(at + 1)] : null;
}

/** A filter names a file exactly, a directory (prefix), a bare file name anywhere in the package, or a glob. */
class Filter implements Value {
  constructor(
    readonly glob: Prepared<Bytes>,
    readonly isGlob: boolean,
  ) {}

  static new(filter: Bytes): Filter {
    const filter2 = stripPrefix(filter, "./") ?? filter;
    const filter3 = stripSuffix(filter2, "/") ?? filter2;
    return new Filter(Prepared.new(filter3), indexOfAny(filter3, letters("*?[{")) !== null || hasExtglobPrefix(filter3));
  }

  matches(path: Bytes): boolean {
    const filter = this.glob.getPattern();
    if (isSame(path, filter) || (path.length > filter.length && startsWith(path, filter) && path[filter.length] === ch("/"))) return true;
    if (this.isGlob) return this.glob.match(path).matches || (!containsChar(filter, ch("/")) && this.glob.match(basename(path)).matches);
    return !containsChar(filter, ch("/")) && isSame(basename(path), filter);
  }
}

function looksLikePath(spec: Bytes): boolean {
  "use inline";
  return startsWithText(spec, ".") || startsWithText(spec, "~/") || isAbsolute(spec);
}

function classify(spec: Bytes): Spec {
  if (looksLikePath(spec)) {
    if (
      immutableEndsWith(spec, letters(".tgz")) ||
      immutableEndsWith(spec, letters(".tar.gz")) ||
      immutableEndsWith(spec, letters(".tar"))
    ) {
      return { kind: SpecKind.Tarball, value: pinned(Buf.of(spec)) };
    }
    return { kind: SpecKind.Dir, value: pinned(Buf.of(spec)) };
  }
  const [name, version] = splitNameAndVersionOrLatest(spec);
  // Distinguish "no version given" from an explicit `@latest`.
  const explicit = spec.length > name.length;
  return { kind: SpecKind.Registry, name: pinned(Buf.of(name)), version: explicit ? pinned(Buf.of(version)) : pinned(new Buf()) };
}

/** Turns 0, 1 or 2 user arguments into the two sides to compare. */
function resolveSides(pm: PackageManager, args: Lasting<Pinned<Buf>[]>, originalCwd: Bytes): [Spec, Spec] {
  const registry = (name: Bytes, version: Bytes): Spec => ({
    kind: SpecKind.Registry,
    name: pinned(Buf.of(name)),
    version: pinned(Buf.of(version)),
  });
  if (args.length === 0) {
    // In a package folder: what is published under this name → the folder.
    return [
      registry(rootPackageName(pm, originalCwd).bytes(), letters("latest")),
      { kind: SpecKind.Dir, value: pinned(Buf.of(originalCwd)) },
    ];
  }
  if (args.length === 1) {
    const one = args[0];
    const local = classify(one.bytes());
    if (local.kind === SpecKind.Registry) {
      const { name, version } = local;
      // `name@a..b`
      const dots = indexOf(version.bytes(), letters(".."));
      if (dots !== null)
        return [
          registry(name.bytes(), version.room.subarray(0, dots)),
          registry(name.bytes(), version.room.subarray(dots + 2, version.length)),
        ];
      // `name` / `name@b`: the version this project has installed → b (default: latest).
      const buf = installedVersion(pm, name.bytes());
      if (buf === null) {
        Status.clear();
        errGeneric("{} is not in this project's lockfile; give two versions to compare, e.g. `bun pm diff {}@1.0.0 {}@2.0.0`", [
          asUtf8(name.bytes()),
          asUtf8(name.bytes()),
          asUtf8(name.bytes()),
        ]);
        exit(1);
      }
      const [bufName, installed] = buf;
      const target = version.length === 0 ? pinned(Buf.ofText("latest")) : version;
      return [
        { kind: SpecKind.Registry, name: pinned(bufName.clone()), version: installed },
        { kind: SpecKind.Registry, name: bufName, version: target },
      ];
    }
    // A folder or tarball on its own: what is published under *its* package.json name → it (named once unpacked).
    return [registry(NOTHING, letters("latest")), local];
  }
  if (args.length === 2) {
    const a = args[0];
    const b = args[1];
    const left = classify(a.bytes());
    // `name 2`: as with a single argument, a bare name on the left means the installed
    // version of that package, if there is one.
    if (left.kind === SpecKind.Registry) {
      const { name, version } = left;
      if (version.length === 0) {
        const installed = installedVersion(pm, name.bytes());
        if (installed !== null) {
          const [lhs, installedLhs] = installed;
          name.become(lhs);
          version.become(installedLhs);
        }
      }
    }
    // Matches `2`, `^2`, `>=2 <4` and `latest`: what package.json would read as a version
    // or range. Other dist-tags do not match, because a word like `next` is also a package.
    const isBareVersion = (s: Spec): boolean => {
      if (s.kind === SpecKind.Registry) {
        const name = s.name;
        if (
          s.version.length === 0 &&
          (dependencyVersionTagInfer(name.bytes()) === DependencyVersionTag.Npm || isText(name.bytes(), "latest"))
        )
          return true;
      }
      return false;
    };
    const r = classify(b.bytes());
    let right: Spec;
    if (left.kind === SpecKind.Registry && isBareVersion(r)) {
      const name = left.name;
      // `name@1 2` — a bare second version reuses the first name.
      if (r.kind !== SpecKind.Registry) unreachable();
      const bare = r.name;
      right = { kind: SpecKind.Registry, name: pinned(name.clone()), version: bare };
    } else if ((left.kind === SpecKind.Dir || left.kind === SpecKind.Tarball) && isBareVersion(r)) {
      // `./pkg 2` — after a folder/tarball, that package's own name (filled in once unpacked).
      if (r.kind !== SpecKind.Registry) unreachable();
      const bare = r.name;
      right = { kind: SpecKind.Registry, name: new Buf(), version: bare };
    } else {
      right = r;
    }
    return [left, right];
  }
  unreachable();
}

function packageNameIn(tree: Pinned<Tree>): Buf {
  const place = placeOf_VecU8U8s(tree.files.keys.all(), letters("package.json"));
  const result = place instanceof ThrownUsizeAndUsize ? null : place;
  const packageJson = result !== null ? tree.files.values.room[result[0]].room[result[1]] : null;
  const buf = packageJson !== null ? packageJsonName(packageJson.bytes()) : null;
  if (buf === null) {
    Status.clear();
    errGeneric('{} has no package.json "name" to look up in the registry', [asUtf8(tree.label.bytes())]);
    exit(1);
  }
  return buf.moved();
}

function packageJsonName(bytes: Bytes): Pinned<Buf> | null {
  const src = allocSliceCopy2(bytes);
  const room = Log.init();
  const packageJsonUtf8 = parsePackageJsonUtf8(Source.initPathString(letters("package.json"), src), room);
  const json = packageJsonUtf8 instanceof ThrownParsersErrorError ? null : packageJsonUtf8;
  if (json === null) return null;
  const name = json.getStringCloned(letters("name"));
  if (name === null) return null;
  return isNpmName(name) ? Buf.of(name) : null;
}

/**
 * npm's package-name grammar (lowercase URL-safe, optional `@scope/`), so nothing else from a package.json is
 * ever printed as a name or sent to a registry.
 */
function isNpmName(name: Bytes): boolean {
  const okPart = (p: Bytes): boolean =>
    p.length !== 0 &&
    p.length <= 214 &&
    !startsWithText(p, ".") &&
    !startsWithText(p, "_") &&
    p.every(x => isAsciiLower(x) || isAsciiDigit(x) || x === 45 || x === 46 || x === 95 || x === 126);
  const rest = stripPrefix(name, "@");
  if (rest !== null) {
    const slash = immutableIndexOfChar(rest, ch("/"));
    if (slash === null) return false;
    return okPart(rest.subarray(0, slash)) && okPart(rest.subarray(slash + 1));
  }
  return okPart(name);
}

function rootPackageName(pm: PackageManager, originalCwd: Bytes): Buf {
  const path = pinned(GenericPath.fromParts([originalCwd, letters("package.json")]));
  // The folder we are in, before the workspace root the manager walked up to.
  const bytes = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path.asSlice()), ThrownSysErrorError);
  if (!(bytes instanceof ThrownSysErrorError)) {
    const name = packageJsonName(bytes.bytes());
    if (name !== null) return name.moved();
  }
  const name = pm.rootPackageJsonNameAtTimeOfInit;
  if (!isNpmName(name)) {
    Status.clear();
    errGeneric(
      "no package name to compare against: run this inside a package, or pass two specs (e.g. `bun pm diff react@18.0.0 react@19.0.0`)",
    );
    exit(1);
  }
  return Buf.of(name);
}

/**
 * Returns the npm package that `name` refers to in the folder the command was run in, and the
 * version the lockfile resolved for it. `name` may be an alias of that package.
 */
function installedVersion(pm: PackageManager, name: Bytes): [Pinned<Buf>, Pinned<Buf>] | null {
  // Detach the lockfile while it loads so it and the manager are not borrowed through each other.
  const pmLockfile = pm.lockfile;
  pm.lockfile = Lockfile.default();
  const log = Log.init();
  const logLevel = pm.options.logLevel;
  const broken = pmLockfile.loadFromCwd(pm, log, true);
  let loaded: boolean;
  switch (broken.kind) {
    case LoadResultKind.Ok:
      loaded = true;
      break;
    case LoadResultKind.NotFound:
      loaded = false;
      break;
    case LoadResultKind.Err:
      // A lockfile that exists but will not load is reported as that, not as "package not installed".
      log.print(errorWriter());
      packageManagerCommandHandleLoadLockfileErrorsFor(broken, logLevel, "");
      loaded = false;
      break;
  }
  pm.lockfile = pmLockfile;
  if (!loaded) return null;
  const member = pm.rootPackageId.get(pm.lockfile, pm.workspaceNameHash);
  const lockfile = pm.lockfile;
  const stringBuf = lockfile.buffers.stringBytes.bytes();
  const names = multiArrayListItemsName(lockfile.packages);
  const resolutions = multiArrayListItemsResolution(lockfile.packages);
  // Several copies may be installed, so search in the order `require(name)` would: first the
  // dependencies of the package the command was run in, then the root node_modules.
  const all = multiArrayListItemsDependencies(lockfile.packages);
  const own = member < all.length ? all[member] : null;
  const folders = pinned(TreeIteratorNodeModules.init(lockfile));
  const iteratorNext = folders.next(null);
  const hoisted: Lasting<u32[]> = iteratorNext !== null ? iteratorNext.dependencies : [];
  const [from, end]: [u32, u32] = own !== null ? [own.off, own.end()] : [0, 0];
  // Fall back to a copy that is nested deeper, or that is only installed under an alias.
  const namesEnd = names.length;
  let found: usize | null = null;
  outer: {
    for (let item = from; item < end; item++) {
      if (!isSame(stringSlice(lockfile.buffers.dependencies.room[item].name, stringBuf), name)) continue;
      const id = lockfile.buffers.resolutions.room[item];
      if (id < resolutions.length && resolutions[id].tag === TAG_Npm) {
        found = id;
        break outer;
      }
    }
    for (const item of hoisted) {
      if (!isSame(stringSlice(lockfile.buffers.dependencies.room[item].name, stringBuf), name)) continue;
      const id = lockfile.buffers.resolutions.room[item];
      if (id < resolutions.length && resolutions[id].tag === TAG_Npm) {
        found = id;
        break outer;
      }
    }
    for (let item = 0; item < namesEnd; item++) {
      if (!isSame(stringSlice(names[item], stringBuf), name)) continue;
      if (item < resolutions.length && resolutions[item].tag === TAG_Npm) {
        found = item;
        break outer;
      }
    }
  }
  if (found === null) return null;
  const version = resolutions[found].npm().version;
  return [pinned(Buf.of(stringSlice(names[found], stringBuf))), Buf.ofText(formatted(f => version.fmt(stringBuf).fmt(f)))];
}

/**
 * A one-line status on stderr while a side is fetched or read, erased before anything else prints — so a large
 * package or a slow registry never looks like a hang. Only when stderr is an interactive terminal.
 */
class Status implements Value {
  unused: u8 = 0;

  static show(what: string, label: Bytes): Pinned<Status> | null {
    if (!isStderrTty() || !enableAnsiColorsStderr()) return null;
    outputPrintError(`\u001b[2m${what} ${asUtf8(cowDeref_U8s(defang(label)))}\xe2\x80\xa6\u001b[0m\r`);
    flush();
    STATUS_SHOWN[0] = true;
    return new Status();
  }

  /** Erase the line; also called before a fatal error, since `Global.exit` never runs `Drop`. */
  static clear(): void {
    if (Relaxed.exchange(STATUS_SHOWN, 0, false)) {
      outputPrintError("\u001b[2K\r");
      flush();
    }
  }

  drop(this: Pinned<Status>): void {
    Status.clear();
  }

  [Symbol.dispose](this: Pinned<Status>): void {
    "use inline";
    this.drop();
  }
}

const STATUS_SHOWN: Lasting<boolean[]> = only<boolean>(false);

function materialize(pm: PackageManager, spec: Spec, asPublished: boolean): Tree {
  const status =
    spec.kind === SpecKind.Registry
      ? Status.show("fetching", concat(spec.name.bytes(), letters("@"), spec.version.bytes()).bytes())
      : Status.show("reading", spec.value.bytes());
  try {
    switch (spec.kind) {
      case SpecKind.Registry: {
        const { name, version } = spec;
        return fetchRegistryTree(pm, name.bytes(), version.bytes());
      }
      case SpecKind.Tarball: {
        const path = spec.value;
        const b = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path.bytes()), ThrownSysErrorError);
        if (b instanceof ThrownSysErrorError) {
          const err = b.error;
          Status.clear();
          errSys(err, "failed to read {}", [asUtf8(path.bytes())]);
          exit(1);
        }
        return new Tree(
          /* label */ path.clone(),
          /* files */ new BTreeMap<Pinned<Buf>, Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
          /* modes */ new BTreeMap<Pinned<Buf>, u32>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<u32>>>(), 0),
          /* registryEntry */ null,
          /* packed */ b,
        );
      }
      case SpecKind.Dir: {
        const path = spec.value;
        return readDirTree(path.bytes(), asPublished ? pm : null);
      }
    }
    unreachable();
  } finally {
    if (status !== null) status.drop();
  }
  unreachable();
}

/** Why a tarball was not unpacked. The main thread reports it, so that timing does not pick one of two errors. */
const enum UnreadableKind {
  Damaged,
  Alloc,
}
type Unreadable = { readonly kind: UnreadableKind.Damaged; readonly value: string } | { readonly kind: UnreadableKind.Alloc };

function unreadableReport(self: Unreadable): RuntimeErrorError {
  "use inline";
  if (self.kind === UnreadableKind.Damaged) {
    const message = self.value;
    Status.clear();
    errGeneric("{}", [message]);
    exit(1);
  }
  return runtimeErrorErrorFromAllocError();
}

function readTarballInto(bytes: Bytes, tree: Pinned<Tree>): void {
  const fail = (err: TarErrorError, message: string): Unreadable => {
    if (err.kind === TarErrorErrorKind.Alloc) return { kind: UnreadableKind.Alloc };
    return { kind: UnreadableKind.Damaged, value: `${asUtf8(tree.label.bytes())}: ${message}` };
  };
  const memory = openMemory(bytes, Dialect.Npm);
  let e: ThrownTarErrorError;
  if (memory instanceof ThrownTarErrorError) {
    e = memory;
    throw new ThrownUnreadable(fail(e.error, "failed to read tarball"));
  }
  for (;;) {
    const nextEntry = memory.nextEntry();
    let e: ThrownTarErrorError;
    if (nextEntry instanceof ThrownTarErrorError) {
      e = nextEntry;
      throw new ThrownUnreadable(fail(e.error, "failed to read archive header"));
    }
    if (nextEntry === null) break;
    if (nextEntry.kind() !== FileKind.File) continue;
    const perm = nextEntry.perm() & 0x1ff;
    const size = usizeOf(wrapU64(maxI64(nextEntry.size, 0n)));
    const self = normalizeNpmEntryPath(nextEntry);
    const rel = pinned(GenericPath.fromU8(self.asSlice()));
    if (zStrIsEmpty(rel.asSlice())) continue;
    const self2 = pinned(rel.intoPortable());
    const rel2 = pinned(Buf.of(self2.asSlice()));
    const data = pinned(new Buf());
    // The header can claim any size.
    data.reserveExactly(Math.min(size, bytes.length));
    const readerData = memory.readData(size, data);
    let e2: ThrownTarErrorError;
    if (readerData instanceof ThrownTarErrorError) {
      e2 = readerData;
      const rel = rel2.bytes();
      throw new ThrownUnreadable(fail(e2.error, `${asUtf8(rel)}: failed to read archive data`));
    }
    tree.modes.insert(rel2.clone(), perm, vecU8CmpOrd);
    tree.files.insertBuf(rel2, data);
  }
}

/** With `asPublishedBy`, `workspace:` and `catalog:` versions read as `bun pm pack` publishes them. */
function readDirTree(root: Bytes, asPublishedBy: PackageManager | null): Tree {
  const tree = pinned(
    new Tree(
      /* label */ Buf.of(root),
      /* files */ new BTreeMap<Pinned<Buf>, Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
      /* modes */ new BTreeMap<Pinned<Buf>, u32>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<u32>>>(), 0),
      /* registryEntry */ null,
      /* packed */ null,
    ),
  );
  const result = caught(() => Dir.open(root), ThrownSysErrorError);
  if (result instanceof ThrownSysErrorError) {
    const err = result.error;
    Status.clear();
    errSys(err, "failed to open {}", [asUtf8(root)]);
    exit(1);
  }
  const dir = result;
  const rootDir = dir;
  let rootDirLives = true;
  try {
    // A tree with holes would report those files as deleted, so any read failure is fatal.
    const fail = (err: Pinned<SysErrorError>, rel: Bytes): never => {
      Status.clear();
      errSys(err, "failed to read {}/{}", [asUtf8(root), asUtf8(rel)]);
      exit(1);
    };
    // A package (has a package.json) is read as `bun pm pack` would publish it: `files`, .npmignore/.gitignore,
    // bins — not the whole checkout with its vendor/ and build/.
    block: {
      const result = caught((): Pinned<Buf> => File.readFrom(rootDir, letters("package.json")), ThrownSysErrorError);
      if (!(result instanceof ThrownSysErrorError)) {
        const pkg = result;
        // This has to come before the parse below, because it parses other package.json files.
        const manifests = asPublishedBy !== null ? manifestsFor(asPublishedBy, root, pkg.bytes()) : null;
        const src = allocSliceCopy2(pkg.bytes());
        let expr: Expr | ThrownParsersErrorError;
        const room = Log.init();
        expr = parsePackageJsonUtf8(Source.initPathString(letters("package.json"), src), room);
        if (!(expr instanceof ThrownParsersErrorError)) {
          dropShadowedProperties(expr);
          // pack crashes on a malformed `files`; here that just means "not a package we understand": full walk.
          const f = expr.get(letters("files"));
          if (f !== null) {
            const array = f.asArray();
            if (array !== null) {
              let a = array;
              let ok: boolean = true;
              for (;;) {
                const ref = new Ref<ArrayIterator>(a);
                const result = arrayIteratorNext(ref);
                a = ref.value;
                if (result === null) break;
                const more = result.asString() !== null;
                ok &&= more;
              }
              if (!ok) break block;
            } else {
              break block;
            }
          }
          // pack's own error paths crash without unwinding: no status line to print over.
          Status.clear();
          const queue = publishedFiles(rootDir, root, expr, LogLevel.Silent)[0];
          for (const path of queue.intoPaths().all()) {
            const rel = zBoxAsBytes(path);
            const bytes = caught((): Pinned<Buf> => File.readFrom(rootDir, rel), ThrownSysErrorError);
            if (!(bytes instanceof ThrownSysErrorError)) {
              const result2 = caught((): Pinned<Stat> => fstatat_Dir(rootDir, zBoxAsZstr(path)), ThrownSysErrorError);
              if (!(result2 instanceof ThrownSysErrorError)) {
                const st = pinned(result2.copy());
                tree.modes.insert(Buf.of(rel), st.stMode & 0x1ff, vecU8CmpOrd);
              }
              tree.files.insertBuf(Buf.of(rel), bytes);
            } else {
              const err = bytes.error;
              fail(err, rel);
              unreachable();
            }
          }
          const pkg2 = manifests !== null ? pinned(withPublishedVersions(pkg.bytes(), expr, manifests, root)) : pkg;
          tree.files.insertBuf(Buf.ofText("package.json"), pkg2);
          return tree.moved();
        }
      }
    }
    rootDirLives = false;
    const stack = pinned(vecOf<[Pinned<Dir>, Pinned<Buf>]>([[rootDir, new Buf()]]));
    try {
      while (stack.length > 0) {
        const [dir, prefix] = stack.pop();
        const it = iterateOwned(dir);
        try {
          const dir = it.getDir();
          for (;;) {
            const result = caught((): Pinned<IteratorResult> | null => it.next(), ThrownSysErrorError);
            if (!(!(result instanceof ThrownSysErrorError) && result !== null)) {
              if (!(result instanceof ThrownSysErrorError) && result === null) break;
              if (!(result instanceof ThrownSysErrorError)) unreachable();
              const err = result.error;
              fail(err, prefix.bytes());
              unreachable();
            }
            const entry = result;
            const name = entry.name;
            if (isText(name, "node_modules") || isText(name, ".git")) continue;
            const rel = pinned(prefix.clone());
            if (rel.length !== 0) rel.push(ch("/"));
            rel.add(name);
            // Some filesystems leave d_type blank: ask lstat what the entry itself is first.
            const k = entry.kind;
            let ownKind: FileKind;
            if (k === FileKind.Unknown) {
              const result = caught((): Pinned<Stat> => lstatat(dir, entry.name), ThrownSysErrorError);
              if (!(result instanceof ThrownSysErrorError)) {
                const st = pinned(result.copy());
                ownKind = kindFromMode(st.stMode);
              } else {
                const err = result.error;
                fail(err, rel.bytes());
                unreachable();
              }
            } else {
              ownKind = k;
            }
            // A symlink is read through to a file; a dangling one has nothing to show and a linked folder could loop.
            let kind: FileKind;
            if (ownKind === FileKind.SymLink) {
              const result = caught((): Pinned<Stat> => fstatat(dir, entry.name), ThrownSysErrorError);
              if (!(result instanceof ThrownSysErrorError)) {
                const st = pinned(result.copy());
                kind = kindFromMode(st.stMode);
              } else {
                continue;
              }
            } else {
              kind = ownKind;
            }
            // Windows always reports d_type; a symlink is read through (a linked folder just fails the read).
            switch (kind) {
              case FileKind.Directory: {
                if (ownKind === FileKind.SymLink) break;
                const result = caught((): Fd => openDirAt(dir, name), ThrownSysErrorError);
                if (!(result instanceof ThrownSysErrorError)) {
                  const sub = result as i32;
                  stack.push([Dir.fromFd(sub), rel]);
                } else {
                  const err = result.error;
                  fail(err, rel.bytes());
                  unreachable();
                }
                break;
              }
              case FileKind.File: {
                const result = caught((): Pinned<Buf> => File.readFromFd(dir, name), ThrownSysErrorError);
                if (!(result instanceof ThrownSysErrorError)) {
                  const bytes = result as Pinned<Buf>;
                  const result2 = caught((): Pinned<Stat> => fstatat(dir, entry.name), ThrownSysErrorError);
                  if (!(result2 instanceof ThrownSysErrorError)) {
                    const st = pinned(result2.copy());
                    tree.modes.insert(rel.clone(), st.stMode & 0x1ff, vecU8CmpOrd);
                  }
                  tree.files.insertBuf(rel, bytes);
                } else {
                  const err = result.error;
                  fail(err, rel.bytes());
                  unreachable();
                }
                break;
              }
            }
          }
        } finally {
          dropOwnedIterator(it);
        }
      }
      return tree.moved();
    } finally {
      for (const item of stack.all()) item[0].drop();
    }
  } finally {
    if (rootDirLives) rootDir.drop();
  }
}

/**
 * Returns the manifests that `bun pm pack` in `dir` would use to resolve the `workspace:` and
 * `catalog:` specifiers in `manifest`.
 */
function manifestsFor(pm: PackageManager, dir: Bytes, manifest: Bytes): WorkspaceManifests | null {
  if (!contains(manifest, letters("workspace:")) && !contains(manifest, letters("catalog:"))) return null;
  // The manager is in the project's root. Run outside of a project, there is no package.json to load.
  if (!existsZ(zStrFromSliceWithNul(letters("package.json\u0000")))) return null;
  const result: WorkspaceManifests | null = orNull(() => WorkspaceManifests.tryLoad(pm), ThrownLogAndInstallErrorError);
  return result !== null && result.containsPackageDir(dir) ? result : null;
}

/** `manifest` (`dir`'s package.json, parsed as `json`) with its `workspace:` and `catalog:` versions as published. */
function withPublishedVersions(manifest: Bytes, json: Expr, manifests: WorkspaceManifests, dir: Bytes): Buf {
  // The string token of each version to replace (its start and end in `manifest`), and what replaces it.
  const edits = pinned(new Vec<[usize, usize, Pinned<Buf>]>());
  forEachDependency(json, (given, dependency) => {
    const { key: name, value: version } = dependency;
    if (!(name !== null && version !== null)) return;
    const name2 = name.asUtf8StringLiteral();
    const spec = version.asUtf8StringLiteral();
    if (!(name2 !== null && spec !== null)) return;
    // A version that doesn't resolve is left as written. pack would refuse to publish it.
    const packCommandSubstitution = substitutionForSpec(spec);
    const published: Pinned<Buf> | ThrownStrAndString | null =
      packCommandSubstitution !== null
        ? caught((): Pinned<Buf> => substitutionPublished(packCommandSubstitution, manifests, dir, name2), ThrownStrAndString)
        : null;
    if (!(published !== null && !(published instanceof ThrownStrAndString))) return;
    // So does one spelled with JSON escapes.
    if (version.loc < 0) return;
    const at = version.loc;
    const end = at + spec.length + 2;
    const from = at + 1;
    const to = end - 1;
    if (from <= to && to <= manifest.length && isSame(manifest.subarray(from, to), spec)) {
      edits.push([at, end, published]);
      return;
    }
  });
  sortVecUnstableBy(edits, (a, b) => {
    return orderOf(a[0], b[0]);
  });
  const out = pinned(new Buf(manifest.length));
  let copied: usize = 0;
  const all = edits.all();
  for (const [at, end, published] of all) {
    out.add(manifest.subarray(copied, at));
    out.addText(displayed(formatJsonStringUtf8(published.bytes(), jsonFormatterUTF8OptionsDefault())));
    copied = end;
  }
  out.add(manifest.subarray(copied));
  return out.moved();
}

/** Fetches `name`'s manifest, resolves `version` (exact, range, or dist-tag), downloads that tarball and unpacks it in memory. */
function fetchRegistryTree(pm: PackageManager, name: Bytes, version: Bytes): Tree {
  const scope = scopeForPackageName(pm, name);
  const manifestUrl = `${asUtf8(withoutTrailingSlash(scope.url.href))}/${displayed(dependencyUrl(name))}`;
  // The abbreviated packument has versions + dist, all this needs; full ones run to tens of MB.
  const body = pinned(registryGet(pm, scope, URL.parse(bytesNear(manifestUrl)), true, APPLICATION_VND_NPM, [name, version]));
  const log = Log.init();
  const m = PackageManifest.parse(scope.manifestCacheKey(), log, body.list.bytes(), name, NOTHING, NOTHING, 0, true);
  if (!(!(m instanceof ThrownInstallErrorError) && m !== null)) {
    if (!(m instanceof ThrownInstallErrorError) && m === null) {
      Status.clear();
      errGeneric("failed to parse the registry manifest for {}", [asUtf8(name)]);
      exit(1);
    }
    if (!(m instanceof ThrownInstallErrorError)) unreachable();
    const err = m.error;
    Status.clear();
    outputErr(errorErrNameName(err), "failed to parse the registry manifest for {}", [asUtf8(name)]);
    exit(1);
  }
  const version2 = version.length === 0 ? letters("latest") : version;
  const r = m.findBySpec(version2);
  if (r instanceof ThrownInstallErrorError) {
    if (!(
      r instanceof ThrownInstallErrorError &&
      (r.error.kind === InstallErrorErrorKind.DistTagNotFound || r.error.kind === InstallErrorErrorKind.NoMatchingVersion)
    )) {
      if (!(r instanceof ThrownInstallErrorError)) unreachable();
      const err: InstallErrorError = r.error;
      throw new ThrownRuntimeErrorError(errorFromInstallErrorError(err));
    }
    Status.clear();
    errGeneric("no version of {} matches {}", [asUtf8(name), asUtf8(version2)]);
    // What is there instead: the newest releases and the dist-tags.
    const all = m.releaseVersions();
    const count = Math.min(all.length, 5);
    const recent = pinned(new Vec<string>());
    recent.reserve(count);
    for (let i = 0; i < count; i++) {
      const formatter = new Formatter();
      all[all.length - 1 - i].fmt(m.stringBuf).fmt(formatter);
      recent.push(formatter.text);
    }
    if (recent.length !== 0) {
      const p = recent.all().join(", ");
      printTintedTo(Destination.Stderr, c => `${c.d}recent versions:${c.r} ${p}\n`);
    }
    const versions = m.pkg.distTags.versions.get(m.versions);
    const externalStrings = m.pkg.distTags.tags.get(m.externalStrings);
    const count2 = Math.min(externalStrings.length, versions.length);
    const tags = pinned(new Vec<string>());
    tags.reserve(count2);
    for (let i = 0; i < count2; i++) {
      const t = externalStrings[i].slice(m.stringBuf);
      const bytes = cowDeref_U8s(defang(t));
      const formatter = new Formatter();
      versions[i].fmt(m.stringBuf).fmt(formatter);
      tags.push(`${asUtf8(bytes)}: ${formatter.text}`);
    }
    if (tags.length !== 0) {
      const p = tags.all().join(", ");
      printTintedTo(Destination.Stderr, c => `${c.d}tags:${c.r} ${p}\n`);
    }
    exit(1);
  }
  const label = pinned(new Buf());
  const formatter = new Formatter();
  r.version.fmt(m.stringBuf).fmt(formatter);
  addAsUtf8(label, name);
  label.push(64);
  label.addText(formatter.text);
  // The version keys are parsed the way `PackageManifest.parse` parses them, so this finds the
  // same entry that `found` was built from.
  let e: ThrownParsersErrorError;
  const room = Log.init();
  const utf8 = parseUtf8(Source.initPathString(NOTHING, body.list.bytes()), room);
  let expr: Expr | null;
  if (utf8 instanceof ThrownParsersErrorError) {
    e = utf8;
    expr = null;
  } else {
    expr = utf8;
  }
  const expr2 = expr !== null ? expr.getObject(letters("versions")) : null;
  let registryEntry: Pinned<Buf> | null;
  if (expr2 !== null) {
    const f = (versions: Expr): Pinned<Buf> | null => {
      const versions2 = dataEObject(versions.data);
      if (versions2 === null) return null;
      const all = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(versions2)!.properties);
      let found: Pinned<Buf> | null = null;
      for (const item of all) {
        const f = (entry: Pinned<Property>): Pinned<Buf> | null => {
          const key = entry.key;
          if (key === null) return null;
          const key2 = key.asString();
          if (key2 === null) return null;
          const parsed = pinned(versionTypeParse(SlicedString.init(key2, key2)));
          if (!parsed.valid || !parsed.version.min().eql(r.version)) return null;
          const expr = entry.value;
          if (expr === null) return null;
          return jsonText(expr, true);
        };
        const buf = f(item);
        if (buf !== null) {
          found = buf;
          break;
        }
      }
      return found;
    };
    registryEntry = f(expr2);
  } else {
    registryEntry = null;
  }
  let tarballUrl: Pinned<Buf> = r.tarballUrl(m);
  if (tarballUrl.length === 0) {
    tarballUrl = buildUrlWithPrinter_VecU8AllocErrorFn(scope.url.href, name, r.version, m.stringBuf, args => {
      const v = pinned(new Buf());
      v.addText(args);
      return v;
    });
  }
  // The same serialisation `bun install` requests and keys `.npmrc` lines by.
  let tarballUrl2: Bytes;
  const normalized2 = normalizeTarballUrl(tarballUrl.bytes());
  let normalized: boolean;
  if (normalized2 !== null) {
    tarballUrl2 = normalized2;
    normalized = true;
  } else {
    tarballUrl2 = tarballUrl.bytes();
    normalized = false;
  }
  const tarball = pinned(registryGet(pm, scope, URL.parse(tarballUrl2), normalized, null, null));
  if ((pm.options.do_ & DO_VERIFY_INTEGRITY) === DO_VERIFY_INTEGRITY) {
    const locked = pm.lockfile.npmIntegrity(name, r.version);
    const all: Lasting<(Pinned<Integrity> | null)[]> = [r.package_.integrity.copy(), locked === null ? null : locked.copy()];
    for (const expected of all) {
      if (expected === null) continue;
      const expected2 = pinned(expected.copy());
      if (tagIsSupported(expected2.tag) && !verify(expected2, tarball.list.bytes())) {
        Status.clear();
        errGeneric("Integrity check failed for tarball: {}", [asUtf8(cowDeref_U8s(defang(label.bytes())))]);
        exit(1);
      }
    }
  }
  return new Tree(
    label.moved(),
    /* files */ new BTreeMap<Pinned<Buf>, Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
    /* modes */ new BTreeMap<Pinned<Buf>, u32>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<u32>>>(), 0),
    registryEntry,
    /* packed */ tarball.list,
  );
}

function registryGet(
  pm: PackageManager,
  scope: Pinned<Scope>,
  url: Pinned<URL>,
  normalized: boolean,
  accept: Bytes | null,
  forError: [Bytes, Bytes] | null,
): MutableString {
  const headers = HeaderBuilder.default();
  if (accept !== null) headers.count(letters("Accept"), accept);
  // The same rule as `bun install` decides which credentials, if any, follow the URL.
  const tarballCredentials = pm.options.tarballCredentials(scope, url, normalized);
  const authorization = tarballCredentials !== null ? tarballCredentials.authorizationParts(url) : null;
  if (authorization !== null) {
    const [scheme, value] = authorization;
    headers.count(letters("Authorization"), NOTHING);
    headers.content.cap += scheme.length + value.length;
    headers.count(letters("npm-auth-type"), letters("legacy"));
  }
  headers.allocate();
  if (accept !== null) headers.append(letters("Accept"), accept);
  // Raw-byte append: a non-UTF-8 token through Display would grow past the reserved count.
  if (authorization !== null) {
    const [scheme, value] = authorization;
    headers.appendBytesValueBytes(letters("Authorization"), scheme, value);
    headers.append(letters("npm-auth-type"), letters("legacy"));
  }
  const responseBuf = MutableString.init(0x10000);
  const displayUrl = url.href;
  const req = registryRequest(pm, Method.GET, url, headers.entries, headers.content.writtenSlice(), NOTHING);
  let reqLives = true;
  try {
    let r: HTTPResponseMetadata | ThrownHttpErrorError;
    try {
      reqLives = false;
      r = sendWithRetries(pm, req, responseBuf);
    } catch (e) {
      if (!(e instanceof ThrownHttpErrorError)) throw e;
      r = e;
    }
    if (r instanceof ThrownHttpErrorError) {
      const err = r.error;
      Status.clear();
      const url = redactedNpmUrl(displayUrl);
      outputErr(httpErrorErrNameName(err), "GET {} failed", [formatted(f => url.fmt2(f))]);
      exit(1);
    }
    if (r.response.statusCode >= 400) {
      Status.clear();
      responseError(displayUrl, r, forError, responseBuf, false);
    }
    return responseBuf.moved();
  } finally {
    if (reqLives) dropAsyncHTTP(req);
  }
}

const enum Semantic {
  Text,
  /** Both sides parse and print identically: whitespace/quotes/semicolons only. */
  FormattingOnly,
  /** Hunks were computed on the canonical re-print (gutter shows original lines when known). */
  Normalized,
  /** JSON / CSS shown as their canonical print (no source map to project through). */
  Reprinted,
  /** `-w`: the bytes differ but not once runs of whitespace are collapsed. */
  WhitespaceOnly,
  /** CRLF ↔ LF and nothing else. */
  LineEndingsOnly,
  /** Same bytes, different permission bits. */
  ModeOnly,
  /**
   * Original lines shown, but what counts as a change was decided on the canonical form; `hidden` textual
   * differences were folded away as equivalent.
   */
  Projected,
}

export class FileChange implements Value {
  constructor(
    readonly path: Bytes,
    readonly highlight: boolean,
    public semantic: Semantic,
    /** Both sides re-print identically (known in every mode; only the terminal view acts on it). */
    public formattingOnly: boolean,
    /** (old, new) permission bits when both are known and differ, or a new file arrives executable. */
    readonly modeChange: [u32, u32] | null,
    /** A parseable kind that was skipped (size cap or parse failure), for the header. */
    public notNormalized: string | null,
    /** New `import`/`require` specifiers and risky-API counts vs the old side, filled when both sides parsed. */
    readonly newImports: Inline<Pinned<Vec<Pinned<Buf>>>>,
    readonly signalDeltas: Inline<Pinned<Vec<[string, usize]>>>,
    readonly old: Bytes | null,
    readonly new_: Bytes | null,
    public added: usize,
    public removed: usize,
    public binary: boolean,
    public becameBinary: boolean,
    public gainedTerminalEscapes: boolean,
    public gainedBidiControls: boolean,
    public gainedInvisible: usize,
    /** `*.js.map`: regenerated on every build, never worth reading. */
    public sourcemap: boolean,
    /** Textually different shown lines folded away as equivalent by the key. */
    public hidden: usize,
    /** Un-minified view: per printed line, where it came from in the original (`line:col`, 1-based), per side. */
    public origin: [Pinned<Vec<[u32, u32]>>, Pinned<Vec<[u32, u32]>>] | null,
    readonly hunks: Inline<Pinned<Buf>>,
  ) {}

  bytes(this: Pinned<FileChange>): usize {
    "use inline";
    const all: Lasting<(Bytes | null)[]> = [this.old, this.new_];
    let sum: usize = 0;
    for (const item of all) {
      if (item === null) continue;
      sum += item.length;
    }
    return sum;
  }

  isJs(this: Pinned<FileChange>): boolean {
    "use inline";
    const kind = kindFor(this.path);
    if (kind !== null && kind.kind === PmDiffNormalizeKindKind.Js) return true;
    return false;
  }

  isFormattingOnly(this: Pinned<FileChange>): boolean {
    return this.formattingOnly && this.gainedInvisible === 0;
  }

  /** `invisibleLabel` follows. */
  formattingLabel(this: Pinned<FileChange>): string {
    "use inline";
    if (this.gainedInvisible === 0) return "formatting only";
    return "formatting,";
  }

  invisibleLabel(this: Pinned<FileChange>): string {
    "use inline";
    if (this.gainedInvisible === 0) return "";
    const gained = this.gainedInvisible;
    return ` +${gained} invisible`;
  }

  isSourcemap(this: Pinned<FileChange>): boolean {
    // Because of the colon, this prefix can only start JSON, never a JavaScript program.
    if (!immutableEndsWith(this.path, letters(".map"))) return false;
    const bytes = this.new_ ?? this.old;
    return bytes !== null && startsWithText(bytes, '{"version":');
  }

  /** Only the terminal view with hunks uses the re-print of a deleted file. */
  isParsed(this: Pinned<FileChange>, flags: DiffFlags, style: Pinned<Style>): boolean {
    "use inline";
    return !flags.raw && kindFor(this.path) !== null && (this.new_ !== null || (style.pretty && style.hunks));
  }

  /** About how long comparing and coloring the file take, in bytes that are parsed or colored. Others take far less. */
  work(this: Pinned<FileChange>, flags: DiffFlags, style: Pinned<Style>): usize {
    const isReadClosely = this.highlight || this.isParsed(flags, style);
    return Math.trunc(this.bytes() / (isReadClosely ? 1 : 16));
  }

  memory(this: Pinned<FileChange>, flags: DiffFlags, style: Pinned<Style>): Memory {
    // `isBinary` may parse such a file to find out, and most often gives up at once.
    const sides = this.old;
    const sides2 = this.new_;
    let found: boolean = false;
    for (const item of [sides, sides2] as const) {
      if (item === null) continue;
      if (hasEarlyNul(item)) {
        found = true;
        break;
      }
    }
    const isParsed = this.isParsed(flags, style);
    let memory = Memory.default();
    if (this.isSourcemap() && !found) return memory;
    const bytess: Lasting<(Bytes | null)[]> = [sides, sides2];
    for (const side of bytess) {
      if (side === null) continue;
      if (found) {
        memory = memory.withAtMost(memory.atMost + side.length);
      } else if (isParsed && side.length <= MAX_BYTES) {
        const tokens = Math.max(countTokens(side), Math.trunc(side.length / 8));
        memory = memory.withAtMost(memory.atMost + tokens);
        memory = memory.withLikely(memory.likely + tokens);
      } else {
        const more = Math.max(2 * countLines(side), Math.trunc(side.length / 8));
        memory = memory.withAtMost(memory.atMost + more);
      }
    }
    return memory;
  }
}

/** About how much memory comparing a file takes, in tokens: words, signs and line ends. */
export class Memory implements Value {
  constructor(
    /** A line that is not parsed counts as two tokens, eight bytes as at least one, and a byte that may be binary as one. */
    readonly atMost: usize,
    /** Only the tokens that are parsed. */
    readonly likely: usize,
  ) {}

  withAtMost(value: usize): Memory {
    "use inline";
    return new Memory(value, this.likely);
  }

  withLikely(value: usize): Memory {
    "use inline";
    return new Memory(this.atMost, value);
  }

  static default(): Memory {
    return new Memory(0, 0);
  }

  /** For two files that are compared one after the other. */
  max(other: Memory): Memory {
    return new Memory(Math.max(this.atMost, other.atMost), Math.max(this.likely, other.likely));
  }
}

function isJsLike(path: Bytes): boolean {
  "use inline";
  const kind = kindFor(path);
  return (
    (kind !== null && (kind.kind === PmDiffNormalizeKindKind.Js || kind.kind === PmDiffNormalizeKindKind.Json)) ||
    endsWithText(path, ".jsonc")
  );
}

function isOnlyRead(path: Bytes, text: Bytes): boolean {
  const name = pinned(mappedBytes(basename(path), lower));
  let some = ENDINGS.some(x => endsWith(name.bytes(), x));
  if (!some) {
    const wanted = name.bytes();
    some =
      isSame(wanted, NAMES[0]) ||
      isSame(wanted, NAMES[1]) ||
      isSame(wanted, NAMES[2]) ||
      isSame(wanted, NAMES[3]) ||
      isSame(wanted, NAMES[4]) ||
      isSame(wanted, NAMES[5]) ||
      isSame(wanted, NAMES[6]);
  }
  return some && !isText(name.bytes(), "cmakelists.txt") && !startsWithText(text, "#!");
}

const ENDINGS: Lasting<Bytes[]> = [
  letters(".d.ts"),
  letters(".d.mts"),
  letters(".d.cts"),
  letters(".md"),
  letters(".markdown"),
  letters(".rst"),
  letters(".txt"),
];

const NAMES: Lasting<Bytes[]> = [
  letters("authors"),
  letters("changelog"),
  letters("copying"),
  letters("licence"),
  letters("license"),
  letters("notice"),
  letters("readme"),
];

/** To a shell, make or Perl, the `\r` is part of the last word of the line. */
function readsCrlfAsLf(path: Bytes, text: Bytes): boolean {
  if (kindFor(path) !== null || isOnlyRead(path, text)) return true;
  const buffer = pinned(mappedBytes(extension(path), lower));
  return ALSO.some(other => isSame(other, buffer.bytes())) && !startsWithText(text, "#!");
}

const ALSO: Lasting<Bytes[]> = ALSO_TABLE;

function hasTerminalEscapes(bytes: Bytes): boolean {
  "use inline";
  return containsChar(bytes, 27) || contains(bytes, letters("\xc2\x9b"));
}

/** U+202A–U+202E, U+2066–U+2069 (embedding/override/isolate) — the Trojan Source set. */
function hasBidiControls(bytes: Bytes): boolean {
  const bidiAt = (i: usize): boolean => {
    const holds =
      i + 2 < bytes.length &&
      ((bytes[i + 1] === 128 && holdsFor(bytes[i + 2], c => c >= 170 && c <= 174)) ||
        (bytes[i + 1] === 129 && holdsFor(bytes[i + 2], c => c >= 166 && c <= 169)));
    return holds;
  };
  let from: usize = 0;
  for (;;) {
    const i = immutableIndexOfChar(bytes.subarray(from), 226);
    if (i === null) break;
    const i2 = from + i;
    if (bidiAt(i2)) return true;
    from = i2 + 1;
  }
  return false;
}

/** Drops a `\r` that ends a line (before `\n` or at end of file); a CR in the middle of a line stays (and is drawn). */
function stripCr(bytes: Bytes): Buf {
  const out = pinned(new Buf(bytes.length));
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (!(b === 13 && holdsFor(i + 1, at => !(at < bytes.length) || bytes[at] === 10))) out.push(b);
  }
  return out.moved();
}

/**
 * Every run of spaces, tabs and line endings becomes one byte and leading/trailing runs go, for `-w`. A line break
 * stays one: it ends a comment or a command. What follows a backslash decides if the command goes on, `#!` only
 * counts at the start, and to a shell a form feed or a `\r` on its own is part of a word.
 */
function collapseWhitespace(bytes: Bytes): Buf {
  const out = pinned(new Buf(bytes.length));
  let pending: u8 | null = null;
  for (let at = 0; at < bytes.length; at++) {
    const b = bytes[at];
    if (pending === null && out.length > 0 && out.room[out.length - 1] === ch("\\")) {
      out.push(b);
      continue;
    }
    switch (b) {
      case 10:
        pending = b as u8 | null;
        continue;
      case 13: {
        const at2 = at + 1;
        if (at2 < bytes.length && bytes[at2] === 10) continue;
        break;
      }
      case ch(" "):
      case 9:
        pending = pending ?? ch(" ");
        continue;
    }
    const isKept = out.length !== 0 || startsWithText(bytes.subarray(at), "#!");
    const old = pending;
    pending = null;
    if (old !== null && isKept) out.push(old);
    out.push(b);
  }
  return out.moved();
}

/**
 * Like git, treats a file with a NUL byte near the start as binary. The exceptions are files that
 * something reads as text, such as scripts and the file types that Bun loads as text.
 */
function isBinary(path: Bytes, bytes: Bytes): boolean {
  if (!(hasEarlyNul(bytes) && !startsWithText(bytes, "#!") && !endsWithText(path, ".sh"))) return false;
  const loader = defaultLoadersGet(extension(path));
  if (loader !== null) {
    if (loader === Loader.Wasm || loader === Loader.Napi) return true;
    return false;
  }
  return normalize(letters("as.js"), bytes, Options.default()) === null;
}

function hasEarlyNul(bytes: Bytes): boolean {
  "use inline";
  return containsChar(bytes.subarray(0, Math.min(bytes.length, 0x2000)), 0);
}

function sha256Hex(bytes: Bytes): string {
  const digest = zeros(32);
  let hasher = sha256Init();
  hasher = sha256Update(hasher, bytes);
  hasher = sha256Final(hasher, digest);
  return bytesToHexLowerString(digest);
}

/**
 * Summarizes a change whose contents are not shown, for example
 * `15 → 74 bytes, sha256 1a2b3c4d5e6f → 0f9e8d7c6b5a`.
 */
function binarySummary(c: Pinned<FileChange>): string {
  const hash = (side: Bytes | null): string => (side !== null ? sha256Hex(side) : "none");
  const old = c.old;
  const bytes = c.new_;
  const how = Formatter.with(1879048224, null, 12);
  const how2 = Formatter.with(1879048224, null, 12);
  return `${old !== null ? old.length : 0} \xe2\x86\x92 ${bytes !== null ? bytes.length : 0} bytes, sha256 ${how.padded(hash(c.old))} \xe2\x86\x92 ${how2.padded(hash(c.new_))}`;
}

function countLines(bytes: Bytes): usize {
  "use inline";
  if (bytes.length === 0) return 0;
  return immutableCountChar(bytes, 10) + bitOf(!endsWithText(bytes, "\n"));
}

/**
 * Returns `prefix` + `path` the way a patch header names a file. A name that `git apply` or GNU
 * patch would otherwise misread is C-quoted, which both understand.
 */
function patchName(prefix: Bytes, path: Bytes): Buf {
  const needsQuotes = (b: u8): boolean => {
    if (b <= 32 || b === 127 || b === 34 || b === 92) return true;
    return false;
  };
  if (!path.some(x => needsQuotes(x))) return concat(prefix, path);
  const out = pinned(concat(letters('"'), prefix));
  for (const b of path) {
    if (b === ch('"') || b === ch("\\")) {
      out.add(twoBytes(ch("\\"), b));
    } else if (b <= 31 || b === 127) {
      const how = Formatter.with(1761607712, 3, null);
      out.push(92);
      out.addText(how.number(b.toString(8)));
    } else {
      out.push(b);
    }
  }
  out.push(ch('"'));
  return out.moved();
}

/** Starts the threads that files are unpacked and compared on. */
export type PmDiffCommandThreads = usize;

/** A file that nests too deep for the stack is not parsed, so a thread gets at least as much as this one has left. */
function threadsWithStackOfThisOne(): PmDiffCommandThreads {
  "use inline";
  const remaining = utilRemaining(init()) + STACK_CHECK_THRESHOLD;
  return nextMultipleOf(remaining, STACK_STEP) + THREAD_START;
}

/** Upper bound on the stack that a thread has used when it starts on a file. */
const THREAD_START: usize = 64 << 10;

/**
 * What the calling thread has left of its stack varies from run to run, because the kernel starts it at a
 * random address. The stack size is rounded up to a multiple of this, so that it doesn't.
 */
const STACK_STEP: usize = 1 << 20;

/** The pool must not be moved once it has started a thread. */
function threadsPoolFor(self: PmDiffCommandThreads, changes: Lasting<Pinned<FileChange>[]>, flags: DiffFlags, style: Pinned<Style>): void {
  let sum: usize = 0;
  for (const change of changes) {
    if (change.semantic === Semantic.ModeOnly) continue;
    sum += change.work(flags, style);
  }
  const threads = Math.min(Math.min(1 + Math.trunc(sum / WORK_PER_THREAD), getThreadCount()), MAX_THREADS);
  canResolveBeneath();
}

/** One more thread per this much work. With less, starting it costs more than it saves. */
const WORK_PER_THREAD: usize = 64 << 10;

/** More take more memory, and no less time on real packages. */
const MAX_THREADS: usize = 8;

/** Like `tryJoin`, but runs both on this thread instead of neither. */
function threadsJoin(
  self: PmDiffCommandThreads,
  bytes: usize,
  here: () => void,
  there: () => void,
): [true | ThrownUnreadable, true | ThrownUnreadable] {
  const result = failureOf(() => here(), ThrownUnreadable);
  const result2 = failureOf(() => there(), ThrownUnreadable);
  return [result, result2];
}

/** Like `tryJoin`, but runs both on this thread instead of neither. */
export function threadsJoin_VecPmDiffSemanticOpPmDiffSemanticSideAndPmDi3i7fid(
  self: PmDiffCommandThreads,
  bytes: usize,
  here: () => Pinned<Vec<Op>>,
  there: () => [Side, Side],
): [Pinned<Vec<Op>>, [Side, Side]] {
  return [here(), there()];
}

class Queue implements Value {
  constructor(
    /** The parts that no thread has taken yet, by `Memory.atMost` and then by position. */
    readonly parts: Inline<Pinned<BTreeMap<[usize, usize], Lasting<Pinned<FileChange>[]>>>>,
    /** `Memory.atMost` of the parts that are being compared. */
    readonly running: Inline<Pinned<Vec<usize>>>,
    /** How many tokens these may have in total, without the largest. */
    readonly besideLargest: usize,
  ) {}

  moved(): Queue {
    return new Queue(this.parts.moved(), this.running.moved(), this.besideLargest);
  }

  /** How many tokens one more part may have. */
  room(this: Pinned<Queue>): usize {
    const all = this.running.all();
    let sum: usize = 0;
    for (const item of all) sum += item;
    const all2 = this.running.all();
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of all2) {
      if (top === null || orderOf(item, top) >= 0) {
        best = item;
        top = item;
      }
    }
    if (best !== null && sum > this.besideLargest) return this.besideLargest - (sum - best);
    return USIZE_MAX;
  }
}

/** Compares the files on the threads of `pool`, or on this one without it. */
function compareAll(
  changes: Lasting<Pinned<FileChange>[]>,
  flags: DiffFlags,
  style: Pinned<Style>,
  threads: PmDiffCommandThreads,
  pool: true | null,
): void {
  const files = pinned(new Vec<Pinned<FileChange>>());
  for (const change of changes) {
    if (change.semantic === Semantic.ModeOnly) continue;
    files.push(change);
  }
  if (pool === null) {
    for (const file of files.all()) compare(file, flags, style, threads);
    return;
  }
  let inPart: usize = 0;
  let iterator: SplitInclusiveMut = new SplitInclusiveMut(files.all(), file => {
    const more = file.work(flags, style);
    inPart += more;
    const isFull = inPart >= WORK_PER_PART;
    if (isFull) inPart = 0;
    return isFull;
  });
  const parts = pinned(new Vec<[Memory, Lasting<Pinned<FileChange>[]>]>());
  for (;;) {
    const iteratorRest = iterator.rest;
    const position = positionFrom(0, iteratorRest.length, i => iterator.pred(iteratorRest[i]));
    const end = position !== null ? position + 1 : iterator.rest.length;
    const old = iterator.rest;
    iterator = iterator.withRest([]);
    const first = subarray(old, 0, end);
    const rest = subarray(old, end);
    iterator = iterator.withRest(rest);
    if (end <= 0) break;
    parts.push([Memory.default(), first]);
  }
  const workers = Math.min(threadPoolMaxThreadsForDiff(), parts.length);
  threadPoolEachPtr_UnitPmDiffCommandMemoryAndMutMutFileChangesFn(
    true,
    (given, given2, given3) => {
      const fileChanges = given2.value[1];
      let sum = given2.value[0];
      for (const fileChange of fileChanges) sum = sum.max(fileChange.memory(flags, style));
      given2.value = [sum, given2.value[1]];
    },
    parts.all(),
  );
  const memorys = parts.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const [memory] of memorys) {
    const key = memory.likely;
    if (top === null || orderOf(key, top) >= 0) {
      best = memory.likely;
      top = key;
    }
  }
  const workersRoomy = pinned(roomy<usize>(workers));
  const besideLargest = Math.min(Math.max(best ?? 0, MIN_BESIDE), MAX_BESIDE);
  const partsMemorys = parts.all();
  const all = pinned(new Vec<[[usize, usize], Lasting<Pinned<FileChange>[]>]>());
  all.reserve(partsMemorys.length);
  for (let i = 0; i < partsMemorys.length; i++) {
    const partsMemory = partsMemorys[i];
    all.push([[partsMemory[0].atMost, i], partsMemory[1]]);
  }
  sortPart(all.room, 0, all.length, (x, y) => {
    const pair = x[0];
    const pair2 = y[0];
    const pairX = pair[0];
    const x2 = pair2[0];
    const x3 = pair[1];
    const x4 = pair2[1];
    return orderOf(pairX, x2) || orderOf(x3, x4);
  });
  const map = pinned(
    new BTreeMap<[usize, usize], Lasting<Pinned<FileChange>[]>>(
      new Vec<Pinned<Vec<[usize, usize]>>>(),
      new Vec<Pinned<Vec<Lasting<Pinned<FileChange>[]>>>>(),
      0,
    ),
  );
  for (const [k, v] of all.all()) map.insertUsizeAndUsize(k, v);
  const shared = GuardedBy.new<Pinned<Queue>, never>(new Queue(map.moved(), workersRoomy.moved(), besideLargest));
  const hasRoom = Condition.new();
  const work = (): void => {
    let queue = shared.lock();
    let queueLives = true;
    try {
      while (queue.unsynchronizedValue.parts.keys.length !== 0) {
        const to: [usize, usize] = [queue.unsynchronizedValue.room(), USIZE_MAX];
        const bound: Bound<[usize, usize]> = { kind: BoundKind.Unbounded } as Bound<[usize, usize]>;
        let from: [usize, usize];
        switch (bound.kind) {
          case BoundKind.Included: {
            const it = bound.value;
            from = firstNot(queue.unsynchronizedValue.parts.keys.all(), k => {
              const x = k[0];
              const x2 = it[0];
              const x3 = k[1];
              const x4 = it[1];
              return (orderOf(x, x2) || orderOf(x3, x4)) < 0;
            });
            break;
          }
          case BoundKind.Excluded: {
            const it = bound.value;
            from = firstNot(queue.unsynchronizedValue.parts.keys.all(), k => {
              const x = k[0];
              const x2 = it[0];
              const x3 = k[1];
              const x4 = it[1];
              return (orderOf(x, x2) || orderOf(x3, x4)) <= 0;
            });
            break;
          }
          case BoundKind.Unbounded:
            from = [0, 0];
            break;
        }
        const bound2: Bound<[usize, usize]> = { kind: BoundKind.Included, value: to } as Bound<[usize, usize]>;
        let to2: [usize, usize];
        switch (bound2.kind) {
          case BoundKind.Included: {
            const it = bound2.value;
            to2 = firstNot(queue.unsynchronizedValue.parts.keys.all(), k => {
              const x = k[0];
              const x2 = it[0];
              const x3 = k[1];
              const x4 = it[1];
              return (orderOf(x, x2) || orderOf(x3, x4)) <= 0;
            });
            break;
          }
          case BoundKind.Excluded: {
            const it = bound2.value;
            to2 = firstNot(queue.unsynchronizedValue.parts.keys.all(), k => {
              const x = k[0];
              const x2 = it[0];
              const x3 = k[1];
              const x4 = it[1];
              return (orderOf(x, x2) || orderOf(x3, x4)) < 0;
            });
            break;
          }
          case BoundKind.Unbounded:
            to2 = [queue.unsynchronizedValue.parts.keys.length, 0];
            break;
        }
        const fitting = pinned(
          new Range<[usize, usize], Lasting<Pinned<FileChange>[]>>(
            queue.unsynchronizedValue.parts.keys.all(),
            queue.unsynchronizedValue.parts.values.all(),
            from,
            to2,
          ),
        );
        const x = fitting.from[0];
        const fittingX = fitting.to[0];
        const x2 = fitting.from[1];
        const x3 = fitting.to[1];
        let fileChanges: [[usize, usize], Lasting<Pinned<FileChange>[]>] | null;
        if ((orderOf(x, fittingX) || orderOf(x2, x3)) < 0) {
          fitting.to = before(fitting.keys, fitting.to);
          fileChanges = [fitting.keys[fitting.to[0]].room[fitting.to[1]], fitting.values[fitting.to[0]].room[fitting.to[1]]];
        } else {
          fileChanges = null;
        }
        const next = fileChanges !== null ? fileChanges[0] : null;
        const fileChanges3 = next !== null ? queue.unsynchronizedValue.parts.removeEntryUsizeAndUsize(next) : null;
        if (fileChanges3 === null) {
          hasRoom.waitGuarded(queue);
          continue;
        }
        const tokens = fileChanges3[0][0];
        const part = fileChanges3[1];
        queue.unsynchronizedValue.running.push(tokens);
        // Each thread wakes the next, if that one finds a part or can end.
        const room = pinned(new Keys<[usize, usize], Lasting<Pinned<FileChange>[]>>(queue.unsynchronizedValue.parts.iter()));
        const roomX = room.inner.range.from[0];
        const x4 = room.inner.range.to[0];
        const x5 = room.inner.range.from[1];
        const x6 = room.inner.range.to[1];
        let fileChanges4: [[usize, usize], Lasting<Pinned<FileChange>[]>] | null;
        if ((orderOf(roomX, x4) || orderOf(x5, x6)) < 0) {
          const [part, at] = room.inner.range.from;
          room.inner.range.from = mapAfter(room.inner.range.keys, room.inner.range.from);
          fileChanges4 = [room.inner.range.keys[part].room[at], room.inner.range.values[part].room[at]];
        } else {
          fileChanges4 = null;
        }
        if (fileChanges4 === null || fileChanges4[0][0] <= queue.unsynchronizedValue.room()) hasRoom.notifyOne();
        queueLives = false;
        queue.drop();
        for (const file of part) compare(file, flags, style, threads);
        const sharedNext = shared.lock();
        if (queueLives) queue.drop();
        queue = sharedNext;
        queueLives = true;
        const all = queue.unsynchronizedValue.running.all();
        const at = positionFrom(0, all.length, i => all[i] === tokens);
        if (at !== null) queue.unsynchronizedValue.running.swapRemoveNumber(at);
      }
      hasRoom.notifyOne();
      return;
    } finally {
      if (queueLives) queue.drop();
    }
  };
  // This thread does not join in: whether a file is parsed must not depend on the thread that takes it.
  threadPoolEachIter(
    true,
    (given, given2) => {
      work();
    },
    workers,
    [0, workers],
  );
}

/**
 * Beside one file of any size, files with as many tokens as the largest parsed one has are
 * compared at the same time, within these limits. A token takes some 100 bytes of memory.
 */
const MIN_BESIDE: usize = 128 << 10;

const MAX_BESIDE: usize = 4 << 20;

/** A part ends with the file that brings it to this much work, so small files do not take a turn each. */
const WORK_PER_PART: usize = 16 << 10;

/** Decides what changed between the two sides of a file, and renders it. */
function compare(change: Pinned<FileChange>, flags: DiffFlags, style: Pinned<Style>, threads: PmDiffCommandThreads): void {
  const { path, old, new_ } = change;
  const oldBinary = old !== null ? isBinary(path, old) : null;
  const newBinary = new_ !== null ? isBinary(path, new_) : null;
  change.binary = oldBinary === true || newBinary === true;
  change.becameBinary = oldBinary === false && newBinary === true;
  const gained = (has: (a: Bytes) => boolean): boolean => new_ !== null && has(new_) && !(old !== null && has(old));
  change.gainedTerminalEscapes = !change.binary && gained(hasTerminalEscapes);
  change.gainedBidiControls = !change.binary && gained(hasBidiControls);
  if (new_ !== null && newBinary !== null && !newBinary) {
    const old2 = old !== null && oldBinary === false ? old : null;
    change.gainedInvisible = pmDiffUnseenGainedInvisible(old2, new_);
  }
  change.sourcemap = change.isSourcemap();
  if (change.binary || change.sourcemap) return;
  const all: Lasting<Bytes[]> = old !== null ? [old] : [];
  const bytess: Lasting<Bytes[]> = new_ !== null ? [new_] : [];
  let found: boolean = true;
  outer: {
    for (const item of all) {
      if (!readsCrlfAsLf(path, item)) {
        found = false;
        break outer;
      }
    }
    for (const item of bytess) {
      if (!readsCrlfAsLf(path, item)) {
        found = false;
        break outer;
      }
    }
  }
  const style2 = pinned(new Style(style.pretty, style.escape, style.hunks, /* showsCr */ !found, style.width, style.palette));
  if (style2.pretty) {
    if (old !== null && new_ !== null) {
      if (absDiff(old.length, new_.length) === 1 || containsChar(old, 13) || containsChar(new_, 13)) {
        const self = viewBytes(old, style2);
        const other = viewBytes(new_, style2);
        if (isSame(cowDeref_U8s(self), cowDeref_U8s(other))) {
          change.semantic = Semantic.LineEndingsOnly;
          return;
        }
      }
    }
  }
  // Like `formatting only`, a terminal-view summary; piped output stays a complete patch.
  let onlySpacing: boolean = flags.ignoreSpace && style2.pretty;
  if (onlySpacing) {
    if (old !== null && new_ !== null) {
      const buffer = pinned(collapseWhitespace(old));
      const buffer2 = pinned(collapseWhitespace(new_));
      onlySpacing = isSame(buffer.bytes(), buffer2.bytes());
    } else {
      onlySpacing = false;
    }
  }
  // To Python, YAML, make, a shell's here-document or a string, spacing is not layout.
  if (onlySpacing && (flags.raw || (new_ !== null && isOnlyRead(path, new_)))) {
    change.semantic = Semantic.WhitespaceOnly;
    return;
  }
  // Readable JS is compared on the aggressive key and shown as written; minified JS is shown re-printed,
  // so it gets the gentler display print.
  const isParsed = change.isParsed(flags, style2);
  const jsFamily = change.isJs();
  const readableJs =
    jsFamily && isParsed && !flags.unminify && !(old !== null && looksMinified(old)) && !(new_ !== null && looksMinified(new_));
  const nopts = new Options(
    flags.minify,
    /* dce */ false,
    /* relayout */ true,
    /* sourceMap */ style2.pretty && (style2.hunks || (old !== null && new_ !== null)),
  );
  const popts = readableJs
    ? new Options(
        /* minifySyntax */ true,
        /* dce */ true,
        /* relayout */ false,
        /* sourceMap */ style2.pretty && old !== null && new_ !== null,
      )
    : nopts;
  let renamed: [Pinned<Normalized>, Pinned<Normalized>] | null = null as [Pinned<Normalized>, Pinned<Normalized>] | null;
  // Canonical re-print: same parser and printer on both sides, so only meaning survives.
  let normOld: Pinned<Normalized> | null;
  let normNew: Pinned<Normalized> | null;
  if (!isParsed) {
    normOld = null;
    normNew = null;
  } else if (isParsed && readableJs && old !== null && new_ !== null) {
    // Both sides of readable JS are keyed together so their locals get lockstep names.
    const keyPair = normalizeKeyPair(path, old, new_, popts, Otherwise.PrintApart, threads);
    if (keyPair.kind === PairKind.Renamed) {
      const { old, new_: new2 } = keyPair;
      normOld = old;
      normNew = new2;
    } else {
      const old = keyPair.old;
      const keyPairNew = keyPair.new_;
      normOld = old;
      normNew = keyPairNew;
    }
  } else if (isParsed && !readableJs && old !== null && new_ !== null && jsFamily && style2.pretty) {
    const minifiedPair = normalizeMinifiedPair(path, old, new_, nopts, threads);
    if (minifiedPair.kind === PairKind.Renamed) {
      const { old, new_: new2 } = minifiedPair;
      const apart = minifiedPair.apart;
      renamed = [old, new2];
      normOld = apart.value[0];
      normNew = apart.value[1];
    } else {
      const old = minifiedPair.old;
      const minifiedPairNew = minifiedPair.new_;
      normOld = old;
      normNew = minifiedPairNew;
    }
  } else if (isParsed && old !== null && new_ === null && !looksMinified(old)) {
    // The print of a removed file is only ever shown in place of minified code.
    normOld = parseOnly(path, old, popts);
    normNew = null;
  } else {
    normOld = old !== null ? normalize(path, old, popts) : null;
    normNew = new_ !== null ? normalize(path, new_, popts) : null;
  }
  if (isParsed) {
    const tooBig = (b: Bytes | null): boolean => b !== null && b.length > MAX_BYTES;
    if (tooBig(old) || tooBig(new_)) change.notNormalized = "too large to normalize";
    else if ((old !== null && normOld === null) || (new_ !== null && normNew === null)) change.notNormalized = "not parsed";
  }
  if (normNew !== null) {
    const normalizeds: Lasting<Pinned<Normalized>[]> = normOld !== null ? [normOld] : [];
    const all = pinned(new Vec<Pinned<Buf>>());
    for (const part of normalizeds) {
      for (const import2 of part.imports.all()) all.push(import2);
    }
    sortPart(all.room, 0, all.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    all.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const set = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), all.length));
    for (const it of all.all()) {
      const end = set.all.length;
      put<Pinned<Buf>>(set.all, [end, 0], it);
    }
    for (const imp of normNew.imports.all()) if (set.insert(imp, vecU8CmpOrd)) change.newImports.push(imp.clone());
    const before = normOld !== null ? countSignals(normOld.text.bytes()) : filled9Usize(0);
    const after = countSignals(normNew.text.bytes());
    for (let i = 0; i < SIGNALS.length; i++) {
      const label = SIGNALS[i][1];
      if (after[i] > before[i]) change.signalDeltas.push([label, after[i] - before[i]]);
    }
  }
  const reprintEqual = normOld !== null && normNew !== null && isSame(normOld.text.bytes(), normNew.text.bytes());
  // Equal re-prints prove the code is the same; comments and TypeScript types are not in the re-print, so
  // those are checked separately before anything is called "formatting only".
  if (onlySpacing && reprintEqual) {
    change.semantic = Semantic.WhitespaceOnly;
    return;
  }
  change.formattingOnly = reprintEqual && !jsFamily;
  if (
    old !== null &&
    new_ !== null &&
    normOld !== null &&
    normNew !== null &&
    style2.pretty &&
    (jsFamily || normOld.wasMinified || normNew.wasMinified) &&
    (normOld.wasMinified || normNew.wasMinified || flags.unminify)
  ) {
    // Patch output must apply to the real files, so only the terminal view uses the re-print.
    // Minified: the original is one enormous line, so an un-minified re-print stands in as the source —
    // locals renamed in lockstep, banner comment as written — and the folded key decides what changed.
    change.semantic = Semantic.Normalized;
    const x = renamed;
    let dispO: Pinned<Normalized>;
    let dispN: Pinned<Normalized>;
    if (x !== null) {
      const [co, cn] = x;
      dispO = co;
      dispN = cn;
    } else {
      dispO = normOld;
      dispN = normNew;
    }
    const shownO = withBanner(old, dispO);
    const shownN = withBanner(new_, dispN);
    const bytess: Lasting<[Bytes, Pinned<Normalized>, Shown][]> = [
      [old, normOld, shownO],
      [new_, normNew, shownN],
    ];
    const faithful = bytess.every(x => {
      const shown = x[2];
      return renamed !== null
        ? standsForRenamed(path, x[0], shown.text.bytes(), nopts, threads)
        : standsFor(path, x[1], shown.text.bytes(), nopts);
    });
    let keys: PmDiffNormalizePair | null;
    if (jsFamily && faithful) {
      const options = OPTIONS_KEY;
      keys = normalizeKeyPair(path, old, new_, options, Otherwise.GiveUp, threads);
    } else {
      keys = null;
    }
    if (!faithful) {
      // A re-print that does not parse as the same file is not shown in the file's
      // place. The raw text is diffed instead.
      change.semantic = Semantic.Text;
      unifiedHunks(old, new_, flags.context, style2, change);
    } else {
      done3: {
        if (keys !== null && keys.kind === PairKind.Renamed) {
          const ko = keys.old;
          const kn = keys.new_;
          if (ko.map.length !== 0 && kn.map.length !== 0) {
            rebaseKeyOnto(ko, shownO, dispO);
            rebaseKeyOnto(kn, shownN, dispN);
            const projection = project(shownO.text.bytes(), shownN.text.bytes(), ko, kn, threads)[0];
            const sameKey = isSame(ko.text.bytes(), kn.text.bytes());
            if (!sameKey && isSame(shownO.text.bytes(), shownN.text.bytes())) {
              // The code differs but the re-prints are identical, so only the raw
              // text can show the change.
              change.semantic = Semantic.Text;
              unifiedHunks(old, new_, flags.context, style2, change);
            } else if (!projection.holds(path, shownO.text.bytes(), shownN.text.bytes(), sameKey)) {
              change.origin = [shownO.origin, shownN.origin];
              unifiedHunks(shownO.text.bytes(), shownN.text.bytes(), flags.context, style2, change);
            } else {
              if (projection.ops.all().some(x => x.kind !== Operation.Equal || x.affected)) {
                change.hidden = projection.hidden;
                change.origin = [shownO.origin, shownN.origin];
                renderOps(projection.ops.all(), flags.context, style2, change, [false, false]);
              } else {
                change.semantic = Semantic.FormattingOnly;
                change.formattingOnly = true;
              }
            }
            break done3;
          }
        }
        if (isSame(shownO.text.bytes(), shownN.text.bytes())) {
          change.semantic = Semantic.FormattingOnly;
          change.formattingOnly = true;
        } else {
          change.origin = [shownO.origin, shownN.origin];
          unifiedHunks(shownO.text.bytes(), shownN.text.bytes(), flags.context, style2, change);
        }
      }
    }
  } else if (old !== null && new_ !== null && normOld !== null && normNew !== null && style2.pretty && jsFamily) {
    // Readable code: decide on the aggressive canonical form, show the author's lines.
    if (normOld.map.length !== 0 && normNew.map.length !== 0) {
      const oldV = viewBytes(old, style2);
      const newV = viewBytes(new_, style2);
      const [projection, unfolded]: [Projection, Pinned<Vec<Op>>] = project(
        cowDeref_U8s(oldV),
        cowDeref_U8s(newV),
        normOld,
        normNew,
        threads,
      );
      const shown = projection.ops.all().some(x => x.kind !== Operation.Equal || x.affected);
      if (!projection.holds(path, cowDeref_U8s(oldV), cowDeref_U8s(newV), isSame(normOld.text.bytes(), normNew.text.bytes()))) {
        renderOps(unfolded.all(), flags.context, style2, change, [false, false]);
      } else if (shown) {
        change.semantic = Semantic.Projected;
        change.hidden = projection.hidden;
        renderOps(projection.ops.all(), flags.context, style2, change, [false, false]);
      } else {
        change.semantic = Semantic.FormattingOnly;
        change.formattingOnly = true;
      }
    } else {
      unifiedHunks(old, new_, flags.context, style2, change);
    }
  } else if (old !== null && new_ !== null && normOld !== null && normNew !== null && style2.pretty && reprintEqual) {
    // JSON / CSS: no source map to project through; an identical re-print is formatting.
    change.semantic = Semantic.FormattingOnly;
  } else if (old !== null && new_ !== null && normOld !== null && normNew !== null && style2.pretty) {
    // JSON / CSS with a real change: the canonical prints are what is compared and shown, so a
    // reformat around one edit is one edit.
    change.semantic = Semantic.Reprinted;
    unifiedHunks(normOld.text.bytes(), normNew.text.bytes(), flags.context, style2, change);
  } else if (old === null && new_ !== null) {
    change.added = countLines(new_);
  } else if (old !== null && new_ === null) {
    change.removed = countLines(old);
  } else if (old !== null && new_ !== null) {
    unifiedHunks(old, new_, flags.context, style2, change);
  } else {
    unreachable();
  }
  if (style2.hunks && change.hunks.length === 0 && change.semantic === Semantic.Text && (old === null || new_ === null)) {
    // Whole-file add/remove: render every line as +/- (a minified bundle in its readable re-print).
    let op: Operation;
    let raw: Bytes;
    let norm: Pinned<Normalized> | null;
    if (new_ !== null) {
      op = Operation.Insert;
      raw = new_;
      norm = normNew;
    } else if (new_ === null && old !== null) {
      op = Operation.Delete;
      raw = old;
      norm = normOld;
    } else {
      unreachable();
    }
    let shown: Shown | null;
    if (norm !== null && style2.pretty && norm.wasMinified) {
      const banner = withBanner(raw, norm);
      shown = standsFor(path, norm, banner.text.bytes(), nopts) ? banner : null;
    } else {
      shown = null;
    }
    const body = shown !== null ? shown.text.bytes() : raw;
    if (body.length !== raw.length) {
      change.semantic = Semantic.Normalized;
      const x: [Pinned<Vec<[u32, u32]>>, Pinned<Vec<[u32, u32]>>] | null =
        shown !== null ? [shown.origin.clone(), shown.origin.clone()] : null;
      change.origin = x;
      if (op === Operation.Insert) change.added = countLines(body);
      else change.removed = countLines(body);
    }
    const n = countLines(body);
    const range: [usize, usize, usize, usize] = new_ !== null ? [0, 0, 1, n] : [1, n, 0, 0];
    // An empty file has no lines, and a hunk header without lines corrupts the patch.
    if (n > 0) style2.hunkHeader(change.hunks, range, true);
    const unterminated = !style2.pretty && body.length !== 0 && !endsWithText(body, "\n");
    const iterator: Pinned<Lines> = new Lines(body);
    let count = 0;
    for (let line = iterator.next(); line !== null; line = iterator.next()) {
      const i = count++;
      const x = i + 1;
      const x2 = i + 1;
      const highlight = change.highlight;
      const origin = change.origin;
      const x3: [u32, u32] | null = origin !== null ? (i < origin[0].length ? origin[0].room[i] : [0, 0]) : null;
      style2.line(change.hunks, op, x, x2, line, highlight, null, false, x3);
    }
    if (unterminated) change.hunks.add(NO_NEWLINE_MARKER);
  }
}

function printDiff(left: Pinned<Tree>, right: Pinned<Tree>, flags: DiffFlags, threads: PmDiffCommandThreads): void {
  const style = Style.detect(flags);
  const changes = pinned(new Vec<Pinned<FileChange>>());
  const iterator: Pinned<Keys<Pinned<Buf>, Pinned<Buf>>> = new Keys<Pinned<Buf>, Pinned<Buf>>(left.files.iter());
  const keys: Pinned<Keys<Pinned<Buf>, Pinned<Buf>>> = new Keys<Pinned<Buf>, Pinned<Buf>>(right.files.iter());
  const paths = pinned(new Vec<Bytes>());
  for (;;) {
    const x = iterator.inner.range.from[0];
    const iteratorX = iterator.inner.range.to[0];
    const x2 = iterator.inner.range.from[1];
    const x3 = iterator.inner.range.to[1];
    if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = iterator.inner.range.from;
    iterator.inner.range.from = mapAfter(iterator.inner.range.keys, iterator.inner.range.from);
    const buf: [Pinned<Buf>, Pinned<Buf>] | null = [iterator.inner.range.keys[part].room[at], iterator.inner.range.values[part].room[at]];
    if (buf === null) break;
    const buffer = buf[0];
    paths.push(buffer.bytes());
  }
  for (;;) {
    const x = keys.inner.range.from[0];
    const keysX = keys.inner.range.to[0];
    const x2 = keys.inner.range.from[1];
    const x3 = keys.inner.range.to[1];
    if (!((orderOf(x, keysX) || orderOf(x2, x3)) < 0)) break;
    const [part, at] = keys.inner.range.from;
    keys.inner.range.from = mapAfter(keys.inner.range.keys, keys.inner.range.from);
    const buf: [Pinned<Buf>, Pinned<Buf>] | null = [keys.inner.range.keys[part].room[at], keys.inner.range.values[part].room[at]];
    if (buf === null) break;
    const buffer = buf[0];
    paths.push(buffer.bytes());
  }
  sortPart(paths.room, 0, paths.length, (x, y) => orderOfBytes(x, y));
  paths.dedup((x, y) => isSame(x, y));
  for (const path of paths.all()) {
    const place = placeOf_VecU8U8s(left.files.keys.all(), path);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    const old = result !== null ? left.files.values.room[result[0]].room[result[1]].bytes() : null;
    const placeOf2 = placeOf_VecU8U8s(right.files.keys.all(), path);
    const result2 = placeOf2 instanceof ThrownUsizeAndUsize ? null : placeOf2;
    const new_ = result2 !== null ? right.files.values.room[result2[0]].room[result2[1]].bytes() : null;
    const placeOf3 = placeOf_VecU8U8s(left.modes.keys.all(), path);
    const result3 = placeOf3 instanceof ThrownUsizeAndUsize ? null : placeOf3;
    const oldMode = result3 !== null ? left.modes.values.room[result3[0]].room[result3[1]] : null;
    const placeOf4 = placeOf_VecU8U8s(right.modes.keys.all(), path);
    const result4 = placeOf4 instanceof ThrownUsizeAndUsize ? null : placeOf4;
    const newMode = result4 !== null ? right.modes.values.room[result4[0]].room[result4[1]] : null;
    const modeChange: [u32, u32] | null =
      oldMode !== null && newMode !== null && ((oldMode ^ newMode) & 73) !== 0
        ? [oldMode, newMode]
        : oldMode === null && newMode !== null && old === null && (newMode & 73) !== 0
          ? [0, newMode]
          : null;
    if ((old === null || new_ === null ? old === null && new_ === null : isSame(old, new_)) && modeChange === null) continue;
    const highlight = style.pretty && isJsLike(path);
    const semantic = (old === null || new_ === null ? old === null && new_ === null : isSame(old, new_))
      ? Semantic.ModeOnly
      : Semantic.Text;
    changes.push(
      new FileChange(
        path,
        highlight,
        semantic,
        /* formattingOnly */ false,
        modeChange,
        /* notNormalized */ null,
        /* newImports */ new Vec<Pinned<Buf>>(),
        /* signalDeltas */ new Vec<[string, usize]>(),
        old,
        new_,
        /* added */ 0,
        /* removed */ 0,
        /* binary */ false,
        /* becameBinary */ false,
        /* gainedTerminalEscapes */ false,
        /* gainedBidiControls */ false,
        /* gainedInvisible */ 0,
        /* sourcemap */ false,
        /* hidden */ 0,
        /* origin */ null,
        /* hunks */ new Buf(),
      ),
    );
  }
  threadsPoolFor(threads, changes.all(), flags, style);
  if (threadPoolMaxThreadsForDiff() > 1) {
  }
  // If the OS cannot start the pool's first thread, what is scheduled on the pool never runs.
  const pool = threadPoolHasWorkersForDiff() || null;
  compareAll(changes.all(), flags, style, threads, pool);
  if (flags.json) {
    printJson(left, right, changes.all(), flags);
    return;
  }
  if (style.pretty) {
    printTo(Destination.Stdout, `\n`);
  }
  printHeader(left, right, style);
  if (changes.length === 0) {
    const p = left.files.len;
    printTintedTo(Destination.Stdout, c => `${c.d}No differences (${p} files)${c.r}\n`);
    return;
  }
  if (!style.pretty || flags.nameOnly || flags.stat) {
    printTo(Destination.Stdout, `\n`);
  }
  if (style.pretty && style.hunks) {
    printInColors(changes.all(), style, pool);
    printSummary(left, right, changes.all(), style);
    return;
  }
  const shownPath = style.escape ? defang : defangControls;
  const fileChanges = changes.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const fileChange of fileChanges) {
    const item = cowDeref_U8s(shownPath(fileChange.path)).length;
    if (top === null || orderOf(item, top) >= 0) {
      best = item;
      top = item;
    }
  }
  const pathWidth = Math.min(best ?? 0, 60);
  const fileChanges2 = changes.all();
  let best2: usize | null = null;
  let top2: usize | null = null;
  for (const item of fileChanges2) {
    const item2 = item.added + item.removed;
    if (top2 === null || orderOf(item2, top2) >= 0) {
      best2 = item2;
      top2 = item2;
    }
  }
  const maxDelta = Math.max(best2 ?? 1, 1);
  for (const c of changes.all()) {
    const old = c.old;
    const x = c.new_;
    const status = old === null && x !== null ? "A" : old !== null && x === null ? "D" : "M";
    if (flags.nameOnly) {
      const path = shownPath(c.path);
      print(`${status} ${asUtf8(cowDeref_U8s(path))}\n`);
      continue;
    }
    if (flags.stat) {
      // Bars scale to the biggest change so a 2-line edit next to a 500-line one still shows.
      const width = 40;
      const scale = (n: usize): usize => {
        if (maxDelta <= width) return n;
        return divCeil(n * width, maxDelta);
      };
      const barAdd = "+".repeat(scale(c.added));
      const barDel = "-".repeat(scale(c.removed));
      const how = Formatter.with(134217760, pathWidth, null);
      const padded = how.padded(asUtf8(cowDeref_U8s(shownPath(c.path))));
      const sep = style.pretty ? "\xe2\x94\x82" : "|";
      const invisible = c.invisibleLabel();
      const semantic = c.semantic;
      if (
        semantic === Semantic.FormattingOnly ||
        semantic === Semantic.WhitespaceOnly ||
        semantic === Semantic.LineEndingsOnly ||
        semantic === Semantic.ModeOnly
      ) {
        const semantic2 = c.semantic;
        let what: string;
        switch (semantic2) {
          case Semantic.FormattingOnly:
            what = c.formattingLabel();
            break;
          case Semantic.WhitespaceOnly:
            what = "whitespace only";
            break;
          case Semantic.LineEndingsOnly:
            what = "line endings only";
            break;
          default: {
            const modeChange = c.modeChange;
            what = modeChange !== null ? `mode ${modeChange[0].toString(8)} \xe2\x86\x92 ${modeChange[1].toString(8)}` : "";
          }
        }
        if (enableColorFor(Destination.Stdout)) {
          printTo(Destination.Stdout, ` ${padded} \u001b[2m${sep}\u001b[0m \u001b[2m${what}\u001b[0m\u001b[33m${invisible}\u001b[0m\n`);
        } else {
          printTo(Destination.Stdout, ` ${padded} ${sep} ${what}${invisible}\n`);
        }
        continue;
      }
      if (c.binary || c.sourcemap) {
        const old = c.old;
        const bytes = c.new_;
        const p = c.sourcemap ? "map" : "bin";
        const p2 = old !== null ? old.length : 0;
        const p3 = bytes !== null ? bytes.length : 0;
        printTintedTo(
          Destination.Stdout,
          c => ` ${padded} ${c.d}${sep}${c.r} ${c.yellow}${p}${c.r}   ${p2} \xe2\x86\x92 ${p3} bytes${c.yellow}${invisible}${c.r}\n`,
        );
      } else {
        const p = c.added + c.removed;
        const how = Formatter.with(671088672, 5, null);
        printTintedTo(
          Destination.Stdout,
          c =>
            ` ${padded} ${c.d}${sep}${c.r} ${how.number(String(p))} ${c.green}${barAdd}${c.r}${c.red}${barDel}${c.r}${c.yellow}${invisible}${c.r}\n`,
        );
      }
      continue;
    }
    // A file whose contents the patch omits gets neither a `diff --git` header nor a mode line,
    // because GNU patch would apply the mode line to the previous file.
    const inPatch = !c.binary && !c.sourcemap;
    const header = inPatch ? letters("diff --git ") : letters("diff --bun ");
    const a = pinned(patchName(letters("a/"), c.path));
    const b = pinned(patchName(letters("b/"), c.path));
    let a2 = a;
    let b2 = b;
    if (style.escape) {
      const cow = defang(a2.bytes());
      const buf: Pinned<Buf> = cow.kind === CowKind.Borrowed ? Buf.of(cow.value) : cow.value;
      const defang2 = defang(b2.bytes());
      const buf2: Pinned<Buf> = defang2.kind === CowKind.Borrowed ? Buf.of(defang2.value) : defang2.value;
      a2 = buf;
      b2 = buf2;
    }
    // Output that goes to a file is written as raw bytes, not through `Display`. A Latin-1
    // context line has to come out unchanged for the patch to apply.
    const put = (part: Bytes): void => {
      if (style.escape) {
        printLossy(part);
        return;
      }
      printBytes(part);
    };
    const bytess: Lasting<Bytes[]> = [header, a2.bytes(), letters(" "), b2.bytes(), letters("\n")];
    for (const part of bytess) put(part);
    const old2 = c.old;
    const x2 = c.new_;
    const mode = c.modeChange;
    if (old2 === null && x2 !== null && !inPatch) {
      print("new file\n");
    } else if (old2 !== null && x2 === null && !inPatch) {
      print("deleted file\n");
    } else if (old2 === null && x2 !== null) {
      print(`new file mode 100${(mode !== null ? mode[1] : 420).toString(8)}\n`);
    } else if (old2 !== null && x2 === null) {
      const result2 = placeOf_VecU8U8s(left.modes.keys.all(), c.path);
      const result = result2 instanceof ThrownUsizeAndUsize ? null : result2;
      const mode = result !== null ? left.modes.values.room[result[0]].room[result[1]] : 0;
      print(`deleted file mode 100${(mode & 73) !== 0 ? 755 : 644}\n`);
    } else if (mode !== null) {
      const [o, n] = mode;
      if (inPatch) {
        print(`old mode 100${o.toString(8)}\nnew mode 100${n.toString(8)}\n`);
      }
    }
    if (c.semantic === Semantic.ModeOnly) continue;
    if (c.sourcemap) {
      const old = c.old;
      const bytes = c.new_;
      print(`Source map files differ (${old !== null ? old.length : 0} \xe2\x86\x92 ${bytes !== null ? bytes.length : 0} bytes)\n`);
      continue;
    }
    if (c.binary) {
      print(`Binary files differ (${binarySummary(c)})\n`);
      continue;
    }
    // An added or removed empty file is written the way git writes it: an `index` line with the
    // null object ID and the empty blob's ID, and no hunk.
    if (c.hunks.length === 0) {
      print(`index ${c.new_ !== null ? "0000000..e69de29" : "e69de29..0000000"}\n`);
      continue;
    }
    const oldName = c.old !== null ? a2.bytes() : letters("/dev/null");
    const newName = c.new_ !== null ? b2.bytes() : letters("/dev/null");
    const bytess2: Lasting<Bytes[]> = [letters("--- "), oldName, letters("\n+++ "), newName, letters("\n"), c.hunks.bytes()];
    for (const part of bytess2) put(part);
  }
  printSummary(left, right, changes.all(), style);
}

/** Prints the terminal view. Syntax colours make it much longer, so only what is about to be printed has them. */
function printInColors(changes: Lasting<Pinned<FileChange>[]>, style: Pinned<Style>, pool: true | null): void {
  // The first piece of a file has its header.
  const all = pinned(new Vec<[Pinned<FileChange> | null, Bytes]>());
  for (const part of changes) {
    let header: Pinned<FileChange> | null = part;
    let rest = part.hunks.bytes();
    const next = (): [Pinned<FileChange> | null, Bytes] | null => {
      if (header === null && rest.length === 0) return null;
      const [lhs, partsLhs] = splitMarked(rest, BYTES_PER_PART);
      rest = partsLhs;
      const old = header;
      header = null;
      return [old, lhs];
    };
    for (let item = next(); item !== null; item = next()) all.push(item);
  }
  let pieces = all.all();
  // The header of a binary file has the hashes of its sides.
  const headerWork = (it: Pinned<FileChange>): usize => it.path.length + style.width * "\xe2\x94\x80".length + (it.binary ? it.bytes() : 0);
  // A part has pieces of several files, so that small files do not take a turn each.
  const next = (): Pinned<Vec<[Pinned<FileChange> | null, Bytes]>> | null => {
    const part = pinned(new Vec<[Pinned<FileChange> | null, Bytes]>());
    let len: usize = 0;
    while (len < BYTES_PER_PART) {
      const left = pieces;
      if (left.length > 0) pieces = subarray(left, 1);
      if (left.length === 0) break;
      const header = left[0][0];
      const piece = left[0][1];
      const more = piece.length + (header !== null ? headerWork(header) : 0);
      len += more;
      part.push([header, piece]);
    }
    return part.length !== 0 ? part : null;
  };
  const color = (part: Pinned<Vec<[Pinned<FileChange> | null, Bytes]>>): Pinned<Buf> => {
    const out = pinned(new Buf(2 * BYTES_PER_PART));
    const fileChanges = part.all();
    for (const [header, piece] of fileChanges) {
      if (header !== null) style.fileHeader(out, header);
      style.highlight(out, piece);
    }
    if (isValidUtf8(out.bytes())) return out;
    return Buf.ofText(asUtf8(out.bytes()));
  };
  if (pool === null) {
    for (let item = next(); item !== null; item = next()) printBytes(color(item).bytes());
    return;
  }
  const threads = threadPoolMaxThreadsForDiff();
  const vec = pinned(new Vec<Pinned<Vec<[Pinned<FileChange> | null, Bytes]>>>());
  for (let item = next(); item !== null; item = next()) vec.push(item);
  const shared = GuardedBy.new<Pinned<Ahead>, never>(new Ahead(vec.all(), 0, VecDeque.default()));
  const hasRoom = Condition.new();
  const hasNext = Condition.new();
  const work = (): void => {
    let ahead = shared.lock();
    let aheadLives = true;
    try {
      for (;;) {
        if (ahead.unsynchronizedValue.colored.all.length - ahead.unsynchronizedValue.colored.head === PARTS_PER_THREAD * threads) {
          hasRoom.waitGuarded(ahead);
          continue;
        }
        const left = ahead.unsynchronizedValue.parts;
        if (left.length > 0) ahead.unsynchronizedValue.parts = subarray(left, 1);
        if (left.length === 0) {
          // Each thread that ends wakes the next.
          hasRoom.notifyOne();
          return;
        }
        const part = left[0];
        const at =
          ahead.unsynchronizedValue.printed + (ahead.unsynchronizedValue.colored.all.length - ahead.unsynchronizedValue.colored.head);
        ahead.unsynchronizedValue.colored.all.push(null);
        aheadLives = false;
        ahead.drop();
        const colored = color(part);
        const next = shared.lock();
        if (aheadLives) ahead.drop();
        ahead = next;
        aheadLives = true;
        const at2 = at - ahead.unsynchronizedValue.printed;
        const aheadAt = ahead.unsynchronizedValue.colored.head + at2;
        ahead.unsynchronizedValue.colored.all.room[aheadAt] = colored;
        if (at2 === 0) hasNext.notifyOne();
      }
    } finally {
      if (aheadLives) ahead.drop();
    }
  };
  const print = (): void => {
    let ahead = shared.lock();
    let aheadLives = true;
    try {
      while (
        ahead.unsynchronizedValue.colored.all.length !== ahead.unsynchronizedValue.colored.head ||
        ahead.unsynchronizedValue.parts.length > 0
      ) {
        const next = ahead.unsynchronizedValue.colored.popFrontIfMaybeBuf(next => next.value !== null);
        if (!(next !== undefined && next !== null)) {
          hasNext.waitGuarded(ahead);
          continue;
        }
        ahead.unsynchronizedValue.printed++;
        hasRoom.notifyOne();
        aheadLives = false;
        ahead.drop();
        printBytes(next.bytes());
        const sharedNext = shared.lock();
        if (aheadLives) ahead.drop();
        ahead = sharedNext;
        aheadLives = true;
      }
      return;
    } finally {
      if (aheadLives) ahead.drop();
    }
  };
  threadPoolEachWhile(
    true,
    (given, given2, given3) => {
      work();
    },
    vecOf(filled<true>(threads, true)).all(),
    print,
  );
}

const BYTES_PER_PART: usize = 64 << 10;

const PARTS_PER_THREAD: usize = 4;

class Ahead implements Value {
  constructor(
    public parts: Lasting<Pinned<Vec<[Pinned<FileChange> | null, Bytes]>>[]>,
    public printed: usize,
    /** The parts after the printed ones, each `null` until a thread is done with it. */
    readonly colored: Inline<Pinned<VecDeque<Pinned<Buf> | null>>>,
  ) {}

  moved(): Ahead {
    return new Ahead(this.parts, this.printed, this.colored.moved());
  }
}

/** Prints U+FFFD in place of what is not UTF-8. */
function printLossy(bytes: Bytes): void {
  "use inline";
  if (isValidUtf8(bytes)) {
    printBytes(bytes);
    return;
  }
  print(asUtf8(bytes));
}

/**
 * The header everyone reads first: which versions, how much changed, and the changes worth a second look
 * (install scripts, binaries, dependency and entry-point changes in package.json).
 */
function printHeader(left: Pinned<Tree>, right: Pinned<Tree>, style: Pinned<Style>): void {
  // `react 18.2.0 → 19.0.0` when both sides are the same package, the two labels otherwise.
  const parts = splitLabel(left.label.bytes());
  const label = splitLabel(right.label.bytes());
  if (parts !== null && label !== null) {
    const [ln, lv] = parts;
    const [rn, rv] = label;
    if (style.pretty && isSame(ln, rn)) {
      const p = cowDeref_U8s(defang(ln));
      const p2 = cowDeref_U8s(defang(lv));
      const p3 = cowDeref_U8s(defang(rv));
      if (enableColorFor(Destination.Stdout)) {
        printTo(
          Destination.Stdout,
          `\u001b[1m${asUtf8(p)}\u001b[0m \u001b[31m${asUtf8(p2)}\u001b[0m \u001b[2m\xe2\x86\x92\u001b[0m \u001b[32m${asUtf8(p3)}\u001b[0m\n`,
        );
        return;
      }
      printTo(Destination.Stdout, `${asUtf8(p)} ${asUtf8(p2)} \xe2\x86\x92 ${asUtf8(p3)}\n`);
      return;
    }
  }
  const p = cowDeref_U8s(defang(left.label.bytes()));
  const p2 = cowDeref_U8s(defang(right.label.bytes()));
  if (enableColorFor(Destination.Stdout)) {
    printTo(Destination.Stdout, `\u001b[1m${asUtf8(p)}\u001b[0m \u001b[2m\xe2\x86\x92\u001b[0m \u001b[1m${asUtf8(p2)}\u001b[0m\n`);
    return;
  }
  printTo(Destination.Stdout, `${asUtf8(p)} \xe2\x86\x92 ${asUtf8(p2)}\n`);
}

/**
 * Printed after the hunks: the end of the output is what is left on screen, so the totals and the changes worth
 * a second look (install scripts, new imports of consequential builtins, binaries, …) go there.
 */
function printSummary(left: Pinned<Tree>, right: Pinned<Tree>, changes: Lasting<Pinned<FileChange>[]>, style: Pinned<Style>): void {
  let filesAdded: usize = 0;
  let filesRemoved: usize = 0;
  let filesChanged: usize = 0;
  let linesAdded: usize = 0;
  let linesRemoved: usize = 0;
  for (const c of changes) {
    const { old: x, new_: x2 } = c;
    if (x === null && x2 !== null) filesAdded++;
    else if (x !== null && x2 === null) filesRemoved++;
    else filesChanged++;
    linesAdded += c.added;
    linesRemoved += c.removed;
  }
  printTo(Destination.Stdout, `\n`);
  printHeader(left, right, style);
  if (style.pretty) {
    let line: string = `<d>${changes.length} file${changes.length === 1 ? "" : "s"}<r>  <green>+${linesAdded}<r> <red>-${linesRemoved}<r>`;
    if (filesAdded > 0) {
      line += `  <d>\xc2\xb7<r>  <green>${filesAdded} new<r>`;
    }
    if (filesRemoved > 0) {
      line += `  <d>\xc2\xb7<r>  <red>${filesRemoved} deleted<r>`;
    }
    let count = 0;
    for (const change of changes) {
      if (!(change.semantic === Semantic.FormattingOnly && change.gainedInvisible === 0)) continue;
      count++;
    }
    if (count > 0) {
      line += `  <d>\xc2\xb7  ${count} formatting only<r>`;
    }
    let count2 = 0;
    for (const change of changes) {
      if (change.semantic !== Semantic.WhitespaceOnly) continue;
      count2++;
    }
    if (count2 > 0) {
      line += `  <d>\xc2\xb7  ${count2} whitespace only<r>`;
    }
    let count3 = 0;
    for (const change of changes) {
      if (change.semantic !== Semantic.LineEndingsOnly) continue;
      count3++;
    }
    if (count3 > 0) {
      line += `  <d>\xc2\xb7  ${count3} line endings only<r>`;
    }
    pretty(`${line}\n`, argumentsIntoPrettyBufPrettyFmtInput);
  } else {
    const p = filesChanged === 1 ? "" : "s";
    printTo(
      Destination.Stdout,
      `${filesChanged} file${p} changed, ${filesAdded} added, ${filesRemoved} removed  (+${linesAdded} -${linesRemoved} lines)\n`,
    );
  }
  const notes = pinned(collectNotes(left, right, changes, style.pretty));
  const mark = style.pretty ? "  \u001b[33m\xe2\x96\xb2\u001b[0m " : "  ! ";
  for (const n of notes.all()) {
    print(`${mark}${n}\n`);
  }
}

/** The changes worth a second look, as colour-tagged strings (user text already escaped). */
function collectNotes(left: Pinned<Tree>, right: Pinned<Tree>, changes: Lasting<Pinned<FileChange>[]>, colors: boolean): Vec<string> {
  const notes = pinned(new Vec<string>());
  packageJsonNotes(left, right, notes, colors);
  astNotes(changes, notes, colors);
  for (const c of changes) {
    const modeChange = c.modeChange;
    if (modeChange !== null && modeChange[0] === 0) {
      const n = modeChange[1];
      notes.push(
        fillNote(colors ? "new executable file \u001b[1m{}\u001b[0m \u001b[2m({})\u001b[0m" : "new executable file {} ({})", [
          asUtf8(c.path),
          n.toString(8),
        ]),
      );
    } else if (modeChange !== null) {
      const [o, n] = modeChange;
      if ((n & 73) !== 0) {
        notes.push(
          fillNote(
            colors
              ? "now executable: \u001b[1m{}\u001b[0m \u001b[2m({} \xe2\x86\x92 {})\u001b[0m"
              : "now executable: {} ({} \xe2\x86\x92 {})",
            [asUtf8(c.path), o.toString(8), n.toString(8)],
          ),
        );
      }
    }
    if (c.gainedTerminalEscapes) {
      notes.push(
        fillNote(
          colors
            ? "terminal escape sequences in \u001b[1m{}\u001b[0m \u001b[2m(shown as \xe2\x90\x9b)\u001b[0m"
            : "terminal escape sequences in {} (shown as \xe2\x90\x9b)",
          [asUtf8(c.path)],
        ),
      );
    }
    if (c.gainedBidiControls) {
      notes.push(
        fillNote(
          colors
            ? "bidirectional text controls in \u001b[1m{}\u001b[0m \u001b[2m(Trojan Source; shown as \xe2\x80\xb9U+202E\xe2\x80\xba)\u001b[0m"
            : "bidirectional text controls in {} (Trojan Source; shown as \xe2\x80\xb9U+202E\xe2\x80\xba)",
          [asUtf8(c.path)],
        ),
      );
    }
    if (c.binary && c.old === null) {
      const bytes = c.new_;
      notes.push(
        fillNote(colors ? "new binary file \u001b[1m{}\u001b[0m ({} bytes)" : "new binary file {} ({} bytes)", [
          asUtf8(c.path),
          String(bytes !== null ? bytes.length : 0),
        ]),
      );
    }
    if (c.becameBinary) {
      notes.push(fillNote(colors ? "\u001b[1m{}\u001b[0m was text and is now binary" : "{} was text and is now binary", [asUtf8(c.path)]));
    }
    if (
      c.old === null &&
      (immutableEndsWith(c.path, letters(".node")) ||
        immutableEndsWith(c.path, letters(".sh")) ||
        immutableEndsWith(c.path, letters(".exe"))) &&
      !c.binary
    ) {
      notes.push(
        fillNote(colors ? "new executable-looking file \u001b[1m{}\u001b[0m" : "new executable-looking file {}", [asUtf8(c.path)]),
      );
    }
  }
  const invisible = pinned(new Vec<Pinned<FileChange>>());
  for (const change of changes) {
    if (change.gainedInvisible <= 0) continue;
    invisible.push(change);
  }
  if (invisible.length !== 0) {
    sortPart(invisible.room, 0, invisible.length, (x, y) => orderOf(y.gainedInvisible, x.gainedInvisible));
    const at = colors ? Math.min(invisible.length, 6) : invisible.length;
    const shown = subarray(invisible.room, 0, at);
    const more = subarray(invisible.room, at, invisible.length);
    const shown2 = pinned(new Vec<string>());
    shown2.reserve(shown.length);
    for (const item of shown) {
      shown2.push(`${asUtf8(item.path)} (+${item.gainedInvisible})`);
    }
    let note = fillNote(colors ? "invisible characters in \u001b[1m{}\u001b[0m" : "invisible characters in {}", [shown2.all().join(", ")]);
    if (more.length !== 0) {
      const more2 = fillNote(colors ? " \u001b[2m\xe2\x80\xa6 and {} more\u001b[0m" : " \xe2\x80\xa6 and {} more", [String(more.length)]);
      note += more2;
    }
    notes.push(note);
  }
  return notes.moved();
}

/** `--json`: one document with both labels, per-file status/counts/patch text, the notes as plain strings, and totals. */
function printJson(left: Pinned<Tree>, right: Pinned<Tree>, changes: Lasting<Pinned<FileChange>[]>, flags: DiffFlags): void {
  const out = pinned(new Buf(0x1000));
  const formatter = new Formatter();
  js(left.label.bytes()).fmt(formatter);
  const formatter2 = new Formatter();
  js(right.label.bytes()).fmt(formatter2);
  out.addText('{\n  "from": ');
  out.addText(formatter.text);
  out.addText(',\n  "to": ');
  out.addText(formatter2.text);
  out.addText(',\n  "files": [');
  let linesAdded: usize = 0;
  let linesRemoved: usize = 0;
  let added: usize = 0;
  let deleted: usize = 0;
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const { old: x, new_: x2 } = c;
    let status: string;
    if (x === null && x2 !== null) {
      added++;
      status = "added";
    } else if (x !== null && x2 === null) {
      deleted++;
      status = "deleted";
    } else {
      status = "modified";
    }
    linesAdded += c.added;
    linesRemoved += c.removed;
    const old = c.old;
    const bytes = c.new_;
    const modeChange = c.modeChange;
    const formatter = new Formatter();
    js(c.path).fmt(formatter);
    out.addText(i === 0 ? "" : ",");
    out.addText('\n    { "path": ');
    out.addText(formatter.text);
    out.addText(', "status": "');
    out.addText(status);
    out.addText('", "binary": ');
    out.addText(String(c.binary));
    out.addText(', "sourceMap": ');
    out.addText(String(c.sourcemap));
    out.addText(', "formattingOnly": ');
    out.addText(String(c.isFormattingOnly()));
    out.addText(', "linesAdded": ');
    out.addDigits(c.added);
    out.addText(', "linesRemoved": ');
    out.addDigits(c.removed);
    out.addText(', "bytesBefore": ');
    out.addDigits(old !== null ? old.length : 0);
    out.addText(', "bytesAfter": ');
    out.addDigits(bytes !== null ? bytes.length : 0);
    out.addText(modeChange !== null ? `, "modeBefore": "${modeChange[0].toString(8)}", "modeAfter": "${modeChange[1].toString(8)}"` : "");
    if (c.gainedInvisible > 0) {
      out.addText(', "invisibleAdded": ');
      out.addDigits(c.gainedInvisible);
    }
    if (!flags.nameOnly && !flags.stat && !c.binary && !c.sourcemap) {
      const formatter = new Formatter();
      js(c.hunks.bytes()).fmt(formatter);
      out.addText(', "patch": ');
      out.addText(formatter.text);
    }
    if (c.binary) {
      const all: Lasting<[string, Bytes | null][]> = [
        ["sha256Before", c.old],
        ["sha256After", c.new_],
      ];
      for (const [key, side] of all) {
        if (side !== null) {
          out.addShort(0x22202cn, 3);
          out.addText(key);
          out.addShort(0x22203a22n, 4);
          out.addText(sha256Hex(side));
          out.push(34);
        }
      }
    }
    out.addShort(0x7d20n, 2);
  }
  out.addText(changes.length === 0 ? "" : "\n  ");
  out.addText('],\n  "notes": [');
  const all = collectNotes(left, right, changes, false).all();
  for (let i = 0; i < all.length; i++) {
    const n = all[i];
    const formatter = new Formatter();
    js(bytesNear(n)).fmt(formatter);
    out.addText(i === 0 ? "" : ", ");
    out.addText(formatter.text);
  }
  let count = 0;
  for (const change of changes) {
    if (!change.isFormattingOnly()) continue;
    count++;
  }
  out.addText('],\n  "totals": { "files": ');
  out.addDigits(changes.length);
  out.addText(', "added": ');
  out.addDigits(added);
  out.addText(', "deleted": ');
  out.addDigits(deleted);
  out.addText(', "linesAdded": ');
  out.addDigits(linesAdded);
  out.addText(', "linesRemoved": ');
  out.addDigits(linesRemoved);
  out.addText(', "formattingOnly": ');
  out.addDigits(count);
  out.addShort(0xa7d0a7d20n, 5);
  printLossy(out.bytes());
}

function js(s: Bytes): JSONFormatterUTF8 {
  return formatJsonStringUtf8(s, jsonFormatterUTF8OptionsDefault());
}

/**
 * What the parser saw that a reviewer would want to know: new imports of consequential builtins, other new
 * module specifiers, and growth in risky API use — aggregated across files so a 40-file package stays readable.
 */
function astNotes(changes: Lasting<Pinned<FileChange>[]>, notes: Pinned<Vec<string>>, colors: boolean): void {
  const builtins = pinned(new Vec<[Pinned<Buf>, Bytes]>());
  const packages = pinned(new Vec<Pinned<Buf>>());
  const seen = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0));
  for (const c of changes) {
    for (const imp of c.newImports.all()) {
      if (!seen.insert(imp, vecU8CmpOrd)) continue;
      if (notableBuiltin(imp.bytes())) builtins.push([imp.clone(), c.path]);
      else if (!startsWithText(imp.bytes(), ".") && !startsWithText(imp.bytes(), "/")) packages.push(imp.clone());
    }
  }
  const all = builtins.all();
  for (const [b, path] of all) {
    notes.push(
      fillNote(colors ? "now imports \u001b[1m\u001b[35m{}\u001b[0m \u001b[2m({})\u001b[0m" : "now imports {} ({})", [
        asUtf8(b.bytes()),
        asUtf8(path),
      ]),
    );
  }
  if (packages.length !== 0) {
    const bufs = packages.all();
    const count = Math.min(bufs.length, 6);
    const shown = pinned(new Vec<string>());
    shown.reserve(count);
    for (let i = 0; i < count; i++) shown.push(fillNote(colors ? "\u001b[1m{}\u001b[0m" : "{}", [asUtf8(bufs[i].bytes())]));
    const more =
      packages.length > 6
        ? fillNote(colors ? " \u001b[2m\xe2\x80\xa6 and {} more\u001b[0m" : " \xe2\x80\xa6 and {} more", [String(packages.length - 6)])
        : "";
    notes.push(["new module imports: ", shown.all().join(", "), more].join(""));
  }
  const totals = pinned(new Vec<[string, usize, Bytes]>());
  for (const c of changes) {
    const all = c.signalDeltas.all();
    for (const [label, n] of all) {
      const bytess = totals.all();
      let t: One<[string, usize, Bytes]> | null = null;
      for (let i = 0; i < bytess.length; i++) {
        const l = bytess[i][0];
        if (l === label) {
          t = oneOf(bytess, i);
          break;
        }
      }
      if (t !== null) t[0] = [t[0][0], t[0][1] + n, t[0][2]];
      else totals.push([label, n, c.path]);
    }
  }
  const bytess = totals.all();
  for (const [label, n, firstPath] of bytess) {
    // URLs churn in license headers and doc strings; only call out the sharper tools.
    if (label.endsWith("URL") && n < 3) continue;
    notes.push(
      fillNote(colors ? "\u001b[1m+{}\u001b[0m {} \u001b[2m({}{})\u001b[0m" : "+{} {} ({}{})", [
        String(n),
        label,
        asUtf8(firstPath),
        n > 1 ? ", \xe2\x80\xa6" : "",
      ]),
    );
  }
}

function fillNote(rendered: string, args: Lasting<string[]>): string {
  let out: string = "";
  let args2 = args;
  let rest = rendered;
  for (;;) {
    const at = indexOf(bytesNear(rest), letters("{}"));
    if (at === null) break;
    out += rest.slice(0, at);
    const left = args2;
    if (left.length > 0) args2 = subarray(left, 1);
    if (left.length > 0) {
      const a = left[0];
      const all = cowDeref_U8s(defang(bytesNear(a)));
      out = out + `${asUtf8(all)}`;
    }
    rest = rest.slice(at + 2);
  }
  out += rest;
  return out;
}

/** `name@version` → (name, version), minding a leading scope `@`. */
function splitLabel(label: Bytes): [Bytes, Bytes] | null {
  "use inline";
  const at = immutableLastIndexOfChar(label, ch("@"));
  if (at === null) return null;
  return at > 0 ? [label.subarray(0, at), label.subarray(at + 1)] : null;
}

/**
 * The fields that `bun install` reads from the registry manifest's entry for a version, not from
 * the package.json inside the tarball.
 */
const INSTALL_FIELDS: Lasting<Bytes[]> = [
  letters("dependencies"),
  letters("optionalDependencies"),
  letters("peerDependencies"),
  letters("bin"),
  letters("directories"),
  letters("os"),
  letters("cpu"),
  letters("libc"),
];

/** One side's package.json, with each field read from wherever `bun install` would read it. */
class Manifest implements Value {
  constructor(
    readonly file: Expr,
    /** The registry manifest's entry for this version. */
    readonly entry: Expr | null,
    /** The fields of `entry` whose values differ from those in `file`. */
    readonly overridden: Inline<Pinned<Vec<Bytes>>>,
  ) {}

  get(this: Pinned<Manifest>, field: Bytes): Expr | null {
    const entry = this.entry;
    if (entry !== null && this.overridden.all().some(other => isSame(other, field))) return entry.get(field);
    return this.file.get(field);
  }
}

/** Returns the properties of the object `e` whose values are strings. */
function stringPairs(e: Expr | null): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const obj = e !== null ? dataEObject(e.data) : null;
  if (obj === null) return new Vec<[Pinned<Buf>, Pinned<Buf>]>();
  const all = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(obj)!.properties);
  const vec = pinned(new Vec<[Pinned<Buf>, Pinned<Buf>]>());
  for (const item of all) {
    const f = (p: Pinned<Property>): [Pinned<Buf>, Pinned<Buf>] | null => {
      const key = p.key;
      if (key === null) return null;
      const keyString = key.asString();
      if (keyString === null) return null;
      const x = pinned(Buf.of(keyString));
      const expr = p.value;
      if (expr === null) return null;
      const exprString = expr.asString();
      if (exprString === null) return null;
      return [x, Buf.of(exprString)];
    };
    const buf = f(item);
    if (buf === null) continue;
    vec.push(buf);
  }
  return vec.moved();
}

/**
 * Returns one of `INSTALL_FIELDS` as sorted pairs, normalized so that two spellings that install
 * the same thing compare equal. A registry rewrites some fields when a package is published.
 */
function installView(json: Expr, field: Bytes): Vec<[Pinned<Buf>, Pinned<Buf>]> {
  const value = json.get(field);
  if (value === null) return new Vec<[Pinned<Buf>, Pinned<Buf>]>();
  const pairs = pinned(stringPairs(value));
  if (isText(field, "bin")) {
    // `"bin": "./cli.js"` is short for `{ "<package name without its scope>": "cli.js" }`.
    const path = value.asString();
    const jsonLetters = json.get(letters("name"));
    const name = jsonLetters !== null ? jsonLetters.asString() : null;
    if (path !== null && name !== null) pairs.push([Buf.of(name), Buf.of(path)]);
    const all = pairs.all();
    for (let i = 0; i < all.length; i++) {
      const [name, path] = all[i];
      name.become(Buf.of(basename(name.bytes())));
      const normal = pinned(GenericPath.fromU8(letters("/")));
      normal.pushInside(cowDeref_U8s(replaceChar(path.bytes(), ch("\\"), ch("/"))));
      if (endsWithText(path.bytes(), "/")) normal.pushTrailingSepHeapBackend();
      path.become(Buf.of(normal.asSlice()));
    }
  } else if (isText(field, "directories")) {
    pairs.retain(([name]) => {
      return isText(name.bytes(), "bin");
    });
  } else if (isText(field, "os") || isText(field, "cpu") || isText(field, "libc")) {
    const only = value.asString();
    if (only !== null) pairs.push([Buf.of(only), new Buf()]);
    let list = value.asArray();
    while (list !== null) {
      const ref = new Ref<ArrayIterator>(list);
      const result = arrayIteratorNext(ref);
      list = ref.value;
      if (result === null) break;
      const item = result.asString();
      if (item !== null) pairs.push([Buf.of(item), new Buf()]);
    }
  } else if (isText(field, "dependencies")) {
    // A package listed in both fields is optional, and some registry entries repeat the
    // optional dependencies under `dependencies`.
    const optional = pinned(installView(json, letters("optionalDependencies")));
    pairs.retain(given => {
      const name = given[0];
      return (
        searchBy(optional.all(), given => {
          return orderOfBytes(given[0].bytes(), name.bytes());
        }) instanceof ThrownUsize
      );
    });
  }
  sortPart(pairs.room, 0, pairs.length, (x, y) => {
    const buffer = x[0];
    const buffer2 = y[0];
    const buffer3 = x[1];
    const buffer4 = y[1];
    return orderOfBytes(buffer.bytes(), buffer2.bytes()) || orderOfBytes(buffer3.bytes(), buffer4.bytes());
  });
  return pairs.moved();
}

function packageJsonNotes(left: Pinned<Tree>, right: Pinned<Tree>, notes: Pinned<Vec<string>>, colors: boolean): void {
  if (
    !!(placeOf_VecU8U8s(left.files.keys.all(), NAME) instanceof ThrownUsizeAndUsize) &&
    !!(placeOf_VecU8U8s(right.files.keys.all(), NAME) instanceof ThrownUsizeAndUsize)
  )
    return;
  const parse = (bytes: Bytes): Expr | ThrownParsersErrorError => {
    const src = allocSliceCopy2(bytes);
    const room = Log.init();
    const packageJsonUtf8 = parsePackageJsonUtf8(Source.initPathString(letters("package.json"), src), room);
    if (packageJsonUtf8 instanceof ThrownParsersErrorError) return packageJsonUtf8;
    return packageJsonUtf8;
  };
  const side = (tree: Pinned<Tree>): Pinned<Manifest> | null => {
    const place = placeOf_VecU8U8s(tree.files.keys.all(), NAME);
    const result = place instanceof ThrownUsizeAndUsize ? null : place;
    const expr = result !== null ? parse(tree.files.values.room[result[0]].room[result[1]].bytes()) : null;
    if (!(expr !== null && !(expr instanceof ThrownParsersErrorError))) {
      const why =
        expr === null
          ? "is missing"
          : expr !== null && expr instanceof ThrownParsersErrorError && expr.error.kind === ParsersErrorErrorKind.StackOverflow
            ? "nests too deep to be read"
            : "could not be parsed";
      notes.push(
        fillNote(
          colors
            ? "\u001b[1mpackage.json\u001b[0m of {} {}, so scripts, dependencies and its other fields are not compared"
            : "package.json of {} {}, so scripts, dependencies and its other fields are not compared",
          [asUtf8(tree.label.bytes()), why],
        ),
      );
      return null;
    }
    const registryEntry = tree.registryEntry;
    let expr2: Expr | null;
    if (registryEntry !== null) {
      const entry = registryEntry.bytes();
      const entryParse = parse(entry);
      if (entryParse instanceof ThrownParsersErrorError) expr2 = null;
      else expr2 = entryParse;
    } else {
      expr2 = null;
    }
    const overridden = pinned(new Vec<Bytes>());
    for (const field of INSTALL_FIELDS) {
      if (expr2 === null) break;
      // This command requests the abbreviated registry manifest, which omits `libc`.
      let holds: boolean = isText(field, "libc") && expr2.get(field) === null;
      if (!holds) {
        const list = pinned(installView(expr2, field));
        const list2 = pinned(installView(expr, field));
        holds = isSameList(list.all(), list2.all(), (x, y) => {
          const buffer = x[0];
          const buffer2 = y[0];
          const buffer3 = x[1];
          const buffer4 = y[1];
          return isSame(buffer.bytes(), buffer2.bytes()) && isSame(buffer3.bytes(), buffer4.bytes());
        });
      }
      if (holds) continue;
      overridden.push(field);
      const text = (json: Expr): Pinned<Buf> => {
        const value = json.get(field);
        if (value !== null) return exprText(value);
        return Buf.ofText("nothing");
      };
      const theirs = text(expr2);
      const ours = text(expr);
      const at = firstDifference(theirs.bytes(), ours.bytes());
      notes.push(
        fillNote(
          colors
            ? "registry and package.json of {} disagree on \u001b[1m{}\u001b[0m: {} \u001b[2mvs\u001b[0m {} \u001b[2m(bun install uses the registry's)\u001b[0m"
            : "registry and package.json of {} disagree on {}: {} vs {} (bun install uses the registry's)",
          [asUtf8(tree.label.bytes()), asUtf8(field), asUtf8(clip(theirs.bytes(), at).bytes()), asUtf8(clip(ours.bytes(), at).bytes())],
        ),
      );
    }
    return new Manifest(expr, expr2, overridden.moved());
  };
  const old = side(left);
  const new_ = side(right);
  if (!(old !== null && new_ !== null)) return;
  // When a key appears twice, which value wins depends on the tool that reads the file.
  const object = dataEObject(new_.file.data);
  if (object !== null) {
    const all = vecSlice<Vec<Pinned<Property>>, Pinned<Property>>(storeRefAsPtr<EObject>(object)!.properties);
    const seen = pinned(new BTreeSet<Bytes>(new Vec<Pinned<Vec<Bytes>>>(), 0));
    for (const key of all) {
      const f = (p: Pinned<Property>): Bytes | null => {
        const key = p.key;
        if (key === null) return null;
        return key.asString();
      };
      const key2 = f(key);
      if (key2 === null) continue;
      if (!seen.insert(key2, boxU8sCmp)) {
        notes.push(
          fillNote(colors ? "\u001b[1m{}\u001b[0m listed more than once in package.json" : "{} listed more than once in package.json", [
            asUtf8(key2),
          ]),
        );
      }
    }
  }
  const oldScripts = old.file.getObject(letters("scripts"));
  const newScripts = new_.file.getObject(letters("scripts"));
  for (const key of SCRIPT_KEYS) {
    const o = oldScripts !== null ? oldScripts.getStringCloned(key) : null;
    const n = newScripts !== null ? newScripts.getStringCloned(key) : null;
    if (o === null && n !== null) {
      notes.push(
        fillNote(colors ? "\u001b[1m{}\u001b[0m script added: \u001b[36m{}\u001b[0m" : "{} script added: {}", [asUtf8(key), asUtf8(n)]),
      );
    } else if (o !== null && n !== null && !isSame(o, n)) {
      notes.push(
        fillNote(colors ? "\u001b[1m{}\u001b[0m script changed: \u001b[36m{}\u001b[0m" : "{} script changed: {}", [asUtf8(key), asUtf8(n)]),
      );
    }
  }
  const all: Lasting<Bytes[]> = [letters("dependencies"), letters("optionalDependencies"), letters("peerDependencies")];
  for (const field of all) {
    const o = pinned(stringPairs(old.get(field)));
    const n = pinned(stringPairs(new_.get(field)));
    // A version bump goes from one range to another, like `^1.0.0` → `^1.0.1`. A range that
    // becomes a URL, a repository or an alias of another package is not a bump.
    const isRange = (version: Bytes): boolean =>
      dependencyVersionTagInfer(version) === DependencyVersionTag.Npm && !startsWithText(version, "npm:");
    // Of several entries with one name the first counts, so it is inserted last.
    const oldVersions = pinned(
      new BTreeMap<Pinned<Buf>, Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), new Vec<Pinned<Vec<Pinned<Buf>>>>(), 0),
    );
    const bufs = o.all();
    for (let i = bufs.length - 1; i >= 0; i--) {
      const [name, ver] = bufs[i];
      oldVersions.insert(name, ver, vecU8CmpOrd);
    }
    const bufs2 = n.all();
    const vec = pinned(new Vec<Pinned<Buf>>());
    vec.reserve(bufs2.length);
    for (const [name] of bufs2) vec.push(name);
    sortPart(vec.room, 0, vec.length, (x, y) => orderOfBytes(x.bytes(), y.bytes()));
    vec.dedup((x, y) => isSame(x.bytes(), y.bytes()));
    const set = pinned(new BTreeSet<Pinned<Buf>>(new Vec<Pinned<Vec<Pinned<Buf>>>>(), vec.length));
    for (const it of vec.all()) {
      const end = set.all.length;
      put<Pinned<Buf>>(set.all, [end, 0], it);
    }
    const bumps = pinned(new Vec<string>());
    const bufs3 = n.all();
    for (const [name, ver] of bufs3) {
      const place = placeOf<Pinned<Buf>>(oldVersions.keys.all(), name, vecU8CmpOrd);
      const result = place instanceof ThrownUsizeAndUsize ? null : place;
      if (result === null) {
        notes.push(
          fillNote(colors ? "{} added: \u001b[1m{}\u001b[0m@{}" : "{} added: {}@{}", [
            asUtf8(field),
            asUtf8(name.bytes()),
            asUtf8(ver.bytes()),
          ]),
        );
      } else if (result !== null) {
        const ov = oldVersions.values.room[result[0]].room[result[1]];
        if (!isSame(ov.bytes(), ver.bytes())) {
          const list = isRange(ov.bytes()) && isRange(ver.bytes()) ? bumps : notes;
          list.push(
            fillNote(colors ? "{} \u001b[1m{}\u001b[0m: {} \xe2\x86\x92 {}" : "{} {}: {} \xe2\x86\x92 {}", [
              asUtf8(field),
              asUtf8(name.bytes()),
              asUtf8(ov.bytes()),
              asUtf8(ver.bytes()),
            ]),
          );
        }
      }
    }
    // A release that bumps a family of packages in lockstep is one fact, not thirty.
    if (bumps.length > 4) {
      const rest = bumps.length - 3;
      bumps.truncate(3);
      bumps.push(
        fillNote(colors ? "\u001b[2m\xe2\x80\xa6 and {} more {} version changes\u001b[0m" : "\xe2\x80\xa6 and {} more {} version changes", [
          String(rest),
          asUtf8(field),
        ]),
      );
    }
    notes.add(bumps.all());
    bumps.length = 0;
    const bufs4 = o.all();
    for (const [name] of bufs4) {
      if (!!(placeOf<Pinned<Buf>>(set.all.all(), name, vecU8CmpOrd) instanceof ThrownUsizeAndUsize)) {
        notes.push(fillNote(colors ? "{} removed: \u001b[1m{}\u001b[0m" : "{} removed: {}", [asUtf8(field), asUtf8(name.bytes())]));
      }
    }
  }
  const bytess: Lasting<Bytes[]> = [
    letters("main"),
    letters("module"),
    letters("types"),
    letters("bin"),
    letters("exports"),
    letters("engines"),
    letters("license"),
    letters("type"),
    letters("browser"),
    letters("imports"),
    letters("directories"),
    letters("os"),
    letters("cpu"),
    letters("libc"),
    letters("bundleDependencies"),
    letters("bundledDependencies"),
  ];
  for (const field of bytess) {
    // Compare the full values. Only the text shown in a note is truncated.
    let isComplete: boolean = true;
    const text = (e: Expr): Pinned<Buf> => {
      const [text2, printedAll]: [Pinned<Buf>, boolean] = printJsonText(e, true);
      isComplete &&= printedAll;
      return text2;
    };
    const differ = ([o, n]: [Expr | null, Expr | null]): boolean => {
      const buf = o !== null ? text(o) : null;
      const buf2 = n !== null ? text(n) : null;
      return !(buf === null || buf2 === null ? buf === null && buf2 === null : isSame(buf.bytes(), buf2.bytes()));
    };
    // Compare the values `bun install` uses first, then the package.json files, which other
    // tools read.
    const exprs: Lasting<[Expr | null, Expr | null][]> = [
      [old.get(field), new_.get(field)],
      [old.file.get(field), new_.file.get(field)],
    ];
    let change: [Expr | null, Expr | null] | null = null;
    for (const expr of exprs) {
      if (differ(expr)) {
        change = expr;
        break;
      }
    }
    if (!isComplete) {
      notes.push(
        fillNote(colors ? "\u001b[1m{}\u001b[0m nests too deep to be compared in full" : "{} nests too deep to be compared in full", [
          asUtf8(field),
        ]),
      );
    }
    if (change === null) continue;
    const [o, n] = change;
    if (o !== null && n !== null) {
      const o2 = pinned(exprText(o));
      const n2 = pinned(exprText(n));
      const at = firstDifference(o2.bytes(), n2.bytes());
      notes.push(
        fillNote(colors ? "\u001b[1m{}\u001b[0m changed: {} \xe2\x86\x92 {}" : "{} changed: {} \xe2\x86\x92 {}", [
          asUtf8(field),
          asUtf8(clip(o2.bytes(), at).bytes()),
          asUtf8(clip(n2.bytes(), at).bytes()),
        ]),
      );
    } else if (o === null && n !== null) {
      notes.push(
        fillNote(colors ? "\u001b[1m{}\u001b[0m added: {}" : "{} added: {}", [asUtf8(field), asUtf8(clip(exprText(n).bytes(), 0).bytes())]),
      );
    } else if (o !== null && n === null) {
      notes.push(fillNote(colors ? "\u001b[1m{}\u001b[0m removed" : "{} removed", [asUtf8(field)]));
    }
  }
}

const NAME: Bytes = bytesOf("package.json");

const SCRIPT_KEYS: Lasting<Bytes[]> = SCRIPT_KEYS_TABLE;

/**
 * Prints `e` as JSON. With `minifyWhitespace`, the text does not depend on how the file that `e`
 * was read from is formatted.
 */
function jsonText(e: Expr, minifyWhitespace: boolean): Buf {
  return printJsonText(e, minifyWhitespace)[0].moved();
}

/** Also returns whether the text is complete. The printer leaves out what it has no stack for. */
function printJsonText(e: Expr, minifyWhitespace: boolean): [Pinned<Buf>, boolean] {
  const printer = pinned(Writer.init(BufferWriter.init()));
  const source = pinned(Source.initPathString(letters("package.json"), NOTHING));
  // No caller shows the indentation.
  const result = jsPrinterPrintJson(
    printer,
    e,
    source,
    new PrintJsonOptions(new Indentation(0, 0, IndentationCharacter.Space), null, minifyWhitespace),
  );
  return [Buf.of(printer.ctx.getWritten()), !(result instanceof ThrownJsPrinterErrorError)];
}

/** Prints `e` on a single line, for use in a note. */
function exprText(e: Expr): Buf {
  const s = e.asString();
  if (s !== null) return Buf.of(s);
  // Collapse the printer's line breaks.
  const out = pinned(new Buf());
  let lastSpace: boolean = false;
  const buffer = pinned(jsonText(e, false));
  for (const b of buffer.bytes()) {
    const ws = b === 10 || b === ch(" ") || b === 9;
    if (ws) {
      if (!lastSpace) out.push(ch(" "));
    } else {
      out.push(b);
    }
    lastSpace = ws;
  }
  return out.moved();
}

function firstDifference(a: Bytes, b: Bytes): usize {
  const count = Math.min(a.length, b.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a2 = a[i];
    const b2 = b[i];
    if (a2 !== b2) break;
    count2++;
  }
  return count2;
}

/** Returns at most about 120 bytes of `text`, in a window that includes the byte at index `at`. */
function clip(text: Bytes, at: usize): Buf {
  if (text.length <= 120) return Buf.of(text);
  // Never cut in the middle of a UTF-8 sequence.
  const boundary = (i: usize): usize => {
    while (i > 0 && i < text.length && (text[i] & 192) === 128) i--;
    return i;
  };
  const start = at < 100 ? 0 : boundary(at - 40);
  const end = boundary(Math.min(start + 117, text.length));
  const dots = (cut: boolean): Bytes => {
    if (cut) return letters("...");
    return NOTHING;
  };
  return concat(dots(start > 0), text.subarray(start, end), dots(end < text.length));
}

export class Lines implements Value {
  constructor(public value: Bytes) {}

  next(this: Pinned<Lines>): Bytes | null {
    if (this.value.length === 0) return null;
    const i = immutableIndexOfChar(this.value, 10);
    if (i !== null) {
      const at = i + 1;
      const line = this.value.subarray(0, at);
      const rest = this.value.subarray(at);
      this.value = rest;
      return line.subarray(0, i);
    }
    const line = this.value;
    this.value = NOTHING;
    return line;
  }
}

/** Line tints for removed/added lines and the stronger tint for the differing span within them. */
const enum Tint {
  None,
  Del,
  DelStrong,
  Ins,
  InsStrong,
}

/**
 * GitHub's diff colours where the terminal can show them exactly, the nearest xterm-256 cells otherwise; the
 * light set keeps default (dark) text readable, the dark set keeps default (light) text readable.
 */
const PALETTES: [
  [string, string, string, string, string],
  [string, string, string, string, string],
  [string, string, string, string, string],
  [string, string, string, string, string],
] = [
  ["", "\u001b[48;5;52m", "\u001b[48;5;88m", "\u001b[48;5;22m", "\u001b[48;5;28m"],
  ["", "\u001b[48;2;68;20;24m", "\u001b[48;2;134;40;48m", "\u001b[48;2;18;54;30m", "\u001b[48;2;30;104;52m"],
  ["", "\u001b[48;5;224m", "\u001b[48;5;217m", "\u001b[48;5;194m", "\u001b[48;5;157m"],
  ["", "\u001b[48;2;255;235;233m", "\u001b[48;2;255;193;192m", "\u001b[48;2;218;251;225m", "\u001b[48;2;172;238;187m"],
];

/** Plain output is a valid unified patch; a terminal gets a gutter with line numbers instead of `@@` headers. */
class Style implements Value {
  constructor(
    public pretty: boolean,
    /**
     * True when the output goes to a terminal, either in color or (with `NO_COLOR`) as a plain
     * patch. Bytes from a package then go through `defang`.
     */
    readonly escape: boolean,
    /** False with `--name-only` and `--stat`, which only count the changed lines. */
    readonly hunks: boolean,
    /** The `\r` of a `\r\n` is compared and drawn. */
    readonly showsCr: boolean,
    readonly width: usize,
    readonly palette: [string, string, string, string, string],
  ) {}

  static detect(flags: DiffFlags): Pinned<Style> {
    const pretty = !flags.json && enableAnsiColorsStdout();
    // `| less -R` / `| head` still render on the terminal stderr is attached to; `COLUMNS` has the last word.
    const winsize = (fd: Fd): usize | null => {
      const winsize2 = fileWinsize(fileFrom(fd));
      const x = winsize2 !== null ? (winsize2.col > 0 ? winsize2.col : null) : null;
      return x;
    };
    const x = COLUMNS.get();
    const x2 = x !== null ? usizeOf(x) : winsize(fdStdout());
    const width = Math.min(Math.max(x2 ?? winsize(fdStderr()) ?? 80, 40), 160);
    let palette: [string, string, string, string, string];
    if (pretty) {
      const self_ = COLORTERM.get();
      const truecolor = self_ !== null && (eqlComptime(self_, letters("truecolor")) || eqlComptime(self_, letters("24bit")));
      const light = detectLightBackgroundProbing();
      palette = at4(PALETTES, bitOf(light) * 2 + bitOf(truecolor));
    } else {
      palette = PALETTES[0];
    }
    return new Style(
      pretty,
      /* escape */ pretty || (!flags.json && isStdoutTty()),
      /* hunks */ !flags.nameOnly && !flags.stat,
      /* showsCr */ false,
      width,
      palette,
    );
  }

  hunkHeader(this: Pinned<Style>, out: Pinned<Buf>, given: [usize, usize, usize, usize], first: boolean): void {
    const [oldStart, oldLen, newStart, newLen] = given;
    if (this.pretty) {
      if (!first) {
        out.addText("\u001b[2m    \xe2\x8b\xae\u001b[0m\n");
        return;
      }
      return;
    }
    out.addShort(0x2d204040n, 4);
    out.addDigits(oldStart);
    out.push(44);
    out.addDigits(oldLen);
    out.addShort(0x2b20n, 2);
    out.addDigits(newStart);
    out.push(44);
    out.addDigits(newLen);
    out.addShort(0xa404020n, 4);
  }

  /**
   * `emph` is the byte range that differs from this line's -/+ partner; it gets a stronger tint and, on lines
   * wider than the terminal, the shared prefix before it is elided so the change is on screen.
   */
  line(
    this: Pinned<Style>,
    out: Pinned<Buf>,
    op: Operation,
    oldNo: usize,
    newNo: usize,
    text: Bytes,
    highlight: boolean,
    emph: [usize, usize] | null,
    affected: boolean,
    pos: [u32, u32] | null,
  ): void {
    let sign: u8;
    switch (op) {
      case Operation.Equal:
        if (affected) {
          sign = ch("~");
          break;
        }
        sign = ch(" ");
        break;
      case Operation.Delete:
        sign = ch("-");
        break;
      default:
        sign = ch("+");
        break;
    }
    if (!this.pretty) {
      out.push(sign);
      if (this.escape) out.add(cowDeref_U8s(defang(text)));
      else out.add(text);
      out.push(10);
      return;
    }
    // Nothing from the package may drive the terminal: CR, ESC and friends become visible marks.
    const rest = stripSuffix(text, "\r");
    const text2 = rest !== null && !this.showsCr ? rest : text;
    // Each part on its own, so that a joiner or a selector is drawn if it is all that differs.
    const [lo, hi]: [usize, usize] = emph !== null ? [Math.min(emph[0], text2.length), Math.min(emph[1], text2.length)] : [0, 0];
    const parts = defang(text2.subarray(0, lo));
    const parts2 = defang(text2.subarray(lo, hi));
    const parts3 = defang(text2.subarray(hi));
    const emph2: [usize, usize] | null =
      emph !== null ? [cowDeref_U8s(parts).length, cowDeref_U8s(parts).length + cowDeref_U8s(parts2).length] : null;
    let joined: Pinned<Buf>;
    let text3: Bytes;
    if (parts.kind === CowKind.Borrowed && parts2.kind === CowKind.Borrowed && parts3.kind === CowKind.Borrowed) {
      text3 = text2;
    } else {
      const all = pinned(new Buf());
      for (const item of [parts, parts2, parts3] as const) all.add(cowDeref_U8s(item));
      joined = all;
      text3 = joined.bytes();
    }
    // Changed lines get a tinted background so the foreground is free for syntax colours.
    let num: usize;
    let accent: string;
    let tint: Tint;
    let strong: Tint;
    switch (op) {
      case Operation.Equal:
        if (affected) {
          // Unchanged text whose meaning moved (now dead, or newly live): flagged, not tinted.
          num = newNo;
          accent = "\u001b[33m";
          tint = Tint.None;
          strong = Tint.None;
          break;
        }
        num = newNo;
        accent = "\u001b[2m";
        tint = Tint.None;
        strong = Tint.None;
        break;
      case Operation.Delete:
        num = oldNo;
        accent = "\u001b[31m";
        tint = Tint.Del;
        strong = Tint.DelStrong;
        break;
      default:
        num = newNo;
        accent = "\u001b[32m";
        tint = Tint.Ins;
        strong = Tint.InsStrong;
        break;
    }
    const bg = at5(this.palette, tint);
    // Re-printed (un-minified) lines are numbered by where they sit in the original: `line:col`.
    // `(0, 0)` is the no-mapping sentinel (CSS/JSON re-prints have no source map): plain numbering then.
    const pos2 = pos !== null && pos[0] > 0 ? pos : null;
    const gw = pos2 !== null ? 9 : 5;
    let line: Bytes;
    let colon: Bytes;
    let col: Bytes;
    if (pos2 !== null) {
      const [l, c] = pos2;
      line = itoa<u32>(l);
      colon = letters(":");
      col = itoa<u32>(c);
    } else {
      line = itoa<usize>(num);
      colon = NOTHING;
      col = NOTHING;
    }
    const padding = Math.max(gw - (line.length + colon.length + col.length), 0);
    const all: Lasting<Bytes[]> = [
      bytesNear(accent),
      cut(letters("         "), 0, padding),
      line,
      colon,
      col,
      letters(" \u001b[0m\u001b[2m\xe2\x94\x82\u001b[0m"),
      bytesNear(bg),
      bytesNear(accent),
      letters("\u001b[1m"),
      oneByte(sign),
      letters(" \u001b[0m"),
      bytesNear(bg),
    ];
    for (const part of all) out.add(part);
    const budget = Math.max(this.width - (gw + 4), 0);
    done: {
      if (emph2 !== null) {
        const [lo, hi2] = emph2;
        if (lo < hi2 || text3.length > budget) {
          let prefix: Bytes = text3.subarray(0, lo);
          // Keep ~24 columns of lead-in; drop the rest of a long shared prefix.
          if (text3.length > budget && lo > 32) {
            let cut2: usize = lo - 24;
            // Land the cut between tokens rather than mid-identifier when one is near.
            const ident = (b: u8): boolean => isAsciiAlphanumeric(b) || b === ch("_") || b === ch("$") || (b & 128) !== 0;
            for (let i = 0; i < 16; i++) {
              if (cut2 === 0 || !ident(text3[cut2 - 1]) || !ident(text3[cut2])) break;
              cut2--;
            }
            while (cut2 > 0 && (text3[cut2] & 192) === 128) cut2--;
            out.addText("\u001b[2m\xe2\x80\xa6\u001b[22m");
            out.addText(bg);
            prefix = text3.subarray(cut2, lo);
          }
          segment(out, prefix, highlight, tint);
          out.addText(at5(this.palette, strong));
          segment(out, text3.subarray(lo, hi2), highlight, strong);
          out.addText(bg);
          segment(out, text3.subarray(hi2), highlight, tint);
          break done;
        }
      }
      if (op === Operation.Equal && text3.length > budget && budget > 16) {
        // Context nobody will read to the end: one screen line is enough.
        let cut2: usize = budget - 1;
        while (cut2 > 0 && (text3[cut2] & 192) === 128) cut2--;
        segment(out, text3.subarray(0, cut2), highlight, tint);
        out.addText("\u001b[2m\xe2\x80\xa6\u001b[0m");
      } else {
        segment(out, text3, highlight, tint);
      }
    }
    // Erase-to-EOL carries the tint to the edge before resetting.
    out.add(bg === "" ? letters("\u001b[0m\n") : letters("\u001b[K\u001b[0m\n"));
  }

  /** Copies `lines`, with syntax colours for the code that `segment` has marked in them. */
  highlight(this: Pinned<Style>, out: Pinned<Buf>, lines: Bytes): void {
    for (;;) {
      const parts = splitOnceChar(lines, CODE_START);
      if (!(parts !== null && parts[1].length >= 1)) break;
      const plain = parts[0];
      const tint = parts[1][0];
      const marked = parts[1].subarray(1);
      const onceChar = splitOnceChar(marked, CODE_END);
      if (onceChar === null) break;
      const [code, rest] = onceChar;
      out.add(plain);
      const bg = at5(this.palette, tint);
      const hl = fmtJavascript(code, new HighlighterOptions(true, false, false));
      const before = out.length;
      const tintedAsWrite: Write = new TintedAsWrite_2(pinned(new Tinted(out, bg)));
      if (tintedAsWrite.writeStr(displayed(hl)) === null) {
        out.truncate(before);
        out.add(code);
      }
      lines = rest;
    }
    out.add(lines);
  }

  /** `path ─────────────── +3 -1`, sized to the terminal. */
  fileHeader(this: Pinned<Style>, out: Pinned<Buf>, c: Pinned<FileChange>): void {
    const semantic = c.semantic;
    let note: string;
    switch (semantic) {
      case Semantic.Text:
      case Semantic.FormattingOnly:
        note = "";
        break;
      case Semantic.WhitespaceOnly:
        note = "\u001b[2mwhitespace only\u001b[0m";
        break;
      case Semantic.LineEndingsOnly:
        note = "\u001b[2mline endings only\u001b[0m";
        break;
      case Semantic.ModeOnly:
      case Semantic.Projected:
        note = "";
        break;
      case Semantic.Normalized:
        note = "\u001b[35munminified\u001b[0m ";
        break;
      default:
        note = "\u001b[2mnormalized\u001b[0m ";
        break;
    }
    const { old: x, new_: x2 } = c;
    let x3: string;
    if (c.semantic === Semantic.FormattingOnly) {
      x3 = `\u001b[2m${c.formattingLabel()}\u001b[0m\u001b[33m${c.invisibleLabel()}\u001b[0m`;
    } else {
      const semantic = c.semantic;
      if (semantic === Semantic.WhitespaceOnly || semantic === Semantic.LineEndingsOnly) {
        x3 = note;
      } else if (c.sourcemap) {
        const old = c.old;
        const bytes = c.new_;
        x3 = `\u001b[2msource map ${old !== null ? old.length : 0} \xe2\x86\x92 ${bytes !== null ? bytes.length : 0} bytes\u001b[0m`;
      } else if (c.binary) {
        x3 = `\u001b[33mbinary\u001b[0m \u001b[2m${binarySummary(c)}\u001b[0m`;
      } else if (x === null && x2 !== null) {
        x3 = `${note}\u001b[32mnew\u001b[0m \u001b[32m+${c.added}\u001b[0m`;
      } else if (x !== null && x2 === null) {
        x3 = `${note}\u001b[31mdeleted\u001b[0m \u001b[31m-${c.removed}\u001b[0m`;
      } else {
        let s = note;
        if (c.added > 0) {
          s += `\u001b[32m+${c.added}\u001b[0m`;
        }
        if (c.removed > 0) {
          if (s !== "") s += utf8Of(ch(" "));
          s += `\u001b[31m-${c.removed}\u001b[0m`;
        }
        x3 = s;
      }
    }
    let badge = x3;
    const modeChange = c.modeChange;
    if (modeChange !== null) {
      const [o, n] = modeChange;
      const mode =
        o === 0
          ? `\u001b[33mexecutable\u001b[0m ${n.toString(8)}`
          : `\u001b[33mmode\u001b[0m ${o.toString(8)} \xe2\x86\x92 ${n.toString(8)}`;
      badge = c.semantic === Semantic.ModeOnly ? mode : `${mode} ${badge}`;
    }
    if (c.gainedInvisible > 0 && c.semantic !== Semantic.FormattingOnly) {
      badge = `\u001b[33m+${c.gainedInvisible} invisible\u001b[0m ${badge}`;
    }
    if (c.hidden > 0) {
      badge = `\u001b[2m${c.hidden} folded\u001b[0m ${badge}`;
    }
    const why = c.notNormalized;
    if (why !== null) {
      badge = `\u001b[2m${why}\u001b[0m ${badge}`;
    }
    const badgeWidth = stripAnsiLen(bytesNear(badge));
    let shownPath = defang(c.path);
    // A path too long for the line keeps its tail: the file name is the part that matters.
    const room = Math.max(this.width - (badgeWidth + 8), 0);
    if (stripAnsiLen(cowDeref_U8s(shownPath)) > room && room > 8) {
      let cut: usize = cowDeref_U8s(shownPath).length - Math.min(cowDeref_U8s(shownPath).length, room - 1);
      while (cut < cowDeref_U8s(shownPath).length && (cowDeref_U8s(shownPath)[cut] & 192) === 128) cut++;
      const all = cowDeref_U8s(shownPath);
      shownPath = { kind: CowKind.Owned, value: pinned(concat(letters("\xe2\x80\xa6"), all.subarray(cut))) } as Cow<Bytes, Pinned<Buf>>;
    }
    const rule = Math.max(Math.max(this.width - (stripAnsiLen(cowDeref_U8s(shownPath)) + badgeWidth + 4), 0), 2);
    out.addShort(0x6d315b1b0an, 5);
    addAsUtf8(out, cowDeref_U8s(shownPath));
    out.addText("\u001b[0m \u001b[2m");
    out.addText("\xe2\x94\x80".repeat(rule));
    out.addShort(0x206d305b1bn, 5);
    out.addText(badge);
    out.push(10);
  }
}

/** Around code that `Style.highlight` is to colour. `defang` leaves neither in the text of a file. */
const CODE_START: u8 = 14;

const CODE_END: u8 = 15;

function segment(out: Pinned<Buf>, text: Bytes, highlight: boolean, tint: Tint): void {
  "use inline";
  if (highlight && text.length !== 0 && text.length <= 0x1000) {
    out.add(twoBytes(CODE_START, tint));
    out.add(text);
    out.push(CODE_END);
    return;
  }
  out.add(text);
}

/** Splits at `at`, or after the marked code or the character that `at` is inside of. `text` starts outside of both. */
function splitMarked(text: Bytes, at: usize): [Bytes, Bytes] {
  let from: usize = Math.min(at, text.length);
  const start = immutableLastIndexOfChar(text.subarray(0, from), CODE_START);
  if (start !== null) {
    const len = indexOfCharUsize(text.subarray(start), CODE_END);
    if (len !== null) from = Math.max(from, start + len + 1);
  }
  // A character has three of these at most, so the halves get U+FFFD where the whole would.
  const continues = (byte: u8): boolean => (byte & 192) === 128;
  const count = Math.min(text.length - from, 3);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    if (!continues(text[from + i])) break;
    count2++;
  }
  const at3 = from + count2;
  return [text.subarray(0, at3), text.subarray(at3)];
}

/** The highlighter resets all attributes between tokens. This puts the tint back after each reset. */
export class Tinted implements Value {
  constructor(
    public out: Pinned<Buf>,
    readonly bg: string,
  ) {}

  writeChar(this: Pinned<Tinted>, c: u32): true | null {
    "use inline";
    if (c <= 255 && isAsciiCode(c)) {
      this.out.push(c);
    } else {
      const room = zeros(4);
      const length = storeWtf8(room, c);
      this.out.addText(latin1(room.subarray(0, length)));
    }
    return true;
  }
}

function stripAnsiLen(s: Bytes): usize {
  let n: usize = 0;
  let inEsc: boolean = false;
  for (const b of s) {
    if (!inEsc && b === 27) {
      inEsc = true;
    } else if (inEsc && b === ch("m")) {
      inEsc = false;
    } else if (!inEsc) {
      if (inEsc) unreachable();
      // Count UTF-8 scalar starts, not continuation bytes.
      n += bitOf((b & 192) !== 128);
    }
  }
  return n;
}

/** For a `-` line immediately followed by exactly one `+` line (or vice versa), the byte range where they differ. */
function pairEmphasis(ops: Lasting<Op[]>, k: usize): [usize, usize] | null {
  const op = ops[k].kind;
  const text = ops[k].text;
  let partner: Bytes;
  done: {
    if (op === Operation.Delete) {
      if (k + 1 < ops.length && ops[k + 1].kind === Operation.Insert) {
        const at = k + 2;
        if ((at >= ops.length || ops[at].kind !== Operation.Insert) && (k === 0 || ops[k - 1].kind !== Operation.Delete)) {
          partner = ops[k + 1].text;
          break done;
        }
      }
    }
    {
      if (!(op === Operation.Insert && k > 0 && ops[k - 1].kind === Operation.Delete)) return null;
      const at = k + 1;
      if (!((at >= ops.length || ops[at].kind !== Operation.Insert) && (k < 2 || ops[k - 2].kind !== Operation.Delete))) return null;
      partner = ops[k - 1].text;
    }
  }
  const count = Math.min(text.length, partner.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const a = text[i];
    const b = partner[i];
    if (a !== b) break;
    count2++;
  }
  let lo: usize = count2;
  const maxSuffix = Math.min(text.length, partner.length) - lo;
  const count3 = Math.min(text.length, partner.length);
  const count4 = Math.min(count3, maxSuffix);
  let count5 = 0;
  for (let i = 0; i < count4; i++) {
    const a = text[text.length - 1 - i];
    const b = partner[partner.length - 1 - i];
    if (a !== b) break;
    count5++;
  }
  let hi: usize = text.length - count5;
  while (lo > 0) {
    if (!(lo < text.length && (text[lo] & 192) === 128)) break;
    lo--;
  }
  while (hi < text.length && (text[hi] & 192) === 128) hi++;
  return [lo, hi];
}

/** Line diff via diff-match-patch, rendered as unified hunks with `context` lines around each change. */
const NO_NEWLINE_MARKER: Bytes = bytesOf("\\ No newline at end of file\n");

function unifiedHunks(old: Bytes, new_: Bytes, context: usize, style: Pinned<Style>, change: Pinned<FileChange>): void {
  let oldV: Cow<Bytes, Pinned<Buf>>;
  let newV: Cow<Bytes, Pinned<Buf>>;
  // The terminal view compares CRLF files as if they were LF, so a line-ending flip is not a wall of -/+.
  let old2: Bytes;
  let new2: Bytes;
  if (style.pretty) {
    const next = viewBytes(old, style);
    const nextViewBytes = viewBytes(new_, style);
    oldV = next;
    newV = nextViewBytes;
    old2 = cowDeref_U8s(oldV);
    new2 = cowDeref_U8s(newV);
  } else {
    old2 = old;
    new2 = new_;
  }
  const ops = pinned(lineOps(old2, new2));
  // `patch`/`git apply` need to know when a side's last line had no terminator.
  const unterminated = old2.length !== 0 && !endsWithText(old2, "\n");
  const unterminated2 = new2.length !== 0 && !endsWithText(new2, "\n");
  renderOps(ops.all(), context, style, change, [unterminated, unterminated2]);
}

/**
 * The un-minified view of a file: its leading comment block as written (the print drops it), then the print;
 * alongside, each shown line's original `line:col`.
 */
class Shown implements Value {
  constructor(
    readonly text: Pinned<Buf>,
    readonly origin: Pinned<Vec<[u32, u32]>>,
    /** Printed line `g` is shown at line `g + banner - skipped` (lines `< skipped` are not shown). */
    readonly banner: u32,
    readonly skipped: u32,
  ) {}
}

function withBanner(raw: Bytes, norm: Pinned<Normalized>): Shown {
  let i: usize = 0;
  for (;;) {
    while (i < raw.length && isAsciiBlank(raw[i])) i++;
    if (startsWithText(raw.subarray(i), "//")) {
      const index = immutableIndexOfChar(raw.subarray(i), 10);
      i = index !== null ? i + index : raw.length;
    } else if (startsWithText(raw.subarray(i), "/*")) {
      const x = indexOf(raw.subarray(i + 2), letters("*/"));
      i = x !== null ? i + 2 + x + 2 : raw.length;
    } else {
      break;
    }
  }
  // Back to the end of the banner's last full line, so code sharing a line with it stays with the print.
  const lastIndex = immutableLastIndexOfChar(raw.subarray(0, i), 10);
  const end = lastIndex !== null ? lastIndex + 1 : 0;
  const banner = raw.subarray(0, end);
  const text = pinned(new Buf(banner.length + norm.text.length));
  const origin = pinned(new Vec<[u32, u32]>());
  const iterator: Pinned<Lines> = new Lines(banner);
  let count = 0;
  for (let line = iterator.next(); line !== null; line = iterator.next()) {
    const i2 = count++;
    text.add(trimAsciiEnd(line));
    text.push(10);
    origin.push([((i2 >>> 0) + 1) >>> 0, 1]);
  }
  // The printer keeps some of those comments (`/*!`, `@license`) itself; the written banner supersedes them.
  const printedOrigin = pinned(originOf(norm));
  let skip: usize = 0;
  let inBlock: boolean = false;
  let offset: usize = 0;
  const lines: Pinned<Lines> = new Lines(norm.text.bytes());
  for (let line = lines.next(); line !== null; line = lines.next()) {
    const t = trimAscii(line);
    const comment = inBlock || t.length === 0 || startsWithText(t, "//") || startsWithText(t, "/*");
    if (!comment || banner.length === 0) break;
    if (startsWithText(t, "/*")) inBlock = true;
    if (inBlock && contains(t, letters("*/"))) inBlock = false;
    skip++;
    offset += line.length + 1;
  }
  const originBanner = origin.length;
  text.add(norm.text.room.subarray(Math.min(offset, norm.text.length), norm.text.length));
  const all = printedOrigin.all();
  for (let i2 = skip; i2 < all.length; i2++) origin.push(all[i2]);
  return new Shown(text, origin, originBanner, skip >>> 0);
}

/**
 * Re-address a key's source map from the minified original onto the lines of the un-minified display, so the
 * projection can treat that display as "the source": same AST nodes, so the original positions coincide.
 */
function rebaseKeyOnto(key: Pinned<Normalized>, shown: Shown, display: Pinned<Normalized>): void {
  // Sorted by source position. The first print of a position comes first.
  const all = display.map.all();
  const at = pinned(new Vec<[[u32, u32], [u32, u32]]>());
  for (const item of all) {
    if (item.genLine < shown.skipped) continue;
    at.push([
      [item.origLine, item.origCol],
      [item.genLine, item.genCol],
    ]);
  }
  sortPart(at.room, 0, at.length, (x, y) => {
    const pair = x[0];
    const pair2 = y[0];
    const pairX = pair[0];
    const x2 = pair2[0];
    const x3 = pair[1];
    const x4 = pair2[1];
    const pair3 = x[1];
    const pair4 = y[1];
    const x5 = pair3[0];
    const x6 = pair4[0];
    const x7 = pair3[1];
    const x8 = pair4[1];
    return orderOf(pairX, x2) || orderOf(x3, x4) || orderOf(x5, x6) || orderOf(x7, x8);
  });
  const list = key.map;
  let kept = 0;
  for (let i = 0; i < list.length; i++) {
    const original = list.room[i].origLine;
    const listOriginal = list.room[i].origCol;
    const at2 = partitionPoint(at.room, 0, at.length, it => {
      const [x, x2]: [u32, u32] = it[0];
      return (orderOf(x, original) || orderOf(x2, listOriginal)) < 0;
    });
    if (at2 < at.length) {
      const found = at.room[at2][0];
      const line = at.room[at2][1][0];
      const col = at.room[at2][1][1];
      if (found[0] === original && found[1] === listOriginal) {
        list.room[i] = list.room[i].withOrigLine((((line + shown.banner) >>> 0) - shown.skipped) >>> 0);
        list.room[i] = list.room[i].withOrigCol(col);
        swap(list.room, kept++, i);
      }
    }
  }
  list.length = kept;
}

/** Printed line → original `line:col` of the first thing on it, for gutters in the un-minified view. */
function originOf(norm: Pinned<Normalized>): Vec<[u32, u32]> {
  const lines = immutableCountChar(norm.text.bytes(), 10) + 1;
  const out = pinned(vecOf(filled<[u32, u32]>(lines, [0, 0])));
  // The first mapping at or after the indentation: one emitted at column 0 belongs to the line break itself.
  const iterator: Pinned<Lines> = new Lines(norm.text.bytes());
  const indents = pinned(new Vec<u32>());
  for (let l = iterator.next(); l !== null; l = iterator.next()) {
    let count = 0;
    for (const item of l) {
      if (item !== ch(" ")) break;
      count++;
    }
    indents.push(count >>> 0);
  }
  const mapPoints = norm.map.all();
  for (let i = mapPoints.length - 1; i >= 0; i--) {
    const m = mapPoints[i];
    const g = m.genLine;
    if (g < out.length && g < indents.length) {
      const indent = indents.room[g];
      let holds = m.genCol >= indent;
      if (!holds) {
        const item = out.room[g];
        holds = item[0] === 0 && item[1] === 0;
      }
      if (holds) out.room[g] = [(m.origLine + 1) >>> 0, (m.origCol + 1) >>> 0];
    }
  }
  // Lines the printer added on its own (a lone `}`) inherit the position above them.
  const end = out.length;
  for (let i = 1; i < end; i++) {
    const item = out.room[i];
    if (item[0] === 0 && item[1] === 0) out.room[i] = out.room[i - 1];
  }
  return out.moved();
}

/** What the terminal view compares and shows for a text file: line-ending CRs dropped. */
function viewBytes(bytes: Bytes, style: Pinned<Style>): Cow<Bytes, Pinned<Buf>> {
  // A missing newline at EOF is the patch's business (`\ No newline…`), not a visible -/+ pair of equal lines.
  const terminated = bytes.length === 0 || endsWithText(bytes, "\n");
  const dropsCr = !style.showsCr && containsChar(bytes, 13);
  if (dropsCr || !terminated) {
    const v = dropsCr ? pinned(stripCr(bytes)) : pinned(Buf.of(bytes));
    if (v.length !== 0 && !endsWithText(v.bytes(), "\n")) v.push(10);
    return { kind: CowKind.Owned, value: v };
  }
  return { kind: CowKind.Borrowed, value: bytes };
}

/** Windows of `context` lines around every change (a `~` affected line counts as one), rendered per the style. */
function renderOps(ops: Lasting<Op[]>, context: usize, style: Pinned<Style>, change: Pinned<FileChange>, given: [boolean, boolean]): void {
  const [oldUnterminated, newUnterminated] = given;
  for (const op of ops) {
    switch (op.kind) {
      case Operation.Insert:
        change.added++;
        break;
      case Operation.Delete:
        change.removed++;
        break;
      default:
        break;
    }
  }
  if (!style.hunks) return;
  const isChange = (op: Op): boolean => op.kind !== Operation.Equal || op.affected;
  const lastOld = lastPositionFrom(0, ops.length, i => ops[i].kind !== Operation.Insert);
  const lastNew = lastPositionFrom(0, ops.length, i => ops[i].kind !== Operation.Delete);
  const n = ops.length;
  let i: usize = 0;
  let first: boolean = true;
  while (i < n) {
    if (!isChange(ops[i])) {
      i++;
      continue;
    }
    let start: usize = i;
    while (start > 0 && !isChange(ops[start - 1]) && i - start < context) start--;
    // Extend until more than 2*context quiet lines in a row (or the end), then keep `context` of them.
    let end: usize = i;
    let quiet: usize = 0;
    while (end < n) {
      if (isChange(ops[end])) {
        quiet = 0;
      } else {
        quiet++;
        if (quiet > 2 * context) break;
      }
      end++;
    }
    let e: usize = end;
    let trailing: usize = 0;
    while (e > start && !isChange(ops[e - 1])) {
      trailing++;
      e--;
    }
    const end2 = e + Math.min(trailing, context);
    const window = subarray(ops, start, end2);
    let count = 0;
    for (const item of window) {
      if (item.kind === Operation.Insert) continue;
      count++;
    }
    let count2 = 0;
    for (const item of window) {
      if (item.kind === Operation.Delete) continue;
      count2++;
    }
    // An op numbers the line it consumed; a side that did not advance still names the line before the gap.
    const result = window.find(item => item.kind !== Operation.Insert) ?? null;
    const oldStart = result !== null ? result.oldNo : window[0].oldNo;
    const op = window.find(item => item.kind !== Operation.Delete) ?? null;
    const newStart = op !== null ? op.newNo : window[0].newNo;
    style.hunkHeader(change.hunks, [oldStart, count, newStart, count2], first);
    first = false;
    for (let k = 0; k < window.length; k++) {
      const op = window[k];
      const emph = pairEmphasis(window, k);
      const origin = change.origin;
      let pos: [u32, u32] | null;
      if (origin !== null) {
        const [o, n] = origin;
        let side: Pinned<Vec<[u32, u32]>>;
        let no: usize;
        if (op.kind === Operation.Delete) {
          side = o;
          no = op.oldNo;
        } else {
          side = n;
          no = op.newNo;
        }
        const at = wrappingSub(no, 1);
        pos = at < side.length ? side.room[at] : [0, 0];
      } else {
        pos = null;
      }
      style.line(change.hunks, op.kind, op.oldNo, op.newNo, op.text, change.highlight, emph, op.affected, pos);
      const idx = start + k;
      if (!style.pretty && ((lastOld === idx && oldUnterminated) || (lastNew === idx && newUnterminated)))
        change.hunks.add(NO_NEWLINE_MARKER);
    }
    i = end2;
  }
}

class ThrownUnreadable {
  constructor(readonly error: Unreadable) {}
}

function viaUnreadable<T>(run: () => T): T {
  "use inline";
  try {
    return run();
  } catch (e) {
    if (!(e instanceof ThrownUnreadable)) throw e;
    throw new ThrownRuntimeErrorError(unreadableReport(e.error));
  }
}
