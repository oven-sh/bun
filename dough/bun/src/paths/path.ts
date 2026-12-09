"use on demand";
import { utf8Of } from "../../rust/buf.ts";
import { type Bytes, bytesNear, startsWith } from "../../rust/bytes.ts";
import { Ref, failureOf } from "../../rust/core.ts";
import { pinned } from "../../rust/vec.ts";
import { letters, subarray } from "dough";
import { u16Units, u8Units } from "../bun-core/index.ts";
import { ThrownNameTooLong } from "../common/records.ts";
import { Write } from "../model/core/fmt.ts";
import { isAbsolute, topLevelDir } from "./index.ts";
import { HeapBackend, StackBackend } from "./path-backend.ts";
import {
  EditBuf,
  LONG_PATH_PREFIX,
  NAMESPACE_OVERHEAD,
  NORMALIZE_OVERHEAD,
  NT_PATH_PREFIX,
  Relative,
  Resolved,
  TrimmedPart,
  Unresolved,
  lastAbsolutePosixPart,
  maxJoinedLen,
  maxRelativeLen,
} from "./path-ops.ts";
import { PathStyleBasename, Style, dirname, hasTrailingSep, lastComponent, stemLen } from "./path-style.ts";
import { maxLenFor, u8NUL, u8PATHMAX, zsliceFromRaw } from "./path-unit.ts";
import { hasDotDot } from "./portable.ts";

class WriterAsWrite_2 extends Write {
  constructor(readonly it: Pinned<Writer>) {
    super();
  }

  writeStr(a: string): true | null {
    return this.it.writeStr(a);
  }

  writeChar(a: u32): true | null {
    return this.it.writeStr(utf8Of(a));
  }

  writeFmt(a: string): true | null {
    return this.it.writeStr(a);
  }
}

/** Derefs to `ZStr` or `WStr`. Most arguments can be `&[u8]` or `&[u16]`. On `Err` the path is unchanged. */
export class GenericPath<
  B extends { asPtr(): Bytes | null; asUninitSliceMut(): Bytes; grow(len: usize, capacity: usize): void },
