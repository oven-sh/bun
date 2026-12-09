"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { i32IntoIndexInt } from "../../ast/base.ts";
import type { Expr } from "../../ast/expr.ts";
import { type Indentation, type Log, Source, toSource } from "../../ast/index.ts";
import { handleOom2 } from "../../bun-core/global.ts";
import { zBoxAsBytes, zBoxAsZstr, zBoxFromBytes } from "../../bun-core/util.ts";
import { StringHashMap } from "../../collections/array-hash-map.ts";
import type { OfBytes3 } from "../../common/manuals.ts";
import {
  type InstallErrorError,
  ThrownInstallErrorError,
  errorFromJsPrinterErrorError,
  errorFromParsersErrorError,
  errorFromSysErrorError,
} from "../error.ts";
import { ThrownJsPrinterErrorError } from "../../js-printer/error.ts";
import { BufferWriter, PrintJsonOptions, Writer, printJson } from "../../js-printer/index.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { ThrownParsersErrorError } from "../../parsers/error.ts";
import {
  JSONOptions,
  type JsonResult,
  PACKAGE_JSON_OPTS,
  cloneOutOfStore,
  guessIndentation as jsonGuessIndentation,
  parsePackageJsonUtf8WithOpts,
} from "../../parsers/json.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";

export class MapEntry implements Value {
  constructor(
    /**
     * The nodes are allocated in the process heap and never freed, because a mimalloc heap per
     * entry would cost 30 KB.
     */
    public root: Expr,
    readonly source: Inline<Pinned<Source>>,
    public indentation: Indentation,
    public indentationGuessed: boolean,
    /** Superseded `source.contents` buffers: slices of an earlier `root` point into them. */
    readonly staleContents: Inline<Pinned<Vec<Cow<Bytes, Pinned<Buf>>>>>,
  ) {}

  moved(): MapEntry {
    return new MapEntry(this.root, this.source.moved(), this.indentation, this.indentationGuessed, this.staleContents.moved());
  }

  become(this: Pinned<MapEntry>, other: MapEntry): void {
    this.root = other.root;
    this.source.become(other.source);
    this.indentation = other.indentation;
    this.indentationGuessed = other.indentationGuessed;
    this.staleContents.become(other.staleContents);
  }

  swapWith(this: Pinned<MapEntry>, other: Pinned<MapEntry>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  /** `root` as the text of a package.json, in the entry's indentation. */
  print(this: Pinned<MapEntry>, root: Expr): Pinned<Buf> | ThrownJsPrinterErrorError {
    const bufferWriter = pinned(BufferWriter.init());
    bufferWriter.buffer.list.reserve(cowDeref_U8s(this.source.contents).length + 1);
    const all = cowDeref_U8s(this.source.contents);
    bufferWriter.appendNewline = all.length > 0 && all[all.length - 1] === 10;
    const writer = pinned(Writer.init(bufferWriter));
    const result = printJson(writer, root, this.source, new PrintJsonOptions(this.indentation, null, false));
    if (result instanceof ThrownJsPrinterErrorError) return result;
    return Buf.of(writer.ctx.writtenWithoutTrailingZero());
  }

  /** Replaces the text and the tree together: prints `root`, then parses what it printed. */
  save(this: Pinned<MapEntry>, root: Expr, log: Log): true | ThrownInstallErrorError {
    const x = pinned(this.source.path.copy());
    const result = this.print(root);
    let e: ThrownJsPrinterErrorError;
    if (result instanceof ThrownJsPrinterErrorError) {
      e = result;
      return new ThrownInstallErrorError(errorFromJsPrinterErrorError(e.error));
    }
    const printed = pinned(
      new Source(
        /* path */ x.moved(),
        /* contents */ { kind: CowKind.Owned, value: result },
        /* identifierName */ { kind: CowKind.Borrowed, value: NOTHING },
        i32IntoIndexInt(0),
      ),
    );
    const parsed = parsePackageJson(printed, log, false);
    if (parsed instanceof ThrownInstallErrorError) return parsed;
    const cloneOut = cloneOutOfStore(parsed.root, printed, log);
    let e2: ThrownParsersErrorError;
    if (cloneOut instanceof ThrownParsersErrorError) {
      e2 = cloneOut;
      return new ThrownInstallErrorError(errorFromParsersErrorError(e2.error));
    }
    // Moving the `Vec` keeps its buffer, which `root` points into.
    const old = this.source.contents;
    this.source.contents = printed.contents;
    this.staleContents.push(old);
    this.root = cloneOut;
    return true;
  }
}

function parsePackageJson(source: Pinned<Source>, log: Log, guessIndentation: boolean): JsonResult | ThrownInstallErrorError {
  const result = parsePackageJsonUtf8WithOpts(
    new JSONOptions(
      PACKAGE_JSON_OPTS.allowComments,
      PACKAGE_JSON_OPTS.allowTrailingCommas,
      PACKAGE_JSON_OPTS.ignoreLeadingEscapeSequences,
      /* jsonWarnDuplicateKeys */ false,
      PACKAGE_JSON_OPTS.wasOriginallyMacro,
      guessIndentation,
      PACKAGE_JSON_OPTS.recordValueLocs,
    ),
    source,
    log,
  );
  let e: ThrownParsersErrorError;
  if (result instanceof ThrownParsersErrorError) {
    e = result;
    return new ThrownInstallErrorError(errorFromParsersErrorError(e.error));
  }
  return result;
}

export class GetJSONOptions implements Value {
  constructor(
    readonly initResetStore: boolean,
    readonly guessIndentation: boolean,
  ) {}

