"use on demand";
import { Buf, concat, trimAscii, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isAsciiDigit, isSame, isText, kept, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { Ref, caught, failureOf, unreachable } from "../../../rust/core.ts";
import { displayed } from "../../../rust/formatting.ts";
import { asUtf8 } from "../../../rust/highway.ts";
import { ThrownUsize, allFrom, positionFrom } from "../../../rust/lists.ts";
import { type Aim, ToRef, aim, aimed } from "../../../rust/pointers.ts";
import { Vec, partitionPoint, pinned, roomy, searchBy, vecOf } from "../../../rust/vec.ts";
import { ch, i64, letters, u64 } from "dough";
import type { Binary, EString, Index } from "../../ast/e.ts";
import { DataKind as AstExprDataKind, getValueOfData_5, getValueOfData_6, getValueOfData_7 } from "../../ast/expr.ts";
import { Log, Source, refEql, refIsEmpty } from "../../ast/index.ts";
import { T } from "../../ast/lexer-tables.ts";
import { Loader } from "../../ast/loader.ts";
import { storeRefAsPtr } from "../../ast/nodes.ts";
import { Code, Level } from "../../ast/op.ts";
import type { SExpr } from "../../ast/s.ts";
import { DataKind as AstStmtDataKind, getValueOfData_3 } from "../../ast/stmt.ts";
import { SEP } from "../../bun-alloc/index.ts";
import { isCi } from "../../bun-core/ci-info.ts";
import { ThrownErrorError } from "../../bun-core/error.ts";
import { intAsBytes_Usize } from "../../bun-core/fmt.ts";
import { replaceChar } from "../../bun-core/index.ts";
import {
  Encoding,
  type QuoteEscapeFormat,
  QuoteEscapeFormatFlags,
  contains,
  containsChar,
  formatEscapes,
  immutableLastIndexOfChar,
  immutableStartsWith,
  indexOf,
  indexOfAny,
  indexOfCharUsize,
  lastIndexOf,
} from "../../bun-core/string/immutable.ts";
import { writePreQuotedString } from "../../bun-core/string/index.ts";
import { type Fd, fdCwd, vecWriteAll, zStrFromSliceWithNul } from "../../bun-core/util.ts";
import { ArrayHashMap, AutoContext, StringArrayHashMap, StringHashMap, mapEntryOrInsertWith } from "../../collections/array-hash-map.ts";
import { sortSliceBy, sortSliceUnstableBy } from "../../collections/index-sort.ts";
import { atomEq, u32Hash } from "../../common/answers.ts";
import { OfBytes3 } from "../../common/manuals.ts";
import { SystemErrno } from "../../errno/linux-errno.ts";
import { ResultKind } from "../../js-parser/index.ts";
import { Lexer } from "../../js-parser/lexer.ts";
import { init } from "../../js-parser/p.ts";
import { Options, Parser } from "../../js-parser/parse/parse-entry.ts";
import { naturalCompare } from "../../lint/utils/text.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../../model/alloc/borrow.ts";
import type { Rc } from "../../model/alloc/rcs/rc.ts";
import { errorWriter } from "../../model/core/output.ts";
import { virtualMachineGet } from "../../model/jsc/virtual-machine.ts";
import { ancestors, basename, dirnameOrRoot } from "../../paths/index.ts";
import { GenericPath } from "../../paths/path.ts";
import type { HeapBackend } from "../../paths/path-backend.ts";
import { fromPortable } from "../../paths/portable.ts";
import { cellWithTaken } from "../../ptr/index.ts";
import {
  ErrorKind,
  type RuntimeErrorError,
  ThrownRuntimeErrorError,
  errorFromErrorError,
  viaJsParserError,
  viaJsParserLexerError,
  viaSysError,
} from "../error.ts";
import {
  type BunTest,
  type EntryId,
  SCOPE_ID_ROOT,
  TestScheduleEntryKind,
  entryIdCmp,
  refDataValueEntry,
  refDataValueSequence,
} from "./bun-test.ts";
import { DiffFormatter } from "./diff-format.ts";
import { Result as TestRunnerExecutionResult } from "./execution.ts";
import type { Expect } from "./expect.ts";
import { fullTestName } from "./expect/get-state.ts";
import type { File as TestRunnerJestFile } from "./jest.ts";
import { type SysErrorError, ThrownSysErrorError } from "../../sys/error.ts";
import { File as SysFileFile } from "../../sys/file.ts";
import { CREAT, RDWR, TAG_mkdir, TAG_open, TRUNC, WRONLY, ftruncate, mkdir, open, unlink } from "../../sys/index.ts";

const JEST_SNAPSHOT_V1: Bytes = letters("// Jest Snapshot v1, https://jestjs.io/docs/snapshot-testing\n");

const VITEST_SNAPSHOT_V1: Bytes = letters("// Vitest Snapshot v1, https://vitest.dev/guide/snapshot.html\n");

/** Which tool wrote the snapshot file, going by its header line. Bun keeps writing the file in that format. */
export const enum Format {
  Bun,
  Jest,
  Vitest,
}

function formatOfFile(contents: Bytes): Format {
  const firstLine = contents.subarray(0, indexOfCharUsize(contents, 10) ?? contents.length);
  if (startsWithText(firstLine, "// Vitest Snapshot v")) return Format.Vitest;
  if (startsWithText(firstLine, "// Jest Snapshot v") && !contains(firstLine, letters("//bun.sh/"))) return Format.Jest;
  return Format.Bun;
}

function formatHeader(self: Format): Bytes {
  "use inline";
  switch (self) {
    case Format.Bun:
      return letters("// Bun Snapshot v1, https://bun.sh/docs/test/snapshots\n");
    case Format.Jest:
      return JEST_SNAPSHOT_V1;
    default:
      return VITEST_SNAPSHOT_V1;
  }
}

function formatNameSeparator(self: Format): Bytes {
  "use inline";
  if (self === Format.Vitest) return letters(" > ");
  return letters(" ");
}

function formatHintSeparator(self: Format): Bytes {
  "use inline";
  if (self === Format.Vitest) return letters(" > ");
  return letters(": ");
}

export function formatIsPrettyFormat(self: Format): boolean {
  return self !== Format.Bun;
}

export function formatMatches(self: Format, saved: Bytes, received: Bytes): boolean {
  "use inline";
  if (self === Format.Vitest) return isSame(trimAscii(saved), trimAscii(received));
  return isSame(saved, received);
}

export class Entry implements Value {
  constructor(
    public value: Bytes,
    public checked: boolean,
    /** Its test was skipped or failed, so `removeObsolete` keeps it even if unchecked. */
    public stays: boolean,
  ) {}
}

export const enum OutcomeKind {
  Passed,
  Written,
  /** Not counted yet: the caller bumps `passed` or `failed`. */
  Mismatch,
}
export type Outcome =
  | { readonly kind: OutcomeKind.Passed }
  | { readonly kind: OutcomeKind.Written }
  | { readonly kind: OutcomeKind.Mismatch; readonly saved: Bytes };

export const enum FileOutcomeKind {
  Passed,
  Written,
  Mismatch,
  IsSnapshotFile,
  NotAllowedInCI,
  NoTest,
  Failed,
}
export type FileOutcome =
  | { readonly kind: FileOutcomeKind.Passed }
  | { readonly kind: FileOutcomeKind.Written }
  | { readonly kind: FileOutcomeKind.Mismatch; readonly saved: Bytes }
  | { readonly kind: FileOutcomeKind.IsSnapshotFile }
  | { readonly kind: FileOutcomeKind.NotAllowedInCI }
  | { readonly kind: FileOutcomeKind.NoTest; readonly value: RuntimeErrorError }
  | { readonly kind: FileOutcomeKind.Failed; readonly value: Pinned<SysErrorError> };

export class Snapshots implements Value {
  constructor(
    readonly updateSnapshots: boolean,
    public total: usize,
    public added: usize,
    public passed: usize,
    public failed: usize,
    /** The file's text. Kept only for Bun's format, where new entries are appended to it. */
    readonly fileBuf: Inline<Pinned<Buf>>,
    readonly values: Inline<Pinned<StringArrayHashMap<Pinned<Entry>>>>,
    readonly counts: Inline<Pinned<StringHashMap<usize, Vec<usize>, typeof OfBytes3>>>,
    public _currentFile: Pinned<File> | null,
    /** Directory whose `__snapshots__/` was last created (or found existing). */
    public snapshotDirPath: Bytes | null,
    readonly inlineSnapshotsToWrite: Inline<Pinned<ArrayHashMap<u32, Pinned<InlineSnapshotsOfFile>>>>,
    public lastErrorSnapshotName: Bytes | null,
  ) {}

  moved(): Snapshots {
    return new Snapshots(
      this.updateSnapshots,
      this.total,
      this.added,
      this.passed,
      this.failed,
      this.fileBuf.moved(),
      this.values.moved(),
      this.counts.moved(),
      this._currentFile,
      this.snapshotDirPath,
      this.inlineSnapshotsToWrite.moved(),
      this.lastErrorSnapshotName,
    );
  }

  static init(updateSnapshots: boolean): Pinned<Snapshots> {
    return new Snapshots(
      updateSnapshots,
      /* total */ 0,
      /* added */ 0,
      /* passed */ 0,
      /* failed */ 0,
      new Buf(),
      /* values */ StringArrayHashMap.default2<Pinned<Entry>>(),
      /* counts */ StringHashMap.new(OfBytes3),
      /* _currentFile */ null,
      /* snapshotDirPath */ null,
      /* inlineSnapshotsToWrite */ ArrayHashMap.new<u32, Pinned<InlineSnapshotsOfFile>, AutoContext, typeof AutoContext>(AutoContext),
      /* lastErrorSnapshotName */ null,
    );
  }

  undoCounts(this: Pinned<Snapshots>, names: Lasting<Bytes[]>): void {
    for (const name of names) {
      const i = this.counts.inner.placeOf(name);
      if (i !== null) this.counts.inner.values.room[i] = Math.max(this.counts.inner.values.room[i] - 1, 0);
    }
  }

  addCount(this: Pinned<Snapshots>, expect: Expect, format: Format, hint: Bytes): [Pinned<Buf>, usize] {
    this.total++;
    const snapshotName = pinned(Snapshots.nameOf(expect, format, hint));
    // bun_collections::StringHashMap::get_or_put can't hand out `keyPtr`, so return the
    // owned `snapshotName` (same bytes as the interned key) instead.
    const gop = this.counts.getOrPutUsize(snapshotName.bytes());
    if (gop.foundExisting) {
      const to = gop.valuePtr;
      aim<usize>(to, aimed<usize>(to) + 1);
    } else {
      aim<usize>(gop.valuePtr, 1);
    }
    const count = aimed<usize>(gop.valuePtr);
    const parent = expect.parent;
    if (parent !== null) {
      const buntest = parent.value.bunTest();
      if (buntest !== null) {
        using buntest2: Pinned<Rc<BunTest, BunTest>> = buntest;
        const sequence = refDataValueSequence(parent.value.phase, buntest.it.value);
        if (sequence !== null) {
          if (sequence.remainingRetryCount > 0 || sequence.remainingRepeatCount > 0) {
            cellWithTaken(sequence.countedSnapshots, names => {
              names.push(kept(snapshotName.bytes()));
            });
          }
        }
      }
    }
    return [snapshotName, count];
  }

  static nameOf(expect: Expect, format: Format, hint: Bytes): Buf {
    const parent = expect.parent;
    if (parent === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.NoTest });
    const parentBuntest = parent.value.bunTest();
    if (parentBuntest === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.TestNotActive });
    using buntest: Pinned<Rc<BunTest, BunTest>> = parentBuntest;
    const active = refDataValueEntry(parent.value.phase, parentBuntest.it.value);
    if (active === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.SnapshotInConcurrentGroup });
    const executionSequence = refDataValueSequence(parent.value.phase, parentBuntest.it.value);
    const test = executionSequence !== null ? executionSequence.testEntry : null;
    const entry = parentBuntest.it.value.entryOf(test !== null && format !== Format.Bun ? test : active);
    const name = pinned(fullTestName(parentBuntest.it.value, entry, formatNameSeparator(format), format === Format.Jest));
    // Jest: `name && hint ? name + ": " + hint : name`
    if (hint.length !== 0 && !(format === Format.Jest && name.length === 0)) {
      name.add(formatHintSeparator(format));
      name.add(hint);
    }
    return Snapshots.escapeLineBreaks(format, name);
  }

  /** Jest's keys spell a line break as `\r` or `\n`. */
  static escapeLineBreaks(format: Format, name: Pinned<Buf>): Buf {
    if (format !== Format.Jest || indexOfAny(name.bytes(), letters("\r\n")) === null) return name.moved();
    let sum: Pinned<Buf> = new Buf(name.length + 8);
    for (const item of name.bytes()) {
      if (item === 13) sum.addShort(0x725cn, 2);
      else if (item === 10) sum.addShort(0x6e5cn, 2);
      else sum.push(item);
      sum = sum;
    }
    return sum.moved();
  }

  /** Loads the running test's snapshot file if it isn't the current one. Never creates it. */
  formatOf(this: Pinned<Snapshots>, expect: Expect): Format {
    const expectBuntest = expect.bunTest();
    if (expectBuntest === null) throw new ThrownRuntimeErrorError({ kind: ErrorKind.SnapshotFailed });
    using buntest: Pinned<Rc<BunTest, BunTest>> = expectBuntest;
    const testFile = expectBuntest.it.value.file;
    const file = this._currentFile;
    if (file !== null && file.testFile.id === testFile.id) return file.format;
    snapshotsWriteSnapshotFile(this);
    const self = snapshotFilePath(testFile);
    const path = self.asSlice();
    const result = caught((): Pinned<Buf> => SysFileFile.readFromFd(fdCwd(), path), ThrownSysErrorError);
    let contents: Pinned<Buf>;
    if (!(result instanceof ThrownSysErrorError)) {
      const contents2 = result;
      contents = contents2;
    } else {
      if (result instanceof ThrownSysErrorError && result.error.getErrno() === SystemErrno.ENOENT) contents = new Buf();
      else throw new ThrownRuntimeErrorError({ kind: ErrorKind.FailedToOpenSnapshotFile });
    }
    const format =
      contents.length !== 0 ? formatOfFile(contents.bytes()) : expect.isInVitestTest(expectBuntest.it.value) ? Format.Vitest : Format.Bun;
    if (contents.length === 0 || (this.updateSnapshots && format === Format.Bun)) {
      this.fileBuf.add(formatHeader(format));
    } else {
      this.fileBuf.become(contents);
      const result = failureOf(() => this.parseFile(path), ThrownRuntimeErrorError);
      if (result instanceof ThrownRuntimeErrorError) {
        this.fileBuf.become(new Buf());
        this.values.inner.clear();
        throw new ThrownRuntimeErrorError({ kind: ErrorKind.ParseError });
      }
    }
    if (format !== Format.Bun) this.fileBuf.become(new Buf());
    const mayHoldEntriesOfBun = format === Format.Bun || !this.keysAreSorted();
    const next = pinned(new File(testFile, format, /* file */ null, /* dirty */ false, mayHoldEntriesOfBun));
    const old = this._currentFile;
    if (old !== null) old.dropSelf();
    this._currentFile = next;
    return format;
  }

  keysAreSorted(this: Pinned<Snapshots>): boolean {
    const all = this.values.inner.getKeys();
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, all.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    return allFrom(from, end, i => naturalCompare(all[i - 1], all[i]) <= 0);
  }

  mayHoldEntriesOfBun(this: Pinned<Snapshots>): boolean {
    "use inline";
    const file = this._currentFile;
    return file !== null && file.mayHoldEntriesOfBun;
  }

  matchOrWrite(this: Pinned<Snapshots>, expect: Expect, received: Bytes, hint: Bytes): Outcome {
    const format = this.formatOf(expect);
    if (format === Format.Bun) this.openToAppend();
    const [key, counter]: [Pinned<Buf>, usize] = this.addCount(expect, format, hint);
    const counterStringBuf = zeros(32);
    const counter2 = intAsBytes_Usize(counterStringBuf, counter);
    key.push(ch(" "));
    key.add(counter2);
    // `--update-snapshots` doesn't read a file in Bun's format, so an entry that's already there is from this run.
    let writtenByEarlierAttempt: Bytes | null = null;
    let keyInFile: Pinned<Buf> | null = null;
    if (this.values.contains(key.bytes())) {
      keyInFile = key.clone();
    } else if (format !== Format.Bun && this.mayHoldEntriesOfBun()) {
      const keyOfBun = pinned(Snapshots.nameOf(expect, Format.Bun, hint));
      keyOfBun.push(ch(" "));
      keyOfBun.add(counter2);
      keyInFile = this.values.contains(keyOfBun.bytes()) ? keyOfBun : null;
    }
    done: {
      if (keyInFile !== null) {
        const entry = this.values.getMut(keyInFile.bytes());
        if (entry !== null) {
          entry.checked = true;
          const isToBeRenamed = this.updateSnapshots && !isSame(keyInFile.bytes(), key.bytes());
          if (formatMatches(format, entry.value, received) && !isToBeRenamed) {
            this.passed++;
            return { kind: OutcomeKind.Passed };
          }
          if (!this.updateSnapshots) return { kind: OutcomeKind.Mismatch, saved: kept(entry.value) };
          if (isToBeRenamed) this.values.swapRemove(keyInFile.bytes());
          else if (format === Format.Bun) writtenByEarlierAttempt = kept(entry.value);
          break done;
        }
      }
      if (isCi() && !this.updateSnapshots) {
        this.lastErrorSnapshotName = key.bytes();
        throw new ThrownRuntimeErrorError({ kind: ErrorKind.SnapshotCreationNotAllowedInCI });
      }
    }
    if (format === Format.Bun) {
      const escape = (text: Bytes): QuoteEscapeFormat => formatEscapes(text, new QuoteEscapeFormatFlags(ch("`"), false, Encoding.Utf8));
      const textOf2 = (value: Bytes): Pinned<Buf> => {
        return Buf.ofText(`\nexports[\`${displayed(escape(key.bytes()))}\`] = \`${displayed(escape(value))}\`;\n`);
      };
      const earlier: Pinned<Buf> | null = writtenByEarlierAttempt !== null ? textOf2(writtenByEarlierAttempt) : null;
      let x: [usize, usize] | null;
      if (earlier !== null) {
        const f = (text: Pinned<Buf>): [usize, usize] | null => {
          const lastIndex: usize | null = lastIndexOf(this.fileBuf.bytes(), text.bytes());
          if (lastIndex === null) return null;
          return [lastIndex, text.length];
        };
        x = f(earlier);
      } else {
        x = null;
      }
      if (x !== null) {
        const [at, len] = x;
        const buffer = textOf2(received);
        const all = pinned(new Buf());
        all.reserve(buffer.length);
        for (const item of buffer.bytes()) {
          all.push(item);
        }
        this.fileBuf.splice(at, at + len, all);
      } else {
        this.fileBuf.add(textOf2(received).bytes());
      }
    } else {
      const file: Pinned<File> | null = this._currentFile;
      if (file !== null && !file.dirty) {
        // `write_sorted` writes the file after the tests. If it can't be written, the test that adds to it fails.
        this.openToAppend();
        const file2 = this._currentFile;
        if (file2 !== null) {
          file2.dirty = true;
          const old = file2.file;
          if (old !== null) old.drop();
          file2.file = null;
        }
      }
    }
    if (writtenByEarlierAttempt === null) this.added++;
    this.values.insert(key.bytes(), new Entry(kept(received), true, false));
    return { kind: OutcomeKind.Written };
  }

  parseFile(this: Pinned<Snapshots>, snapshotFilePath: Bytes): void {
    const vm = virtualMachineGet();
    const opts = pinned(Options.init(vm.transpiler.options.jsx.clone(), Loader.Js));
    opts.features.noMacros = true;
    // Thread a per-call arena — js_parser is bump-allocated.
    const tempLog = Log.init();
    const source = pinned(Source.initPathString(snapshotFilePath, this.fileBuf.bytes()));
    const parser = viaJsParserError(() => Parser.init(opts, tempLog, source, vm.transpiler.options.define));
    const parseResult = viaJsParserError(() => parser.getParse());
    if (parseResult.kind !== ResultKind.Ast) {
      throw new ThrownRuntimeErrorError({ kind: ErrorKind.ParseError });
    }
    const ast = parseResult.value;
    if (refIsEmpty(ast.exportsRef)) return;
    const exportsRef = ast.exportsRef;
    // TODO: when common js transform changes, keep this updated or add flag to support this version
    for (const part of ast.parts.all()) {
      // `part.stmts` is an arena-owned `StoreSlice<Stmt>`; arena outlives this
      // loop and `ast` is owned here, so unique access is upheld.
      const stmts = part.stmts;
      for (let i = 0; i < stmts.length; i++) {
        if (stmts[i].data.kind === AstStmtDataKind.SExpr) {
          const sexpr = storeRefAsPtr<Pinned<SExpr>>(getValueOfData_3(stmts[i].data))!;
          if (sexpr.value.data.kind === AstExprDataKind.EBinary) {
            // deref `StoreRef` once to a plain `&mut E::Binary`
            // so the borrow checker can see `.left`/`.right` as disjoint
            // field projections (custom `DerefMut` blocks split-borrows
            // otherwise).
            const eBinary = storeRefAsPtr<Pinned<Binary>>(getValueOfData_5(sexpr.value.data))!;
            if (eBinary.op === Code.BinAssign) {
              if (eBinary.left.data.kind === AstExprDataKind.EIndex) {
                const data = storeRefAsPtr<Pinned<Index>>(getValueOfData_6(eBinary.left.data))!.target.data;
                const targetIsExports = data.kind === AstExprDataKind.EIdentifier && refEql(data.value, exportsRef);
                // split-borrow `index`/`target` so we can take
                // `&mut` on `index` (EString::slice needs &mut) while reading
                // `target` immutably.
                if (targetIsExports) {
                  const index = storeRefAsPtr<Pinned<Index>>(getValueOfData_6(eBinary.left.data))!;
                  if (index.index.data.kind === AstExprDataKind.EString) {
                    if (eBinary.right.data.kind === AstExprDataKind.EString) {
                      const key = storeRefAsPtr<Pinned<EString>>(getValueOfData_7(index.index.data))!.slice();
                      const value = storeRefAsPtr<Pinned<EString>>(getValueOfData_7(eBinary.right.data))!.slice();
                      this.values.insert(key, new Entry(kept(value), false, false));
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  /** With `--update-snapshots`, drops the entries no test asked for. Entries of skipped or failed tests stay. */
  removeObsolete(this: Pinned<Snapshots>, buntest: BunTest): void {
    const file = this._currentFile;
    if (!(file !== null && file.testFile.id === buntest.file.id)) return;
    const holds =
      !this.updateSnapshots ||
      file.format === Format.Bun ||
      this.values.inner.getValues<Pinned<Entry>, Vec<Pinned<Entry>>, Pinned<Entry>>().every(x => x.checked);
    if (holds) return;
    const all = buntest.execution.sequences();
    const done = pinned(new Vec<u32>());
    for (const item of all) {
      const result = item.result;
      if (!(result === TestRunnerExecutionResult.Pass || result === TestRunnerExecutionResult.Todo)) continue;
      const testEntry = item.testEntry;
      const entryId = testEntry !== null ? buntest.sequenceEntry(testEntry).entry : null;
      if (entryId === null) continue;
      done.push(entryId);
    }
    Snapshots.keepEntriesOfTests(this.values, file.format, buntest, done);
    file.dirty = true;
    this.values.inner.retain((given, entry) => entry.checked || entry.stays);
  }

  /** Sets `stays` on the entries of every test of `buntest` that isn't in `except`. */
  static keepEntriesOfTests(
    values: Pinned<StringArrayHashMap<Pinned<Entry>>>,
    format: Format,
    buntest: BunTest,
    except: Pinned<Vec<EntryId>>,
  ): void {
    sortSliceUnstableBy<EntryId>(except.all(), (a, b) => entryIdCmp(a, b));
    const names = pinned(StringArrayHashMap.default2<true>());
    const scopes = pinned(vecOf<u32>([SCOPE_ID_ROOT]));
    while (scopes.length > 0) {
      const scope = scopes.pop();
      cellWithTaken(buntest.scope(scope).entries, entries => {
        for (const entry of entries.all()) {
          if (entry.kind === TestScheduleEntryKind.Describe) {
            const describe = entry.value;
            scopes.push(describe);
          } else {
            const test = entry.value;
            if (searchBy(except.all(), x => entryIdCmp(x, test)) instanceof ThrownUsize) {
              const name = pinned(fullTestName(buntest, buntest.entry(test), formatNameSeparator(format), format === Format.Jest));
              names.insert_2(Snapshots.escapeLineBreaks(format, name).bytes(), true);
            }
          }
        }
      });
    }
    const separator = formatHintSeparator(format);
    const end = values.inner.len();
    for (let i = 0; i < end; i++) {
      // Keys look like `<test name>[<separator><hint>] <count>`.
      const key = values.inner.getKeys()[i];
      const end2 = immutableLastIndexOfChar(key, ch(" "));
      if (end2 === null) continue;
      if (end2 + 1 === key.length) continue;
      const from = end2 + 1;
      if (!allFrom(from, key.length, i2 => isAsciiDigit(key[i2]))) continue;
      const name = key.subarray(0, end2);
      let isOfATest = names.containsKey(name);
      let from2: usize = 0;
      for (;;) {
        const at = indexOf(name.subarray(from2), separator);
        if (!(at !== null && !isOfATest)) break;
        isOfATest = names.containsKey(name.subarray(0, from2 + at));
        from2 += at + 1;
      }
      values.inner.valuesMut()[i].stays = isOfATest;
    }
  }

  matchOrWriteFile(this: Pinned<Snapshots>, expect: Expect, path: Bytes, received: Bytes, hint: Bytes): FileOutcome {
    "use cold";
    const format = caught(() => this.formatOf(expect), ThrownRuntimeErrorError);
    if (format instanceof ThrownRuntimeErrorError) {
      const err = format.error;
      return { kind: FileOutcomeKind.NoTest, value: err };
    }
    const file = this._currentFile;
    if (file === null) {
      return { kind: FileOutcomeKind.NoTest, value: { kind: ErrorKind.NoTest } };
    }
    const testFile = file.testFile;
    // A test is shared with other machines, and so is what it appends to `__dirname` or to a directory above.
    const testDir = dirnameOrRoot(testFile.path);
    const iterator = pinned(ancestors(testDir));
    let dir: Bytes | null = null;
    for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
      if (startsWith(path, next)) {
        dir = next;
        break;
      }
    }
    const converted: Cow<Bytes, Pinned<Buf>> = dir !== null
      ? { kind: CowKind.Owned, value: pinned(concat(dir, cowDeref_U8s(replaceChar(path.subarray(dir.length), ch("\\"), SEP)))) }
      : fromPortable(path);
    const resolved = pinned(GenericPath.resolve([testDir, cowDeref_U8s(converted)]));
    resolved.copyTrailingSepFrom(path);
    const resolvedPath = resolved.asSlice();
    const self = snapshotFilePath(testFile);
    if (isSame(resolvedPath, self.asSlice())) {
      return { kind: FileOutcomeKind.IsSnapshotFile };
    }
    const result2 = caught((): Pinned<Buf> => SysFileFile.readFromFd(fdCwd(), resolvedPath), ThrownSysErrorError);
    let saved: Pinned<Buf> | null;
    if (!(result2 instanceof ThrownSysErrorError)) {
      saved = result2;
    } else {
      if (result2 instanceof ThrownSysErrorError && result2.error.getErrno() === SystemErrno.ENOENT) {
        saved = null;
      } else {
        if (!(result2 instanceof ThrownSysErrorError)) unreachable();
        const err = result2.error;
        return { kind: FileOutcomeKind.Failed, value: err.withPath(resolvedPath) };
      }
    }
    // Vitest counts a file snapshot among the test's snapshots too.
    const result3 = caught((): [Pinned<Buf>, usize] => this.addCount(expect, format, hint), ThrownRuntimeErrorError);
    if (result3 instanceof ThrownRuntimeErrorError) {
      const err = result3.error;
      return { kind: FileOutcomeKind.NoTest, value: err };
    }
    if (saved !== null) {
      let savedPinned = saved;
      if (contains(savedPinned.bytes(), letters("\r\n")) && !contains(received, letters("\r\n"))) {
        const all = pinned(new Buf());
        for (let item = 0; item < savedPinned.length; item++) {
          const byte = savedPinned.room[item];
          if (byte === 13) {
            const at = item + 1;
            if (!!(at < savedPinned.length && savedPinned.room[at] === 10)) continue;
          }
          all.push(byte);
        }
        savedPinned = all;
      }
      if (isSame(savedPinned.bytes(), received)) {
        this.passed++;
        return { kind: FileOutcomeKind.Passed };
      }
      if (!this.updateSnapshots) {
        this.failed++;
        return { kind: FileOutcomeKind.Mismatch, saved: savedPinned.bytes() };
      }
    } else if (saved === null && isCi() && !this.updateSnapshots) {
      return { kind: FileOutcomeKind.NotAllowedInCI };
    }
    const flags = WRONLY | CREAT | TRUNC;
    let result4: true | ThrownSysErrorError;
    try {
      const open = pinned(SysFileFile.makeOpen(resolvedPath, flags, 420));
      const f = (file: Pinned<SysFileFile>): void => {
        try {
          file.writeAll(received);
          return;
        } finally {
          file.drop();
        }
      };
      f(open);
      result4 = true;
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      result4 = e;
    }
    if (!(result4 instanceof ThrownSysErrorError)) {
      this.added++;
      return { kind: FileOutcomeKind.Written };
    }
    const err = result4.error;
    return { kind: FileOutcomeKind.Failed, value: err.withPath(resolvedPath) };
  }

  /** jest-snapshot's `saveSnapshotFile`. */
  writeSorted(this: Pinned<Snapshots>, file: Pinned<File>): void {
    "use cold";
    const self = snapshotFilePath(file.testFile);
    const path = self.asSlice();
    if (this.values.inner.isEmpty()) {
      const result = failureOf(() => unlink(path), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        if (err.getErrno() !== SystemErrno.ENOENT) {
          throw new ThrownRuntimeErrorError({ kind: ErrorKind.FailedToWriteSnapshotFile });
        }
      }
      return;
    }
    const keys = this.values.inner.getKeys();
    // Insertion sort: `natural_compare` may not be a total order, and `sort_by` can panic on one that isn't.
    const order = pinned(roomy<usize>(keys.length));
    // Unchecked entries may be an older Bun's. Stay unsorted so the next run still sets `may_hold_entries_of_bun`.
    const staysAsItIs =
      file.mayHoldEntriesOfBun && this.values.inner.getValues<Pinned<Entry>, Vec<Pinned<Entry>>, Pinned<Entry>>().some(x => !x.checked);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      order.insert(staysAsItIs ? i : partitionPoint(order.room, 0, order.length, other => naturalCompare(keys[other], key) <= 0), i);
    }
    const contents = pinned(Buf.of(formatHeader(file.format)));
    for (const item of order.all()) {
      contents.addText("\nexports[");
      writeBacktickString(contents, this.values.inner.getKeys()[item]);
      contents.addShort(0x203d205dn, 4);
      writeBacktickString(contents, this.values.inner.getValues<Pinned<Entry>, Vec<Pinned<Entry>>, Pinned<Entry>>()[item].value);
      contents.addShort(0xa3bn, 2);
    }
    try {
      const open = pinned(SysFileFile.makeOpen(path, WRONLY | CREAT | TRUNC, 420));
      const f = (file: Pinned<SysFileFile>): void => {
        try {
          file.writeAll(contents.bytes());
          return;
        } finally {
          file.drop();
        }
      };
      f(open);
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      throw new ThrownRuntimeErrorError({ kind: ErrorKind.FailedToWriteSnapshotFile });
    }
  }

  addInlineSnapshotToWrite(this: Pinned<Snapshots>, testFile: TestRunnerJestFile, value: Pinned<InlineSnapshotToWrite>): void {
    mapEntryOrInsertWith<u32, Pinned<InlineSnapshotsOfFile>>(
      this.inlineSnapshotsToWrite.entryAutoContext(testFile.id, u32Hash, atomEq),
      () => new InlineSnapshotsOfFile(testFile.path, new Vec<Pinned<InlineSnapshotToWrite>>()),
    ).snapshots.push(value);
  }

  openToAppend(this: Pinned<Snapshots>): void {
    // `bun_sys::Tag` is a newtype-struct with assoc consts (lowercase),
    // not an enum — match arms require structural-eq; use if-chain instead.
    try {
      this.tryOpenToAppend();
    } catch (e) {
      if (!(e instanceof ThrownSysErrorError)) throw e;
      const err = e.error;
      throw new ThrownRuntimeErrorError(
        err.syscall === TAG_mkdir
          ? { kind: ErrorKind.FailedToMakeSnapshotDirectory }
          : err.syscall === TAG_open
            ? { kind: ErrorKind.FailedToOpenSnapshotFile }
            : { kind: ErrorKind.SnapshotFailed },
      );
    }
  }

  tryOpenToAppend(this: Pinned<Snapshots>): void {
    const current = this._currentFile;
    if (!(current !== null && current.file === null)) return;
    const path = snapshotFilePath(current.testFile);
    const dirPath = dirnameOrRoot(current.testFile.path);
    const snapshotDirPath = this.snapshotDirPath;
    if (!(snapshotDirPath !== null && isSame(dirPath, snapshotDirPath))) {
      let result: true | ThrownSysErrorError;
      try {
        const self = pinned(GenericPath.fromU8(dirnameOrRoot(path.asSlice())));
        mkdir(self.asSlice(), 0x1ff);
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        if (err.getErrno() !== SystemErrno.EEXIST) throw new ThrownSysErrorError(err);
      }
      this.snapshotDirPath = dirPath;
    }
    // Not O_TRUNC: a run that exits before `write_snapshot_file` must leave the old contents.
    const flags = CREAT | RDWR;
    const fd = open(path.asSlice(), flags, 420);
    const next = pinned(SysFileFile.fromFd(fd));
    current.file = next;
  }
}

class InlineSnapshotsOfFile implements Value {
  constructor(
    public path: Bytes,
    readonly snapshots: Inline<Pinned<Vec<Pinned<InlineSnapshotToWrite>>>>,
  ) {}
}

export class InlineSnapshotToWrite implements Value {
  constructor(
    public line: u64,
    readonly col: u64,
    /** owned (was: owned by Snapshots.allocator) */
    readonly value: Bytes,
    readonly hasMatchers: boolean,
    readonly isAdded: boolean,
    /** static lifetime */
    readonly kind: Bytes,
    /** owned (was: owned by Snapshots.allocator) */
    readonly startIndent: Bytes | null,
    /** owned (was: owned by Snapshots.allocator) */
    readonly endIndent: Bytes | null,
    readonly isInVitestTest: boolean,
  ) {}

  static lessThanFn(a: Pinned<InlineSnapshotToWrite>, b: Pinned<InlineSnapshotToWrite>): boolean {
    "use inline";
    if (a.line < b.line) return true;
    if (a.line > b.line) return false;
    if (a.col < b.col) return true;
    return false;
  }
}

class ReportedLog implements Value {
  unused: u8 = 0;

  constructor(
    readonly log: Log,
    readonly success: Aim<boolean>,
  ) {}

  drop(this: Pinned<ReportedLog>): void {
    "use inline";
    if (this.log.errors > 0) {
      this.log.print(errorWriter());
      aim<boolean>(this.success, false);
    }
  }

  [Symbol.dispose](this: Pinned<ReportedLog>): void {
    "use inline";
    this.drop();
  }
}

class File implements Value {
  constructor(
    readonly testFile: TestRunnerJestFile,
    readonly format: Format,
    public file: Pinned<SysFileFile> | null,
    public dirty: boolean,
    /**
     * Older versions of Bun appended entries in their own format to Jest's and Vitest's files.
     * Jest and Vitest keep their files sorted, so a file whose keys are in order has none.
     */
    readonly mayHoldEntriesOfBun: boolean,
  ) {}

  dropSelf(this: Pinned<File>): void {
    const file = this.file;
    if (file !== null) file.drop();
  }
}

function snapshotFilePath(testFile: TestRunnerJestFile): Pinned<GenericPath<Pinned<HeapBackend>>> {
  "use inline";
  const path = pinned(GenericPath.fromU8(testFile.path));
  path.setBasename(letters("__snapshots__"));
  path.push(basename(testFile.path));
  path.extendFromSlice(letters(".snap"));
  return path;
}

/** jest-snapshot's `printBacktickString`. */
function writeBacktickString(out: Pinned<Buf>, text: Bytes): void {
  out.push(ch("`"));
  let rest: Bytes = text;
  for (;;) {
    const i = indexOfAny(rest, letters("`\\$"));
    if (i === null) break;
    out.add(rest.subarray(0, i));
    let restCh = rest[i] !== ch("$");
    if (!restCh) {
      const at = i + 1;
      restCh = at < rest.length && rest[at] === ch("{");
    }
    if (restCh) out.push(ch("\\"));
    out.push(rest[i]);
    rest = rest.subarray(i + 1);
  }
  out.add(rest);
  out.push(ch("`"));
}

/**
 * Reset per-run snapshot counters to 0. Keys stay owned by the map until
 * `writeSnapshotFile` tears them down on file switch.
 */
export function snapshotsResetCounts(self: Pinned<Snapshots>): void {
  const iterator = pinned(self.counts.inner.valuesMut());
  for (let next = iterator.next(); next !== null; next = iterator.next()) aim<usize>(next, 0);
}

export function snapshotsWriteSnapshotFile(self: Pinned<Snapshots>): void {
  const file = self._currentFile;
  self._currentFile = null;
  if (file !== null) {
    const file2 = file;
    let oldPartLives = true;
    try {
      let result: true | ThrownRuntimeErrorError;
      if (file.dirty) {
        const result2 = failureOf(() => self.writeSorted(file), ThrownRuntimeErrorError);
        result = result2;
      } else {
        result = true;
      }
      const file2 = file.file;
      if (file2 !== null) {
        oldPartLives = false;
        let file2Lives = true;
        try {
          try {
            file2.writeAll(self.fileBuf.bytes());
            ftruncate(file2.handle, i64(self.fileBuf.length));
          } catch (e) {
            if (!(e instanceof ThrownSysErrorError)) throw e;
            throw new ThrownRuntimeErrorError({ kind: ErrorKind.FailedToWriteSnapshotFile });
          }
        } finally {
          if (file2Lives) file2.drop();
        }
      }
      self.fileBuf.length = 0;
      self.values.inner.clear();
      self.counts.inner.clear();
      if (result instanceof ThrownRuntimeErrorError) throw result;
    } finally {
      if (oldPartLives) {
        if (file2.file !== null) file2.file.drop();
      }
    }
  }
}

export function snapshotsWriteInlineSnapshots(self: Pinned<Snapshots>): boolean {
  const success: Gc<Ref<boolean>> = new Ref<boolean>(true);
  const vm = virtualMachineGet();
  // The arena is reset() inside the loop, bulk-freeing per-iteration scratch.
  for (const item of self.inlineSnapshotsToWrite.valuesMut()) {
    const ilsInfo = item.snapshots;
    using log = pinned(new ReportedLog(Log.init(), new ToRef<boolean>(success)));
    // 1. sort ils_info by row, col
    sortSliceBy(ilsInfo.all(), (a, b) => {
      if (InlineSnapshotToWrite.lessThanFn(a, b)) return -1;
      if (InlineSnapshotToWrite.lessThanFn(b, a)) return 1;
      return 0;
    });
    // 2. load file text
    const v = pinned(Buf.of(item.path));
    v.push(0);
    const testFilename = v.bytes();
    const testFilenameZ = zStrFromSliceWithNul(testFilename);
    const result = caught(() => open(testFilenameZ, RDWR, 420), ThrownSysErrorError);
    if (result instanceof ThrownSysErrorError) {
      const e = result.error;
      log.log.addErrorFmt(
        pinned(Source.initEmptyFile(testFilenameZ)),
        0,
        `Failed to update inline snapshot: Failed to open file: ${asUtf8(e.getName())}`,
      );
      continue;
    }
    const r = result;
    const fd: Fd = r;
    const file = pinned(SysFileFile.fromFd(fd));
    try {
      const fileText: Pinned<Buf> = viaSysError(() => file.readToEnd());
      const source = pinned(Source.initPathString(testFilenameZ, fileText.bytes()));
      const resultText = pinned(new Buf());
      // 3. start looping, finding bytes from line/col
      let uncommittedSegmentEnd: usize = 0;
      let lastByte: usize = 0;
      let lastLine: u64 = 1n;
      let lastCol: u64 = 1n;
      let lastValue = NOTHING;
      for (const ils of ilsInfo.all()) {
        if (ils.line === lastLine && ils.col === lastCol) {
          if (!isSame(ils.value, lastValue)) {
            log.log.addErrorFmt(
              source,
              uncommittedSegmentEnd,
              `Failed to update inline snapshot: Multiple inline snapshots on the same line must all have the same value:\n${displayed(DiffFormatter.fromStrings(ils.value, lastValue, false))}`,
            );
          }
          continue;
        }
        // c_ulong is u32 on Windows (LLP64); widen explicitly.
        const byteOffsetAdd = Source.lineColToByteOffset(
          fileText.room.subarray(lastByte, fileText.length),
          lastLine,
          lastCol,
          ils.line,
          ils.col,
        );
        if (byteOffsetAdd === null) {
          log.log.addErrorFmt(source, uncommittedSegmentEnd, `Failed to update inline snapshot: Ln ${ils.line}, Col ${ils.col} not found`);
          continue;
        }
        // found
        lastByte += byteOffsetAdd;
        lastLine = ils.line;
        lastCol = ils.col;
        lastValue = ils.value;
        let nextStart: usize = lastByte;
        const fnName = ils.kind;
        if (!immutableStartsWith(fileText.room.subarray(nextStart, fileText.length), fnName)) {
          log.log.addErrorFmt(source, nextStart, `Failed to update inline snapshot: Could not find '${asUtf8(fnName)}' here`);
          continue;
        }
        nextStart += fnName.length;
        // `Lexer.initWithoutReading` and `TSXParser.init` both need the same
        // `Log`, but Rust forbids two live `&'a mut Log`;
        // derive a raw pointer so borrowck doesn't track the lexer/parser borrow,
        // matching the pattern in `js_parser::Parser.init`. The unique `&mut`
        // logically lives inside `parser.lexer`; `log.addErrorFmt` calls below
        // reborrow between parser uses.
        const logPtr: Log | null = log.log;
        const lexer = pinned(Lexer.initWithoutReading(logPtr, source));
        if (nextStart > 0) {
          // equivalent to lexer.consumeRemainderBytes(next_start)
          lexer.current += nextStart - (lexer.current - lexer.end);
          lexer.step();
        }
        viaJsParserLexerError(() => lexer.next());
        // `ParserOptions` isn't `Clone`; rebuild per-iteration.
        const opts = pinned(Options.init(vm.transpiler.options.jsx.clone(), Loader.Js));
        const parser = init(logPtr, source, vm.transpiler.options.define, lexer, opts, true, false);
        viaJsParserLexerError(() => parser.lexer.expect(T.TOpenParen));
        const afterOpenParenLoc = parser.lexer.loc();
        let x: [i32, i32, boolean];
        if (parser.lexer.token === T.TCloseParen) {
          // zero args
          if (ils.hasMatchers) {
            log.log.addErrorFmt(
              source,
              parser.lexer.loc(),
              "Failed to update inline snapshot: Snapshot has matchers and yet has no arguments",
            );
            continue;
          }
          const closeParenLoc = parser.lexer.loc();
          viaJsParserLexerError(() => parser.lexer.expect(T.TCloseParen));
          x = [afterOpenParenLoc, closeParenLoc, false];
        } else {
          if ((parser.lexer.token as T) === T.TDotDotDot) {
            log.log.addErrorFmt(source, parser.lexer.loc(), "Failed to update inline snapshot: Spread is not allowed");
            continue;
          }
          const beforeExprLoc = parser.lexer.loc();
          const expr1 = viaJsParserError(() => parser.parseExpr(Level.Comma));
          const afterExprLoc = parser.lexer.loc();
          let isOneArg: boolean = false;
          if ((parser.lexer.token as T) === T.TComma) {
            viaJsParserLexerError(() => parser.lexer.expect(T.TComma));
            if ((parser.lexer.token as T) === T.TCloseParen) isOneArg = true;
          } else {
            isOneArg = true;
          }
          const afterCommaLoc = parser.lexer.loc();
          if (isOneArg) {
            viaJsParserLexerError(() => parser.lexer.expect(T.TCloseParen));
            if (ils.hasMatchers) {
              x = [afterExprLoc, afterCommaLoc, true];
            } else {
              if (expr1.data.kind !== AstExprDataKind.EString) {
                log.log.addErrorFmt(source, expr1.loc, "Failed to update inline snapshot: Argument must be a string literal");
                continue;
              }
              x = [beforeExprLoc, afterExprLoc, false];
            }
          } else {
            if ((parser.lexer.token as T) === T.TDotDotDot) {
              log.log.addErrorFmt(source, parser.lexer.loc(), "Failed to update inline snapshot: Spread is not allowed");
              continue;
            }
            const beforeExpr2Loc = parser.lexer.loc();
            const expr2 = viaJsParserError(() => parser.parseExpr(Level.Comma));
            const afterExpr2Loc = parser.lexer.loc();
            if (!ils.hasMatchers) {
              log.log.addErrorFmt(
                source,
                parser.lexer.loc(),
                "Failed to update inline snapshot: Snapshot does not have matchers and yet has two arguments",
              );
              continue;
            }
            if (expr2.data.kind !== AstExprDataKind.EString) {
              log.log.addErrorFmt(source, expr2.loc, "Failed to update inline snapshot: Argument must be a string literal");
              continue;
            }
            if ((parser.lexer.token as T) === T.TComma) viaJsParserLexerError(() => parser.lexer.expect(T.TComma));
            if ((parser.lexer.token as T) !== T.TCloseParen) {
              log.log.addErrorFmt(source, parser.lexer.loc(), "Failed to update inline snapshot: Snapshot expects at most two arguments");
              continue;
            }
            viaJsParserLexerError(() => parser.lexer.expect(T.TCloseParen));
            x = [beforeExpr2Loc, afterExpr2Loc, false];
          }
        }
        const [finalStart, finalEnd, needsPreComma] = x;
        const finalStartUsize = finalStart >= 0 ? finalStart : 0;
        const finalEndUsize = finalEnd >= 0 ? finalEnd : 0;
        if (finalEndUsize < finalStartUsize || finalStartUsize < uncommittedSegmentEnd) {
          log.log.addErrorFmt(source, finalStart, "Failed to update inline snapshot: Did not advance.");
          continue;
        }
        resultText.add(fileText.room.subarray(uncommittedSegmentEnd, finalStartUsize));
        uncommittedSegmentEnd = finalEndUsize;
        // preserve existing indentation level, otherwise indent the same as the start position plus two spaces
        let needsMoreSpaces: boolean = false;
        const s = ils.startIndent;
        let startIndent: Bytes;
        if (s !== null) {
          startIndent = s;
        } else {
          const sourceUntilFinalStart = cowDeref_U8s(source.contents).subarray(0, finalStartUsize);
          const newlineLoc = immutableLastIndexOfChar(sourceUntilFinalStart, 10);
          const lineStart = newlineLoc !== null ? newlineLoc + 1 : 0;
          const tail = sourceUntilFinalStart.subarray(lineStart);
          const indentCount =
            positionFrom(0, tail.length, i => {
              const c = tail[i];
              return c !== ch(" ") && c !== 9;
            }) ?? tail.length;
          needsMoreSpaces = true;
          startIndent = tail.subarray(0, indentCount);
        }
        const reIndentedString = pinned(new Buf());
        let reIndented: Bytes;
        if (ils.value.length !== 0 && ils.value[0] === 10) {
          // append starting newline
          reIndentedString.push(ch("\n"));
          let reIndentedSource = ils.value.subarray(1);
          while (reIndentedSource.length !== 0) {
            const a = indexOfCharUsize(reIndentedSource, 10);
            const nextNewline = a !== null ? a + 1 : reIndentedSource.length;
            const segment = reIndentedSource.subarray(0, nextNewline);
            if (segment.length === 0) unreachable();
            if (!isText(segment, "\n")) {
              // last line; loop already exited
              // zero length line. no indent.
              // regular line. indent.
              reIndentedString.add(startIndent);
              if (needsMoreSpaces) {
                const byTab = ils.isInVitestTest && containsChar(startIndent, 9);
                reIndentedString.add(byTab ? letters("\t") : letters("  "));
              }
            }
            reIndentedString.add(segment);
            reIndentedSource = reIndentedSource.subarray(nextNewline);
          }
          // indent before backtick
          reIndentedString.add(ils.endIndent ?? startIndent);
          reIndented = reIndentedString.bytes();
        } else {
          reIndented = ils.value;
        }
        if (needsPreComma) resultText.addShort(0x202cn, 2);
        resultText.push(ch("`"));
        try {
          writePreQuotedString(reIndented, resultText, ch("`"), false, false, Encoding.Utf8, vecWriteAll);
        } catch (e) {
          if (!(e instanceof ThrownErrorError)) throw e;
          throw new ThrownRuntimeErrorError(errorFromErrorError(e.error));
        }
        resultText.push(ch("`"));
        if (ils.isAdded) self.added++;
      }
      // commit the last segment
      resultText.add(fileText.room.subarray(uncommittedSegmentEnd, fileText.length));
      if (log.log.errors > 0) continue;
      // 4. write out result_text to the file
      const result = failureOf(() => file.seekTo(0n), ThrownSysErrorError);
      if (result instanceof ThrownSysErrorError) {
        const e = result.error;
        log.log.addErrorFmt(source, 0, `Failed to update inline snapshot: Seek file error: ${asUtf8(e.getName())}`);
        // skip writing the file if there were errors — `log` guard prints on drop.
        continue;
      }
      const result2 = failureOf(() => file.writeAll(resultText.bytes()), ThrownSysErrorError);
      if (result2 instanceof ThrownSysErrorError) {
        const e = result2.error;
        log.log.addErrorFmt(source, 0, `Failed to update inline snapshot: Write file error: ${asUtf8(e.getName())}`);
        continue;
      }
      if (resultText.length < fileText.length) {
        const result = failureOf(() => ftruncate(file.handle, i64(resultText.length)), ThrownSysErrorError);
        if (result instanceof ThrownSysErrorError) unreachable();
      }
    } finally {
      file.drop();
    }
  }
  return success.value;
}