> implements Value {
  constructor(
    /** `[..len]` is initialized and `[len]` is NUL. */
    readonly backend: Inline<B>,
    public len: usize,
  ) {}

  become(this: Pinned<GenericPath<Pinned<HeapBackend>>>, other: GenericPath<Pinned<HeapBackend>>): void {
    this.backend.become(other.backend);
    this.len = other.len;
  }

  moved(this: GenericPath<Pinned<HeapBackend>>): GenericPath<Pinned<HeapBackend>> {
    return new GenericPath<Pinned<HeapBackend>>(this.backend.moved(), this.len);
  }

  static default(): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    return new GenericPath<Pinned<HeapBackend>>(HeapBackend.default().moved(), 0);
  }

  /** Takes no buffer until the first write. */
  static new(): GenericPath<Pinned<HeapBackend>> {
    return GenericPath.default();
  }

  static buildWith(f: (a: Pinned<GenericPath<Pinned<HeapBackend>>>) => void): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    const path = pinned(GenericPath.new());
    f(path);
    return HeapBackend.output(path);
  }

  /** Copies `path` as is. */
  static from(path: Lasting<u16[]>): GenericPath<Pinned<HeapBackend>> {
    return GenericPath.buildWith(new_ => {
      new_.tryReplaceFromU16(0, path);
    });
  }

  /** Copies `path` as is. */
  static fromU8(path: Bytes): GenericPath<Pinned<HeapBackend>> {
    return GenericPath.buildWith(new_ => {
      new_.tryReplaceFrom(0, path);
    });
  }

  /** Like repeated [`push`]: adds separators and keeps `..`. */
  static fromParts(parts: Lasting<Bytes[]>): GenericPath<Pinned<HeapBackend>> {
    const maxLen = maxJoinedLen(parts);
    return GenericPath.buildWith(new_ => {
      new_.editOrRetryOnHeap(maxLen, buf => {
        buf.pushAll(parts);
      });
    });
  }

  /** Without a trailing separator, unless it is a root. */
  static fromTopLevelDir(): GenericPath<Pinned<HeapBackend>> {
    return GenericPath.buildWith(new_ => {
      new_.tryPush(topLevelDir());
    });
  }

  /** Like Node's `path.join`. On Windows all three read roots as Win32 does, and write `C:` for a leading `c:`. */
  static join(parts: Lasting<Bytes[]>): GenericPath<Pinned<HeapBackend>> {
    return GenericPath.buildWith(new_ => {
      new_.tryJoin(parts);
    });
  }

  /** Like Node's `path.resolve`, but the result stays relative if no part is absolute. */
  static resolve(parts: Lasting<Bytes[]>): GenericPath<Pinned<HeapBackend>> {
    return GenericPath.buildWith(new_ => {
      new_.tryResolve(parts);
    });
  }

  /** Like Node's `path.relative`, against the top-level directory. Returns `to` if it is on another drive or share. */
  static relative(from: Bytes, to: Bytes): GenericPath<Pinned<HeapBackend>> {
    return GenericPath.buildWith(new_ => {
      new_.tryRelative(from, to);
    });
  }

  asSlice(this: Pinned<GenericPath<B>>): Bytes {
    "use inline";
    return zsliceFromRaw(this.backend.asPtr(), this.len);
  }

  asMutSlice(this: Pinned<GenericPath<B>>): Bytes {
    return this.backend.asUninitSliceMut().subarray(0, this.len);
  }

  /** See `dirname`. */
  dirname(this: Pinned<GenericPath<B>>): Bytes | null {
    "use inline";
    return dirname(this.asSlice());
  }

  /** See `basename`. */
  basename(this: Pinned<GenericPath<B>>): Bytes {
    "use inline";
    return PathStyleBasename(this.asSlice());
  }

  /** `Err` if the path does not fit a `PathBuffer`, or a `WPathBuffer`. For where no syscall is there to refuse it. */
  checkLen(this: Pinned<GenericPath<Pinned<HeapBackend>>>): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    if (this.len < u8PATHMAX()) return this.moved();
    throw new ThrownNameTooLong(true);
  }

  truncateHeapBackend(this: Pinned<GenericPath<B>>, len: usize): void {
    "use inline";
    if (len < this.len) {
      this.backend.asUninitSliceMut()[len] = u8NUL();
      this.len = len;
    }
  }

  truncate(this: Pinned<GenericPath<B>>, len: usize): void {
    "use inline";
    if (len < this.len) {
      this.backend.asUninitSliceMut()[len] = u8NUL();
      this.len = len;
    }
  }

  clear(this: Pinned<GenericPath<B>>): void {
    "use inline";
    this.truncateHeapBackend(0);
  }

  clear_2(this: Pinned<GenericPath<B>>): void {
    "use inline";
    this.truncate(0);
  }

  /** Replaces the path with a copy of `path`. */
  setHeapBackend(this: Pinned<GenericPath<B>>, path: Bytes): void {
    this.tryReplaceFrom(0, path);
    HeapBackend.output_3(true);
  }

  /** Replaces the path with a copy of `path`. */
  set(this: Pinned<GenericPath<B>>, path: Bytes): void {
    StackBackend.output(failureOf(() => this.tryReplaceFrom(0, path), ThrownNameTooLong));
  }

  /** Appends `text` as is, without a separator. */
  extendFromSlice(this: Pinned<GenericPath<B>>, text: Bytes): void {
    this.tryReplaceFrom(this.len, text);
    HeapBackend.output_3(true);
  }

  /** Appends `text` as is, without a separator. */
  extendFromSliceStackBackend(this: Pinned<GenericPath<B>>, text: Bytes): void {
    StackBackend.output(failureOf(() => this.tryReplaceFrom(this.len, text), ThrownNameTooLong));
  }

  /** Inserts `text` as is, without a separator. */
  prepend(this: Pinned<GenericPath<B>>, text: Bytes): void {
    this.edit(this.len + text.length, buf => {
      buf.splice([0, 0], text);
    });
    HeapBackend.output_3(true);
  }

  /** Backs `write!(path, ..)`. Adds no separator. Like `format!`, panics if a `Display` impl errors. */
  writeFmt(this: Pinned<GenericPath<Pinned<HeapBackend>>>, args: string): void {
    "use inline";
    this.tryWriteFmt(args);
    HeapBackend.output_3(true);
  }

  /** Appends a separator and `part`, trimming its outer separators and leading `./`. Keeps `..`, and an absolute `part` does not replace the path. */
  push(this: Pinned<GenericPath<B>>, part: Bytes): void {
    this.tryPush(part);
    HeapBackend.output_3(true);
  }

  /** `push` of the formatted text. */
  pushFmt(this: Pinned<GenericPath<Pinned<HeapBackend>>>, args: string): void {
    this.tryPushFmtInPlace(args);
    HeapBackend.output_3(true);
  }

  /** `push`, but `.` and `..` are resolved, and `..` stops where `part` starts. */
  pushInside(this: Pinned<GenericPath<B>>, part: Bytes): void {
    const maxLen = this.len + maxJoinedLen([part]);
    this.editOrRetryOnHeap(maxLen, buf => {
      buf.pushInside(part);
    });
    HeapBackend.output_3(true);
  }

  /** `push`, undone when the guard drops. */
  pushScoped(this: Pinned<GenericPath<Pinned<HeapBackend>>>, part: Bytes): ResetScope<Pinned<HeapBackend>> {
    const scope = pinned(this.save());
    let scopeLives = true;
    try {
      scope.path.tryPush(part);
      scopeLives = false;
      return HeapBackend.outputResetScope(scope);
    } finally {
      if (scopeLives) scope.drop();
    }
  }

  /** Truncates back to the current length when the guard drops. Only append through the guard. */
  save(this: Pinned<GenericPath<B>>): ResetScope<B> {
    return new ResetScope<B>(this, this.len);
  }

  /** Replaces the last component with a copy of `name`, or pushes `name` if there is none. */
  setBasename(this: Pinned<GenericPath<B>>, name: Bytes): void {
    const last = lastComponent(this.asSlice())[1];
    if (last[0] >= last[1]) {
      this.push(name);
      return;
    }
    this.tryReplaceFrom(last[0], name);
    HeapBackend.output_3(true);
  }

  /** `extension` includes the dot. No-op for a root, `.` or `..`. */
  setExtension(this: Pinned<GenericPath<B>>, extension: Bytes): void {
    const last = lastComponent(this.asSlice())[1];
    const name = this.asSlice().subarray(last[0], last[1]);
    if (startsWith(letters(".."), name)) {
      HeapBackend.output_3(true);
      return;
    }
    this.tryReplaceFrom(last[0] + stemLen(name), extension);
    HeapBackend.output_3(true);
  }

  /** No-op if the path is empty or already ends with a separator. */
  pushTrailingSepHeapBackend(this: Pinned<GenericPath<B>>): void {
    this.tryPushTrailingSep();
    HeapBackend.output_3(true);
  }

  /** No-op if the path is empty or already ends with a separator. */
  pushTrailingSep(this: Pinned<GenericPath<B>>): void {
    StackBackend.output(failureOf(() => this.tryPushTrailingSep(), ThrownNameTooLong));
  }

  /** Adds a trailing separator if `original` has one. For where `x/` must not mean the file `x` after `resolve`. */
  copyTrailingSepFrom(this: Pinned<GenericPath<B>>, original: Bytes): void {
    "use inline";
    if (!hasTrailingSep(original)) {
      HeapBackend.output_3(true);
      return;
    }
    this.pushTrailingSepHeapBackend();
  }

  /** `resolve` with `self` as the first part. */
  resolveInPlace(this: Pinned<GenericPath<B>>, parts: Lasting<Bytes[]>): void {
    this.tryResolve(parts);
    HeapBackend.output_3(true);
  }

  /** `resolve` with `self` as the first part. */
  resolveInPlaceStackBackend(this: Pinned<GenericPath<B>>, parts: Lasting<Bytes[]>): void {
    StackBackend.output(failureOf(() => this.tryResolveStackBackend(parts), ThrownNameTooLong));
  }

  /** Normalizes, drops a trailing separator, and lifts `MAX_PATH` with `\\?\` for `C:\a` or a share. Keeps `\\?\a` and `\\.\a`. No-op on POSIX. */
  makeLongPath(this: Pinned<GenericPath<B>>): void {
    this.addNamespacePrefix(LONG_PATH_PREFIX);
  }

  /** Normalizes for `ntdll`, which takes `\??\C:\a` or `\??\UNC\server\share\a`. A relative path gets no prefix. No-op on POSIX. */
  makeNtPath(this: Pinned<GenericPath<B>>): void {
    this.addNamespacePrefix(NT_PATH_PREFIX);
  }

  /** Strips `\\?\` or `\??\` if a drive or UNC spelling exists. Leaves `\\?\Volume{..}` alone. */
  stripNtPrefix(this: Pinned<GenericPath<B>>): void {
    if (Style.WIN32 && this.len > 0) {
      this.edit(this.len, buf => {
        buf.stripNtPrefix();
      });
    }
  }

  /** `resolve`, but keeps `..` on POSIX, which follows a link before it goes up. */
  static resolveAsOs(base: Bytes, path: Bytes): GenericPath<Pinned<HeapBackend>> {
    "use inline";
    if (!hasDotDot(path)) return GenericPath.resolve([base, path]);
    if (isAbsolute(path)) return GenericPath.fromU8(path);
    return GenericPath.fromParts([base, path]);
  }

  /** See `toPortable`. Later edits write this platform's separator again. */
  intoPortable(this: Pinned<GenericPath<Pinned<HeapBackend>>>): GenericPath<Pinned<HeapBackend>> {
    return this.moved();
  }

  /** On Windows `\a` becomes `C:\a`, with the drive or share of the process's working directory. */
  addCurrentDrive(this: Pinned<GenericPath<B>>): void {
    HeapBackend.output_3(true);
  }

  /** Reserves `maxLen` plus the NUL, then runs `f`, which must stay within it. */
  edit(this: Pinned<GenericPath<B>>, maxLen: usize, f: (a: Pinned<EditBuf>) => void): void {
    "use inline";
    if (maxLen >= this.backend.asUninitSliceMut().length) this.backend.grow(this.len, maxLen + 1);
    const buf = pinned(EditBuf.new(this.backend.asUninitSliceMut(), this.len));
    f(buf);
    this.len = buf.nulTerminate();
  }

  /** For an overestimated `maxLen`: if it does not fit, edits a heap copy and keeps the result if that fits. */
  editOrRetryOnHeap(this: Pinned<GenericPath<B>>, maxLen: usize, f: (a: Pinned<EditBuf>) => void): void {
    "use inline";
    this.edit(maxLen, f);
  }

  /** For an overestimated `maxLen`: if it does not fit, edits a heap copy and keeps the result if that fits. */
  editOrRetryOnHeapStackBackend(this: Pinned<GenericPath<B>>, maxLen: usize, f: (a: Pinned<EditBuf>) => void): void {
    "use inline";
    const result = failureOf(() => this.edit(maxLen, f), ThrownNameTooLong);
    if (!(result instanceof ThrownNameTooLong)) {
      const result2 = result as true | ThrownNameTooLong;
      if (result2 instanceof ThrownNameTooLong) throw result2;
      return;
    }
    const edited = pinned(editOnHeap(this.asSlice(), maxLen, f));
    this.tryReplaceFrom(0, edited.asSlice());
  }

  tryReplaceFromU16(this: Pinned<GenericPath<B>>, start: usize, text: Lasting<u16[]>): void {
    "use inline";
    const maxLen = start + maxLenFor(text, u16Units);
    const replace = (buf: Pinned<EditBuf>): void => {
      buf.truncate(start);
      buf.extendFromSlice(text, u16Units);
    };
    this.editOrRetryOnHeap(maxLen, replace);
  }

  tryReplaceFrom(this: Pinned<GenericPath<B>>, start: usize, text: Bytes): void {
    "use inline";
    const maxLen = start + maxLenFor(text, u8Units);
    const replace = (buf: Pinned<EditBuf>): void => {
      buf.truncate(start);
      buf.extendFromSlice(text, u8Units);
    };
    this.edit(maxLen, replace);
  }

  tryPush(this: Pinned<GenericPath<B>>, part: Bytes): void {
    "use inline";
    const part2 = TrimmedPart.new(this.asSlice(), part);
    const maxLen = this.len + part2.maxLen();
    if (!Style.WIN32) {
      this.edit(maxLen, buf => {
        buf.push(part2);
      });
      return;
    }
    this.editOrRetryOnHeap(maxLen, buf => {
      buf.push(part2);
    });
  }

  tryPushTrailingSep(this: Pinned<GenericPath<B>>): void {
    "use inline";
    if (this.len === 0 || hasTrailingSep(this.asSlice())) return;
    this.edit(this.len + 1, buf => {
      buf.pushTrailingSep();
    });
  }

  tryPushFmtInPlace(this: Pinned<GenericPath<Pinned<HeapBackend>>>, args: string): void {
    "use inline";
    const oldLen = this.len;
    this.tryPushTrailingSep();
    const start = this.len;
    this.tryWriteFmt(args);
    let maxLen: usize = this.len;
    if (Style.WIN32) maxLen += NORMALIZE_OVERHEAD;
    this.editOrRetryOnHeap(maxLen, buf => {
      buf.trimAppendedPart(oldLen, start);
    });
  }

  tryWriteFmt(this: Pinned<GenericPath<Pinned<HeapBackend>>>, args: string): void {
    "use inline";
    const writer: Gc<Ref<Pinned<Writer>>> = new Ref<Pinned<Writer>>(new Writer(this, true));
    const formatted: true | null = new WriterAsWrite_2(writer.value).writeStr(args);
  }

  tryJoin(this: Pinned<GenericPath<B>>, parts: Lasting<Bytes[]>): void {
    "use inline";
    const maxLen = this.len + maxJoinedLen(parts);
    this.editOrRetryOnHeap(maxLen, buf => {
      buf.join(parts);
    });
  }

  tryResolve(this: Pinned<GenericPath<B>>, parts: Lasting<Bytes[]>): void {
    "use inline";
    const index = lastAbsolutePosixPart(parts);
    let keptLen: usize;
    let parts2: Lasting<Bytes[]>;
    if (index !== null) {
      keptLen = 0;
      parts2 = subarray(parts, index);
    } else {
      keptLen = this.len;
      parts2 = parts;
    }
    const keptLen2 = keptLen;
    const parts22 = parts2;
    const maxLen = keptLen2 + maxJoinedLen(parts22);
    this.editOrRetryOnHeap(maxLen, buf => {
      buf.truncate(keptLen2);
      buf.resolve(parts22);
    });
  }

  tryResolveStackBackend(this: Pinned<GenericPath<B>>, parts: Lasting<Bytes[]>): void {
    "use inline";
    const index = lastAbsolutePosixPart(parts);
    let keptLen: usize;
    let parts2: Lasting<Bytes[]>;
    if (index !== null) {
      keptLen = 0;
      parts2 = subarray(parts, index);
    } else {
      keptLen = this.len;
      parts2 = parts;
    }
    const keptLen2 = keptLen;
    const parts22 = parts2;
    const maxLen = keptLen2 + maxJoinedLen(parts22);
    this.editOrRetryOnHeapStackBackend(maxLen, buf => {
      buf.truncate(keptLen2);
      buf.resolve(parts22);
    });
  }

  /** `self` is empty. */
  tryRelative(this: Pinned<GenericPath<B>>, from: Bytes, to: Bytes): void {
    "use inline";
    const from2 = Resolved.tryBorrow(from);
    if (from2 !== null) {
      const to2 = Resolved.tryBorrow(to);
      if (to2 !== null) {
        const relative = Relative.new(from2, to2);
        const maxLen = relative.maxLen();
        this.editOrRetryOnHeap(maxLen, buf => {
          buf.writeRelative(relative);
        });
        return;
      }
    }
    const [from3, to2]: [Unresolved, Unresolved] = Unresolved.pair(from, to);
    this.editOrRetryOnHeap(maxRelativeLen(from3, to2), buf => {
      buf.resolveAndWriteRelative(from3, to2);
    });
  }

  addNamespacePrefix(this: Pinned<GenericPath<B>>, prefix: Bytes): void {
    "use inline";
    if (!Style.WIN32 || this.len === 0) {
      HeapBackend.output_3(true);
      return;
    }
    const maxLen = this.len + NAMESPACE_OVERHEAD;
    this.editOrRetryOnHeap(maxLen, buf => {
      buf.addNamespacePrefix(prefix);
    });
    HeapBackend.output_3(true);
  }
}