  static default(): GetJSONOptions {
    return new GetJSONOptions(true, false);
  }
}

export const enum GetResultKind {
  Entry,
  ReadErr,
  ParseErr,
}
export type GetResult =
  | { readonly kind: GetResultKind.Entry; readonly value: Pinned<MapEntry> }
  | { readonly kind: GetResultKind.ReadErr; readonly value: InstallErrorError }
  | { readonly kind: GetResultKind.ParseErr; readonly value: InstallErrorError };

export function getResultUnwrap(self: GetResult): Pinned<MapEntry> | ThrownInstallErrorError {
  switch (self.kind) {
    case GetResultKind.Entry:
      return self.value;
    case GetResultKind.ReadErr: {
      const err = self.value;
      return new ThrownInstallErrorError(err);
    }
    case GetResultKind.ParseErr: {
      const err = self.value;
      return new ThrownInstallErrorError(err);
    }
  }
}

export class WorkspacePackageJSONCache implements Value {
  constructor(readonly map: Inline<Pinned<StringHashMap<Pinned<MapEntry>, Records<MapEntry>, typeof OfBytes3>>>) {}

  become(this: Pinned<WorkspacePackageJSONCache>, other: WorkspacePackageJSONCache): void {
    this.map.become(other.map);
  }

  static default(): WorkspacePackageJSONCache {
    return new WorkspacePackageJSONCache(StringHashMap.default2_2());
  }

  /**
   * Given an absolute path to a workspace package.json, return the AST
   * and contents of the file. If the package.json is not present in the
   * cache, it will be read from disk and parsed, and stored in the cache.
   */
  getWithPath(this: Pinned<WorkspacePackageJSONCache>, log: Log, absPackageJsonPath: Bytes, opts: GetJSONOptions): GetResult {
    return this.getOrInsert(log, absPackageJsonPath, opts, null);
  }

  /** `contents` is the text of a package.json that's never written to disk (`bun add --dry-run`). */
  insertUnwritten(
    this: Pinned<WorkspacePackageJSONCache>,
    log: Log,
    absPackageJsonPath: Bytes,
    contents: Bytes,
  ): true | ThrownInstallErrorError {
    "use inline";
    const outcome = getResultUnwrap(this.getOrInsert(log, absPackageJsonPath, GetJSONOptions.default(), contents));
    if (outcome instanceof ThrownInstallErrorError) return outcome;
    return true;
  }

  getOrInsert(
    this: Pinned<WorkspacePackageJSONCache>,
    log: Log,
    absPackageJsonPath: Bytes,
    opts: GetJSONOptions,
    unwritten: Bytes | null,
  ): GetResult {
    if (this.map.inner.containsKeyBytes(absPackageJsonPath)) {
      const entry = this.map.inner.getMut(absPackageJsonPath)!;
      if (opts.guessIndentation && !entry.indentationGuessed) {
        entry.indentation = jsonGuessIndentation(cowDeref_U8s(entry.source.contents));
        entry.indentationGuessed = true;
      }
      return { kind: GetResultKind.Entry, value: this.map.inner.getMut(absPackageJsonPath)! };
    }
    // Owned NUL-terminated copy reused
    // both as the map key and the path handed to `File.toSource`. The
    // returned `Source` *borrows* its `path` slices from this allocation,
    // so it must outlive the cached `MapEntry` (stored as
    // `value.path_storage` below).
    const key = zBoxFromBytes(absPackageJsonPath);
    // MOVE_DOWN: `bun.sys.File.toSource` lives in `bun_logger` (T1 → T2
    // cyclebreak; `bun_sys` cannot name `Source`).
    let source: Pinned<Source>;
    if (unwritten !== null) {
      source = Source.initPathString(zBoxAsBytes(key), unwritten);
    } else {
      const s = caught((): Pinned<Source> => toSource(zBoxAsZstr(key), false), ThrownSysErrorError);
      if (!(s instanceof ThrownSysErrorError)) {
        source = s;
      } else {
        const err = s.error;
        return { kind: GetResultKind.ReadErr, value: errorFromSysErrorError(err) };
      }
    }
    const parsed = parsePackageJson(source, log, opts.guessIndentation);
    if (parsed instanceof ThrownInstallErrorError) {
      const err = parsed.error;
      return { kind: GetResultKind.ParseErr, value: err };
    }
    const cloneOut = cloneOutOfStore(parsed.root, source, log);
    if (cloneOut instanceof ThrownParsersErrorError) {
      const err = cloneOut.error;
      return { kind: GetResultKind.ParseErr, value: errorFromParsersErrorError(err) };
    }
    const value = pinned(
      new MapEntry(
        cloneOut,
        source.intoStatic(),
        parsed.indentation,
        /* indentationGuessed */ opts.guessIndentation,
        /* staleContents */ new Vec<Cow<Bytes, Pinned<Buf>>>(),
      ),
    );
    this.map.putMapEntry(absPackageJsonPath, value);
    handleOom2(true);
    return { kind: GetResultKind.Entry, value: this.map.inner.getMut(absPackageJsonPath)! };
  }
}