class Writer implements Value {
  constructor(
    public path: Pinned<GenericPath<Pinned<HeapBackend>>>,
    public result: true,
  ) {}

  writeStr(this: Pinned<Writer>, text: string): true | null {
    this.path.tryReplaceFrom(this.path.len, bytesNear(text));
    return true;
  }
}

function editOnHeap(path: Bytes, maxLen: usize, f: (a: Pinned<EditBuf>) => void): GenericPath<Pinned<HeapBackend>> {
  "use cold";
  const copy_ = pinned(GenericPath.fromU8(path));
  copy_.edit(maxLen, f);
  return copy_.moved();
}

/** See `GenericPath.save`. */
export class ResetScope<
  B extends { asPtr(): Bytes | null; asUninitSliceMut(): Bytes; grow(len: usize, capacity: usize): void },
> implements Value {
  constructor(
    public path: Pinned<GenericPath<B>>,
    readonly len: usize,
  ) {}

  moved(): ResetScope<B> {
    return new ResetScope<B>(this.path, this.len);
  }

  drop(this: Pinned<ResetScope<B>>): void {
    "use inline";
    this.path.truncateHeapBackend(this.len);
  }

  [Symbol.dispose](this: Pinned<ResetScope<B>>): void {
    "use inline";
    this.drop();
  }

  drop_2(this: Pinned<ResetScope<B>>): void {
    "use inline";
    this.path.truncate(this.len);
  }
}
