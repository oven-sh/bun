"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept } from "../../../rust/bytes.ts";
import { isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { allFrom, lastPositionFrom } from "../../../rust/lists.ts";
import { Records, areSameRecords, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, isSameList, orderOfAll, partitionPoint, pinned } from "../../../rust/vec.ts";
import { int, subarray, u64 } from "dough";
import {
  isLateBinding,
  isReportedForGood,
  isResolvedOnRequest,
  rangeSetContain_BoxHirTextRanges,
  settleIterationRequests,
  uncheckedJsdocTypes,
} from "../../ahead.ts";
import { itoa } from "../../bun-core/fmt.ts";
import { vecReportedDefault } from "../../common/answers.ts";
import { OfCheckQueryAndMaybeU32 } from "../../common/manuals.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { HashMap, hashMapHashMapCheckQueryAndOptionFileIdU64FxBuildHasherDefault_Default } from "../../model/std/collections/hash/map.ts";
import type { SemaAtom } from "../atom.ts";
import { type Parent, ParentKind, PatParentKind } from "../bind/index.ts";
import { type DiagnosticClass, diagnosticClassOfCode, diagnosticClassOfGrammarCode } from "./aot/diagnostic-class.ts";
import { locateGlobalDiagnostic } from "./aot/diagnostic-location.ts";
import { type DiagnosticSubject, DiagnosticSubjectKind, diagnosticSubjectOr, equalsDiagnosticSubject } from "./aot/diagnostic-subject.ts";
import { returnsBeforeTypeOfSymbol } from "./check-source-file.ts";
import { noteErrorMetInLaterFile, settled } from "./errors.ts";
import type { FileDirectives } from "./errors-aliases.ts";
import { isInferredReturnTypeRequested } from "./errors-circular.ts";
import { isCheckedNoLaterThan } from "./errors-duplicates.ts";
import { reportsSemanticErrors } from "./errors-js.ts";
import { hasParseDiagnostics } from "./errors-type-nodes.ts";
import { NOWHERE, capturesSuggestions } from "./explain.ts";
import type { Checker } from "./flow.ts";
import {
  type Query,
  type QueryFrame,
  QueryKind,
  atoms,
  checkerBound,
  checkerHir,
  equalsQuery,
  isReachableOnlyByImporters,
  lowestTaintSince,
  markTaintedFrom,
  queryFileThatNamesIt,
  queryHash_1348,
  querySyntax,
} from "./index.ts";
import { propToString, symbolToString, typeToString, writeSignature } from "./print.ts";
import { getErrorRangeForNode } from "./spans.ts";
import {
  type Diagnostic,
  type ExprId,
  ExprKindTag,
  type PatId,
  type PropId,
  PropKind,
  StmtKindTag,
  exprIdIsNone,
  exprIdIsSome,
  isParenthesized,
  namesBoundBy,
  typeNodeIdIsSome,
} from "../hir.ts";
import { isLocalNumber } from "../local.ts";
import type { FileInInArena, Node } from "../node.ts";
import { type FileId, OfFileId, type Sym } from "../program.ts";
import { displayedPath } from "../resolve.ts";
import type { Prop, SigId, TypeId } from "../types.ts";
import { fxHash } from "../util.ts";
import { GuardedBy } from "../../threading/guarded.ts";

/** `args ...any` of `NewDiagnostic` and `reportError`. */
export const enum ArgKind {
  /** `TypeToString` */
  Type,
  /** `symbolToString` */
  Sym,
  /** `symbolToString` of a property. */
  Prop,
  /** `signatureToString` */
  Sig,
  Atom,
  Number,
  Bytes,
  Text,
  /** A path in the checker's format, printed with `displayedPath`. */
  Path,
}
export type Arg =
  | { readonly kind: ArgKind.Type; readonly value: TypeId }
  | { readonly kind: ArgKind.Sym; readonly value: Sym }
  | { readonly kind: ArgKind.Prop; readonly value: Pinned<Prop> }
  | { readonly kind: ArgKind.Sig; readonly value: SigId }
  | { readonly kind: ArgKind.Atom; readonly value: SemaAtom }
  | { readonly kind: ArgKind.Number; readonly value: usize }
  | { readonly kind: ArgKind.Bytes; readonly value: Bytes }
  | { readonly kind: ArgKind.Text; readonly value: string }
  | { readonly kind: ArgKind.Path; readonly value: Bytes };

/**
 * For callers that still print the arguments themselves. Remove it with its last caller, since a
 * diagnostic now takes `&[Arg]`.
 */
export function sinkHeld(args: Pinned<Vec<Pinned<Buf>>>): Lasting<Bytes[]> {
  const all = args.all();
  const vec = pinned(new Vec<Bytes>());
  vec.reserve(all.length);
  for (const item of all) vec.push(item.bytes());
  return vec.all();
}

/** A number as printed in a message. */
export function numberText(number: usize): Buf {
  return Buf.of(itoa<usize>(number));
}

/** `maxSerializationLevel` */
export const MAX_SERIALIZATION_LEVEL: u32 = 2;

/** True if only a resolution cycle reports `code`. */
function isCircularityError(code: u32): boolean {
  switch (code) {
    case 2303:
    case 2310:
    case 2313:
    case 2456:
    case 2502:
    case 2506:
    case 2577:
    case 2615:
    case 4109:
    case 4110:
    case 7022:
    case 7023:
    case 7024:
      return true;
    default:
      return false;
  }
}

/** `ast.Diagnostic` */
export class Reported implements Value {
  constructor(
    public file: FileId,
    public start: u32,
    /**
     * Until `finishFile`, 0 means the end of the token at `start`. `NO_LENGTH` means an empty
     * span at `start`.
     */
    public end: u32,
    public code: u32,
    public class_: DiagnosticClass,
    public subject: DiagnosticSubject,
    public args: Lasting<Bytes[]>,
    readonly messageChain: Inline<Pinned<Records<Reported>>>,
    readonly relatedInformation: Inline<Pinned<Records<Reported>>>,
    /** `CategorySuggestion` */
    public isSuggestion: boolean,
    /** `SkippedOnNoEmit` */
    public skippedOnNoEmit: boolean,
    /**
     * Once settled, the start of the `@ts-ignore` or `@ts-expect-error` directive that suppresses
     * it, or `NO_DIRECTIVE`.
     */
    public directive: u32,
    /** Once settled, the value of `isBare` before `end` was filled in. */
    public wasBare: boolean,
    /**
     * `Emit` reported it, before the check (`Options.emitsFirst`). It's kept even in a range
     * that `checkSourceFile` never visits.
     */
    public byEmit: boolean,
    /**
     * It was reported by the check of a node other than the one it points at:
     * `checkUnusedIdentifiers` for the container of a declaration, `resolveAlias` for a reference.
     * It's kept even in a range that `checkSourceFile` never visits.
     */
    public byAnotherNode: boolean,
    /**
     * It isn't reported if the check of an earlier file got there first and dropped it. See
     * `Program.errorsMetByEarlierFiles`.
     */
    public isDroppedByFirst: boolean,
    /**
     * Set for an `addDeferredDiagnostic` callback that hasn't been called yet. `args` is then
     * empty.
     */
    public deferred: TypeNotIterable | null,
  ) {}

  moved(): Reported {
    return new Reported(
      this.file,
      this.start,
      this.end,
      this.code,
      this.class_,
      this.subject,
      this.args,
      this.messageChain.moved(),
      this.relatedInformation.moved(),
      this.isSuggestion,
      this.skippedOnNoEmit,
      this.directive,
      this.wasBare,
      this.byEmit,
      this.byAnotherNode,
      this.isDroppedByFirst,
      this.deferred,
    );
  }

  become(this: Pinned<Reported>, other: Reported): void {
    this.file = other.file;
    this.start = other.start;
    this.end = other.end;
    this.code = other.code;
    this.class_ = other.class_;
    this.subject = other.subject;
    this.args = other.args;
    this.messageChain.become(other.messageChain);
    this.relatedInformation.become(other.relatedInformation);
    this.isSuggestion = other.isSuggestion;
    this.skippedOnNoEmit = other.skippedOnNoEmit;
    this.directive = other.directive;
    this.wasBare = other.wasBare;
    this.byEmit = other.byEmit;
    this.byAnotherNode = other.byAnotherNode;
    this.isDroppedByFirst = other.isDroppedByFirst;
    this.deferred = other.deferred;
  }

  clone(this: Pinned<Reported>): Reported {
    return new Reported(
      this.file,
      this.start,
      this.end,
      this.code,
      this.class_,
      this.subject,
      this.args.map(x => kept(x)),
      recordsOver(recordsMade(this.messageChain.length, i => pinned(this.messageChain.room[i].clone()))),
      recordsOver(recordsMade(this.relatedInformation.length, i => pinned(this.relatedInformation.room[i].clone()))),
      this.isSuggestion,
      this.skippedOnNoEmit,
      this.directive,
      this.wasBare,
      this.byEmit,
      this.byAnotherNode,
      this.isDroppedByFirst,
      this.deferred,
    );
  }

  equals(this: Pinned<Reported>, reported: Pinned<Reported>): boolean {
    return (
      this.file === reported.file &&
      this.start === reported.start &&
      this.end === reported.end &&
      this.code === reported.code &&
      this.class_ === reported.class_ &&
      equalsDiagnosticSubject(this.subject, reported.subject) &&
      isSameList(this.args, reported.args, (x, y) => isSame(x, y)) &&
      areSameRecords(this.messageChain.all(), reported.messageChain.all(), (x, y) => x.equals(y)) &&
      areSameRecords(this.relatedInformation.all(), reported.relatedInformation.all(), (x, y) => x.equals(y)) &&
      this.isSuggestion === reported.isSuggestion &&
      this.skippedOnNoEmit === reported.skippedOnNoEmit &&
      this.directive === reported.directive &&
      this.wasBare === reported.wasBare &&
      this.byEmit === reported.byEmit &&
      this.byAnotherNode === reported.byAnotherNode &&
      this.isDroppedByFirst === reported.isDroppedByFirst &&
      (this.deferred === null || reported.deferred === null
        ? this.deferred === null && reported.deferred === null
        : this.deferred.equals(reported.deferred))
    );
  }

  /** `NewDiagnostic` for a message without arguments. */
  static bare(at: [FileId, u32, u32], code: u32): Reported {
    return Reported.new(at, code, []);
  }

  /** `NewDiagnostic` with already printed arguments. */
  static new(at: [FileId, u32, u32], code: u32, args: Lasting<Bytes[]>): Reported {
    "use inline";
    return new Reported(
      /* file */ at[0],
      /* start */ at[1],
      /* end */ at[2],
      code,
      diagnosticClassOfCode(code),
      { kind: DiagnosticSubjectKind.None },
      args,
      /* messageChain */ new Records<Reported>(),
      /* relatedInformation */ new Records<Reported>(),
      /* isSuggestion */ false,
      /* skippedOnNoEmit */ false,
      NO_DIRECTIVE,
      /* wasBare */ false,
      /* byEmit */ false,
      /* byAnotherNode */ false,
      /* isDroppedByFirst */ false,
      /* deferred */ null,
    );
  }

  /** Converts a diagnostic stored in `file`'s HIR. */
  static fromHir(file: FileId, d: Pinned<Diagnostic>): Reported {
    const all = d.related.all();
    const class_ = d.class_;
    const records = pinned(new Records<Reported>());
    records.reserve(all.length);
    for (const item of all) records.push(Reported.fromHir(file, item));
    const base = pinned(
      Reported.new(
        [file, d.start, d.end],
        d.code,
        d.args.map(x => kept(x)),
      ),
    );
    return new Reported(
      base.file,
      base.start,
      base.end,
      base.code,
      class_,
      base.subject,
      base.args,
      base.messageChain.moved(),
      /* relatedInformation */ records.moved(),
      base.isSuggestion,
      base.skippedOnNoEmit,
      base.directive,
      base.wasBare,
      base.byEmit,
      base.byAnotherNode,
      base.isDroppedByFirst,
      base.deferred,
    );
  }

  withClass(this: Pinned<Reported>, class_: DiagnosticClass): Reported {
    "use inline";
    this.class_ = class_;
    return this.moved();
  }

  /**
   * Placeholder left in `Task.diagnostics` for a diagnostic that a commit took out while a file was being checked.
   * The list can't shrink, because `checkFile` remembers indexes into it.
   */
  static placeholder(): Reported {
    return Reported.bare(NOWHERE, 0);
  }

  isPlaceholder(this: Pinned<Reported>): boolean {
    return this.code === 0;
  }

  /** True if it has only a start and a code: no end, arguments or chain. */
  isBare(this: Pinned<Reported>): boolean {
    "use inline";
    return this.end === 0 && this.args.length === 0 && this.messageChain.length === 0;
  }

  /** `AddRelatedInfo` */
  addRelatedInfo(this: Pinned<Reported>, related: Pinned<Reported>): Pinned<Reported> {
    "use cold";
    this.relatedInformation.push(related);
    return this;
  }
}

/**
 * The arguments a `getIterationTypesOfIterableWorker` callback passes to
 * `reportTypeNotIterableError` along with the error node.
 */
export class TypeNotIterable implements Value {
  constructor(
    readonly ty: TypeId,
    readonly allowsAsync: boolean,
    /** The error node is the iterated expression of a `for..of`. */
    readonly isForOfExpression: boolean,
  ) {}

  equals(typeNotIterable: TypeNotIterable): boolean {
    return (
      this.ty === typeNotIterable.ty &&
      this.allowsAsync === typeNotIterable.allowsAsync &&
      this.isForOfExpression === typeNotIterable.isForOfExpression
    );
  }
}

export const NO_DIRECTIVE: u32 = 0xffffffff;

/** `compareMessageChainSize`: longer chains sort first. */
export function compareMessageChainSize(a: Lasting<Reported[]>, b: Lasting<Reported[]>): int {
  const count = Math.min(a.length, b.length);
  let sum = orderOf(b.length, a.length);
  for (let i = 0; i < count; i++) {
    const a2 = a[i];
    const b2 = b[i];
    sum = sum !== 0 ? sum : compareMessageChainSize(a2.messageChain.all(), b2.messageChain.all());
  }
  return sum;
}

/** `compareMessageChainContent` for two chains of equal size. */
export function compareMessageChainContent(a: Lasting<Reported[]>, b: Lasting<Reported[]>): int {
  const count = Math.min(a.length, b.length);
  let sum: int = 0;
  for (let i = 0; i < count; i++) {
    const a2 = a[i];
    const b2 = b[i];
    const order2 = sum !== 0 ? sum : orderOfAll<Bytes>(a2.args, b2.args, (x, y) => orderOfBytes(x, y));
    sum = order2 !== 0 ? order2 : compareMessageChainContent(a2.messageChain.all(), b2.messageChain.all());
  }
  return sum;
}

/** `EqualDiagnostics` */
export function equalDiagnostics(a: Pinned<Reported>, b: Pinned<Reported>): boolean {
  const relatedToA = a.relatedInformation;
  const relatedToB = b.relatedInformation;
  if (!(equalDiagnosticsNoRelatedInfo(a, b) && relatedToA.length === relatedToB.length)) return false;
  const all = relatedToA.all();
  const reporteds = relatedToB.all();
  const count = Math.min(all.length, reporteds.length);
  return allFrom(0, count, i => equalDiagnostics(all[i], reporteds[i]));
}

/** `EqualDiagnosticsNoRelatedInfo` */
export function equalDiagnosticsNoRelatedInfo(a: Pinned<Reported>, b: Pinned<Reported>): boolean {
  return (
    a.file === b.file &&
    a.start === b.start &&
    a.end === b.end &&
    a.code === b.code &&
    isSameList(a.args, b.args, (x, y) => isSame(x, y)) &&
    equalMessageChains(a.messageChain.all(), b.messageChain.all())
  );
}

/** `slices.EqualFunc(a, b, equalMessageChain)` */
function equalMessageChains(a: Lasting<Reported[]>, b: Lasting<Reported[]>): boolean {
  let holds = a.length === b.length;
  if (holds) {
    const count = Math.min(a.length, b.length);
    holds = allFrom(0, count, i => {
      const a2 = a[i];
      const b2 = b[i];
      return (
        a2.code === b2.code &&
        isSameList(a2.args, b2.args, (x, y) => isSame(x, y)) &&
        equalMessageChains(a2.messageChain.all(), b2.messageChain.all())
      );
    });
  }
  return holds;
}

export class Sink implements Value {
  constructor(
    /**
     * The diagnostics reported in each file. A `Reported` owns regular heap memory, which
     * `release` frees.
     */
    readonly byFile: Inline<Pinned<Vec<Pinned<GuardedBy<Pinned<Records<Reported>>, never>>>>>,
    /** The queries under which a task has reported (`ownedPart`), each with the `Task.number` of the first task that did. */
    readonly owners: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<[Query, FileId | null], u64, typeof OfCheckQueryAndMaybeU32>>,
          HashMap<[Query, FileId | null], u64, typeof OfCheckQueryAndMaybeU32>
        >
      >
    >,
  ) {}

  moved(): Sink {
    return new Sink(this.byFile.moved(), this.owners.moved());
  }

  become(this: Pinned<Sink>, other: Sink): void {
    this.byFile.become(other.byFile);
    this.owners.become(other.owners);
  }

  static newIn(files: usize): Sink {
    const all = pinned(new Vec<Pinned<GuardedBy<Pinned<Records<Reported>>, never>>>());
    all.reserve(files);
    for (let i = 0; i < files; i++) all.push(GuardedBy.default_2(vecReportedDefault));
    return new Sink(
      all.moved(),
      GuardedBy.default<
        Pinned<HashMap<[Query, FileId | null], u64, typeof OfCheckQueryAndMaybeU32>>,
        HashMap<[Query, FileId | null], u64, typeof OfCheckQueryAndMaybeU32>
      >(hashMapHashMapCheckQueryAndOptionFileIdU64FxBuildHasherDefault_Default).moved(),
    );
  }

  /** See `Program.release`. */
  release(this: Pinned<Sink>): void {
    for (const reported of this.byFile.all()) reported.getMut().become(new Records<Reported>());
    const next = pinned(HashMap.default2<[Query, FileId | null], u64, typeof OfCheckQueryAndMaybeU32>(OfCheckQueryAndMaybeU32));
    this.owners.getMut().become(next);
  }
}

/**
 * True if `q` is the same key in every task, because it's made of a file and a node, or of a
 * symbol. A type, signature or mapper id can be task-local.
 */
function isTaskIndependent(q: Query): boolean {
  switch (q.kind) {
    case QueryKind.Symbol:
    case QueryKind.Declared:
    case QueryKind.Bases:
    case QueryKind.BaseConstructor:
    case QueryKind.Return:
    case QueryKind.ReturnAtFirstLook:
    case QueryKind.Pat:
    case QueryKind.ParameterSymbol:
    case QueryKind.LiteralProp:
    case QueryKind.TypeNode:
    case QueryKind.Enum:
    case QueryKind.Expr:
    case QueryKind.ExprInFlowLoop:
    case QueryKind.Call:
    case QueryKind.InitializerIsUndefined:
    case QueryKind.AliasTarget:
    case QueryKind.WriteType:
    case QueryKind.Comparison:
    case QueryKind.Variances:
      return true;
    case QueryKind.ReturnOfSignature:
    case QueryKind.Shape:
    case QueryKind.Properties:
    case QueryKind.Constraint:
    case QueryKind.InferredConstraint:
    case QueryKind.MappedProp:
    case QueryKind.Cond:
    case QueryKind.TypeArguments:
      return false;
  }
}

/**
 * `isTaskIndependent` for tasks that publish their records when they create them (`Sharing.Publishes`). For them an
 * id without `LOCAL` is also the same in every task.
 */
function isSameInEveryTask(q: Query): boolean {
  switch (q.kind) {
    case QueryKind.ReturnOfSignature: {
      const signature = q.value;
      return !isLocalNumber(signature);
    }
    case QueryKind.Shape:
      return !isLocalNumber(q.value);
    case QueryKind.Properties:
      return !isLocalNumber(q.value);
    case QueryKind.Constraint:
      return !isLocalNumber(q.value);
    case QueryKind.InferredConstraint:
      return !isLocalNumber(q.value);
    case QueryKind.TypeArguments:
      return !isLocalNumber(q.value);
    case QueryKind.MappedProp: {
      const { first: ty, second: name } = q;
      return !isLocalNumber(ty) && !isLocalNumber(name);
    }
    case QueryKind.Cond: {
      const mapper = q.third;
      return !isLocalNumber(mapper);
    }
    default:
      return isTaskIndependent(q);
  }
}

/** What the first task to commit a diagnostic in `file` under `q` owns: everything `q` reports, or only what it reports in `file`. */
export function ownedPart(q: Query, file: FileId): [Query, FileId | null] {
  return [q, querySyntax(q) !== null ? file : null];
}

/** `StringifyArgs`. Prints eagerly, as tsgo does, because printing runs queries. */
export function stringifyArgs(self: Checker, args: Lasting<Arg[]>): Lasting<Bytes[]> {
  const all = pinned(new Vec<Bytes>());
  all.reserve(args.length);
  for (const arg of args) {
    const out = pinned(new Buf());
    switch (arg.kind) {
      case ArgKind.Type: {
        const room = pinned(typeToString(self, arg.value));
        out.add(room.bytes());
        room.length = 0;
        break;
      }
      case ArgKind.Sym: {
        const symbol = arg.value;
        const room = pinned(symbolToString(self, symbol));
        out.add(room.bytes());
        room.length = 0;
        break;
      }
      case ArgKind.Prop: {
        const prop = arg.value;
        const room = pinned(propToString(self, prop));
        out.add(room.bytes());
        room.length = 0;
        break;
      }
      case ArgKind.Sig: {
        const signature = arg.value;
        writeSignature(self, out, signature);
        break;
      }
      case ArgKind.Atom: {
        const name = arg.value;
        out.add(atoms(self).bytes(name));
        break;
      }
      case ArgKind.Number: {
        const number = arg.value;
        out.add(itoa<usize>(number));
        break;
      }
      case ArgKind.Bytes: {
        const bytes = arg.value;
        out.add(bytes);
        break;
      }
      case ArgKind.Text: {
        const text = arg.value;
        out.addText(text);
        break;
      }
      case ArgKind.Path: {
        const path = arg.value;
        out.add(cowDeref_U8s(displayedPath(path)));
        break;
      }
    }
    all.push(out.bytes());
  }
  return all.all();
}

/** `NewDiagnosticForNode` */
export function newDiagnostic(self: Checker, at: [FileId, u32, u32], code: u32, args: Lasting<Arg[]>): Reported {
  "use cold";
  return Reported.new(at, code, stringifyArgs(self, args));
}

/** `NewDiagnosticChainForNode` */
export function newDiagnosticChain(
  self: Checker,
  chain: Pinned<Reported> | null,
  at: [FileId, u32, u32],
  code: u32,
  args: Lasting<Arg[]>,
): Reported {
  "use cold";
  if (chain === null) return newDiagnostic(self, at, code, args);
  // `NewDiagnosticChain`
  const diagnostic = pinned(newDiagnostic(self, [chain.file, chain.start, chain.end], code, args));
  const x = pinned(chain.relatedInformation.taken());
  diagnostic.relatedInformation.become(x);
  diagnostic.subject = diagnosticSubjectOr(diagnostic.subject, chain.subject);
  diagnostic.messageChain.push(chain);
  return diagnostic.moved();
}

/** `c.error` */
export function error<U>(
  self: Checker,
  file: FileId,
  node: U,
  code: u32,
  args: Lasting<Arg[]>,
  toNode: (bindDecl: U, file: Pinned<FileInInArena>) => Node,
): Pinned<Reported> {
  "use cold";
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, checkerHir(self, file).node<U>(node, toNode));
  return errorAt(self, [file, start, end], code, args);
}

/** `c.error`, for callers that have no node to report on. */
export function errorAt(self: Checker, at: [FileId, u32, u32], code: u32, args: Lasting<Arg[]>): Pinned<Reported> {
  "use cold";
  const diagnostic = pinned(newDiagnostic(self, at, code, args));
  return addDiagnostic(self, diagnostic);
}

/** `grammarErrorAtPos`. Returns false without reporting if the file has parse errors. */
export function grammarErrorAt(self: Checker, at: [FileId, u32, u32], code: u32, args: Lasting<Arg[]>): boolean {
  "use cold";
  if (hasParseDiagnostics(checkerHir(self, at[0]))) return false;
  const next = diagnosticClassOfGrammarCode(code);
  errorAt(self, at, code, args).class_ = next;
  return true;
}

/** `addErrorOrSuggestion` */
export function addErrorOrSuggestion(self: Checker, isError: boolean, diagnostic: Pinned<Reported>): void {
  "use inline";
  diagnostic.isSuggestion = !isError;
  if (isError || capturesSuggestions(self)) addDiagnostic(self, diagnostic);
}

/**
 * Records the files about which the tasks of earlier files must evaluate whatever led to an error in `file`: `file`
 * itself, and the files the queries in progress are about. See `View.hides`.
 */
export function noteErrorIn(self: Checker, file: FileId): void {
  "use cold";
  self.filesWithErrors.insert(file);
  let last: FileId = file;
  const all = self.stack.all();
  const queryFrames = self.frames.all();
  const count = Math.min(all.length, queryFrames.length);
  for (let i = count - 1; i >= 0; i--) {
    const q = all[i];
    const frame = queryFrames[i];
    // The last error was found under this one too.
    if (frame.serial <= self.workAtLastError) break;
    const about = querySyntax(q);
    if (about !== null && about !== last) {
      self.filesWithErrors.insert(about);
      last = about;
    }
  }
  self.workAtLastError = self.work;
}

/**
 * Call for an error at `pos` in `file`. `checkSourceFile` doesn't reach `uncheckedJsdocTypes`, so a task that finds a
 * result that follows from such a type doesn't report its errors.
 * Returns true if `pos` is in such a type.
 */
export function keepUnreachedJsdocUntilChecked(self: Checker, file: FileId, pos: u32): boolean {
  if (file === NOWHERE[0] || !checkerHir(self, file).isJs || !reportsSemanticErrors(self, file)) return false;
  const all = self.stack.all();
  if (
    !all.some(item => item.kind === QueryKind.TypeNode && item.first === file) ||
    !rangeSetContain_BoxHirTextRanges(uncheckedJsdocTypes(self, file), pos)
  )
    return false;
  self.task.commitOnlyBetweenFiles();
  const visited = self.task.file;
  if (
    visited !== null &&
    !isCheckedNoLaterThan(self, visited, file) &&
    !self.task.isTrustedAboutEveryCycle() &&
    !isReportedForGood(self, file)
  )
    self.task.discardUntilImportsAreChecked();
  // The check of an earlier file finds what's stored under a record, and then it doesn't get here.
  if (self.stack.all().some(x => queryFileThatNamesIt(x) === null)) discardTaskUnlessFirst(self);
  return true;
}

/**
 * True if this task doesn't report an error in `file` because it checks a later file. tsc never collects such an
 * error, since it's reported after `file` was checked. If the check of `file` or of an earlier file also reaches
 * the error, that file's own task reports it.
 * - An entry under a record is shared no matter which task stores it, so its errors go with it. The exception is the
 *   return type of a signature: `closeCycle` keeps a circular one from the checks of earlier files.
 * - tsc's check of a file resolves every alias the file declares. Here that happens on demand, so the first task
 *   to resolve the alias reports.
 */
function defersToEarlierFile(self: Checker, owner: Query | null, diagnostic: Pinned<Reported>): boolean {
  const file = diagnostic.file;
  const visited = self.task.file;
  let holds: boolean = visited !== null && !isCheckedNoLaterThan(self, visited, file);
  if (holds) {
    if (owner !== null && owner.kind === QueryKind.AliasTarget) {
      const alias = owner.value;
      holds = !isCheckedNoLaterThan(self, alias.file, file);
    } else if (
      owner !== null &&
      owner.kind === QueryKind.TypeArguments &&
      ((diagnostic.code as u32) === 4109 || (diagnostic.code as u32) === 4110)
    ) {
      // The check of `file` may never request these type arguments.
      holds = true;
    } else if (owner !== null && owner.kind === QueryKind.ReturnOfSignature) {
      holds = true;
    } else if (owner !== null && querySyntax(owner) === null) {
      holds = !isReportedInTime(self, owner, file);
    } else {
      holds = true;
    }
  }
  return holds;
}

/** `c.addDiagnostic` */
export function addDiagnostic(self: Checker, diagnostic: Pinned<Reported>): Pinned<Reported> {
  noteErrorIn(self, diagnostic.file);
  if (keepUnreachedJsdocUntilChecked(self, diagnostic.file, diagnostic.start)) {
    diagnostic.isDroppedByFirst = true;
    noteErrorMetInLaterFile(self, diagnostic.file, diagnostic.start);
  }
  if (self.serializationLevel >= MAX_SERIALIZATION_LEVEL) {
    if (self.task.file !== diagnostic.file) {
      markTaintedFrom(self, Math.max(self.frames.length - 1, 0));
    } else {
      self.startsOfDiscardedErrors.push(diagnostic.start);
      const from = expressionsCheckedAgain(self);
      if (from !== null) markTaintedFrom(self, from);
    }
    self.discarded = diagnostic;
    return self.discarded;
  }
  if (isReportedTooLate(self, null, diagnostic.file)) {
    markTaintedFrom(self, 0);
    self.discarded = diagnostic;
    return self.discarded;
  }
  if (self.serializationLevel !== 0) discardTaskUnlessFirst(self);
  noteReported(self);
  self.reported.push(diagnostic);
  const last = self.reported.length - 1;
  if (self.reported.length === 0) unreachable();
  return self.reported.room[last];
}

/**
 * Call when `serializationLevel` decides whether an error is reported. The check of an earlier file may get there in
 * another number of messages, but not if it finds what this task has stored.
 */
export function discardTaskUnlessFirst(self: Checker): void {
  "use cold";
  discardTaskUnlessFirstAt(self, Math.max(self.stack.length - 1, 0));
}

/** `discardTaskUnlessFirst`, for the queries in `stack[from..]`. */
export function discardTaskUnlessFirstAt(self: Checker, from: usize): void {
  self.task.discardUnlessFirst(() => {
    const file = self.task.file;
    return file !== null && self.files.module(file).isClosed && isReachableOnlyByImporters(self, [from, self.stack.length]);
  });
}

/** Call when something is reported that belongs to the innermost query. */
export function noteReported(self: Checker): void {
  "use inline";
  const last = self.frames.length - 1;
  if (self.frames.length > 0) self.frames.room[last] = self.frames.room[last].withHasReported(true);
}

/**
 * `checkExpression` doesn't store its result, so running it again recreates a discarded
 * diagnostic. Looks at the run of expressions at the top of `stack` that check one another,
 * ending at the innermost query, and returns the index of the outermost one if
 * `checkSourceFile` checks it again.
 * - `getReturnTypeFromBody` checks a `return` statement's expression, without its parentheses,
 *   with `checkExpressionCached`, and `checkReturnStatement` checks it with them. An
 *   expression body and the operand of a `yield` are checked again with `checkExpression`.
 * - `getTypeOfExpression`, for the assigned type of a reference, stores nothing that
 *   `checkExpression` reads.
 * - `checkObjectLiteral` checks every member. Here the first reader of a member checks it.
 */
function expressionsCheckedAgain(self: Checker): usize | null {
  const floor = self.printingFloors.length > 0 ? self.printingFloors.room[self.printingFloors.length - 1] : 0;
  if (floor > self.stack.length) return null;
  const x = self.stack.length;
  let count = 0;
  for (let i = self.stack.length - 1; i >= floor; i--) {
    const q = self.stack.room[i];
    if (!(q.kind === QueryKind.Expr || q.kind === QueryKind.LiteralProp)) break;
    count++;
  }
  const lowest = x - count;
  const from = lowest + 1;
  const end = self.stack.length;
  let found: usize | null = null;
  for (let item = end - 1; item >= from; item--) {
    if (!isPartOf(self, self.stack.room[item], self.stack.room[item - 1])) {
      found = item;
      break;
    }
  }
  const from2 = found ?? lowest;
  const requestedBy = from2 > floor ? self.stack.room[from2 - 1] : null;
  // `getTypeOfAccessors` of a getter of an object literal calls `getReturnTypeFromBody` itself.
  let isReturnTypeFromBody: boolean;
  if (requestedBy !== null && (requestedBy.kind === QueryKind.Return || requestedBy.kind === QueryKind.ReturnAtFirstLook)) {
    isReturnTypeFromBody = true;
  } else if (requestedBy !== null && requestedBy.kind === QueryKind.LiteralProp) {
    const { first: file, second: p } = requestedBy;
    isReturnTypeFromBody = checkerHir(self, file).props[p].kind === PropKind.Getter;
  } else {
    isReturnTypeFromBody = false;
  }
  if (from2 >= self.stack.length) return null;
  const item = self.stack.room[from2];
  let isCheckedAgain: boolean;
  done: {
    if (item.kind === QueryKind.Expr) {
      const { first: file, second: e } = item;
      let holds = isReturnTypeFromBody;
      if (!holds) {
        const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
        if (parentOfExpr.kind === ParentKind.Stmt) {
          const s = parentOfExpr.value;
          // The walk checks a parenthesized `return` expression and an expression body with `checkExpression`, no matter
          // what evaluated them first.
          const hir = checkerHir(self, file);
          holds = hir.stmts[s].kind.kind === StmtKindTag.Return && isParenthesized(hir, e);
        } else if (parentOfExpr.kind === ParentKind.FnBody) {
          holds = true;
        } else {
          holds = false;
        }
      }
      if (holds) {
        const hir = checkerHir(self, file);
        isCheckedAgain = isParenthesized(hir, e);
        if (!isCheckedAgain) {
          const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
          isCheckedAgain = !(parentOfExpr.kind === ParentKind.Stmt && hir.stmts[parentOfExpr.value].kind.kind === StmtKindTag.Return);
        }
        break done;
      }
    }
    if (
      item.kind === QueryKind.Expr &&
      requestedBy !== null &&
      (requestedBy.kind === QueryKind.Expr || requestedBy.kind === QueryKind.LiteralProp)
    ) {
      const { first: file, second: e } = item;
      const hir = checkerHir(self, file);
      const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
      if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
        const parent = parentOfExpr.value;
        const kind = hir.exprs[parent].kind;
        if (kind.kind === ExprKindTag.Assign && kind.value === e) isCheckedAgain = true;
        else isCheckedAgain = false;
      } else if (parentOfExpr.kind === ParentKind.Stmt) {
        const s = parentOfExpr.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.ForOf && kind.expr === e) isCheckedAgain = true;
        else isCheckedAgain = false;
      } else {
        isCheckedAgain = false;
      }
    } else if (item.kind === QueryKind.LiteralProp) {
      const file = item.first;
      isCheckedAgain = isMemberCheckedAgain(self, file, item.second);
    } else {
      isCheckedAgain = false;
    }
  }
  return isCheckedAgain ? from2 : null;
}

/**
 * True if checking `whole` checks `part`, going only through expressions and object literal
 * members.
 */
export function isPartOf(self: Checker, part: Query, whole: Query): boolean {
  let file: u32;
  let parent: Parent;
  if (part.kind === QueryKind.Expr) {
    const { first: file2, second: e } = part;
    file = file2;
    parent = checkerBound(self, file2).parentOfExpr(e);
  } else if (part.kind === QueryKind.LiteralProp) {
    const { first: file2, second: p } = part;
    file = file2;
    parent = { kind: ParentKind.Expr, value: checkerBound(self, file2).propOwner[p] };
  } else {
    return false;
  }
  let parent2 = parent;
  const bound = checkerBound(self, file);
  for (;;) {
    let parent3: Parent;
    if (parent2.kind === ParentKind.Expr && exprIdIsSome(parent2.value)) {
      const e = parent2.value;
      if (equalsQuery(whole, { kind: QueryKind.Expr, first: file, second: e })) return true;
      parent3 = bound.parentOfExpr(e);
    } else if (parent2.kind === ParentKind.Prop) {
      const p = parent2.value;
      if (equalsQuery(whole, { kind: QueryKind.LiteralProp, first: file, second: p })) return true;
      parent3 = { kind: ParentKind.Expr, value: bound.propOwner[p] };
    } else {
      return false;
    }
    parent2 = parent3;
  }
}

/**
 * True if `checkSourceFile` checks object literal member `p` again no matter what checked the
 * literal before, because no enclosing expression has a stored type or a resolved signature.
 */
function isMemberCheckedAgain(self: Checker, file: FileId, p: PropId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let e: ExprId = bound.propOwner[p];
  for (;;) {
    // A JSX element's attributes are checked with its signature.
    if (exprIdIsNone(e) || hir.exprs[e].kind.kind === ExprKindTag.Jsx) return false;
    const parentOfExpr = bound.parentOfExpr(e);
    let exprId: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.FnBody:
        return true;
      case ParentKind.Stmt: {
        const s = parentOfExpr.value;
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Return) return isParenthesized(hir, e) || hir.exprs[e].kind.kind === ExprKindTag.Await;
        if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) return false;
        return true;
      }
      case ParentKind.Prop: {
        const member = parentOfExpr.value;
        exprId = bound.propOwner[member];
        break;
      }
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        if (exprIdIsSome(parent)) {
          const kind = hir.exprs[parent].kind;
          if (kind.kind === ExprKindTag.Yield) return true;
          if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate) return false;
          exprId = parent;
          break;
        }
        return false;
      }
      default:
        return false;
    }
    e = exprId;
  }
}

/** `c.addDeferredDiagnostic`. For `callback`, see `Reported.deferred`. */
export function addDeferredDiagnostic(self: Checker, callback: Pinned<Reported>): void {
  "use inline";
  if (self.saveDeferredDiagnostics) self.reported.push(callback);
}

/**
 * Takes the diagnostics reported from index `from` on, for a caller that stores or rewrites
 * them. `addDeferredDiagnostic` callbacks stay.
 */
export function takeReportedFrom(self: Checker, from: usize): Records<Reported> {
  const all = self.reported.splitOff(from).all();
  const yes = pinned(new Records<Reported>());
  const no = pinned(new Records<Reported>());
  for (const item of all) {
    if (item.deferred !== null) yes.push(item);
    else no.push(item);
  }
  self.reported.add(yes.all());
  return no.moved();
}

/**
 * Settles the diagnostics of `frame`, `q`'s frame, which `leave` has just popped. See the
 * module docs.
 */
export function settleReported(self: Checker, frame: QueryFrame, q: Query): void {
  "use cold";
  const from = frame.reportedFrom;
  if (frame.keepsReported && frame.marks.tainted) {
    logReportedFrom(self, from);
    return;
  }
  // Nothing is checked again with the types that a loop has collected so far. A cycle that doesn't go through the loop
  // has nothing to do with them. An argument is checked several times, and each time the calls in it are resolved again
  // and report, because `getResolvedSignature` stores nothing then.
  if (frame.marks.dropsReported) {
    const loopAt = self.flowLoopPushedAt();
    if (loopAt !== null && (q.kind === QueryKind.Expr || lowestTaintSince(self, frame.serial) <= loopAt)) return;
  }
  if (frame.marks.dropsReported) {
    self.reported.truncate(from);
  } else if (!frame.marks.tainted) {
    for (const item of self.reported.splitOff(from).all()) logDiagnostic(self, q, item);
  } else {
    return;
  }
  const requests = self.reportedIterationRequests;
  const sinceEntered = partitionPoint(requests.room, 0, requests.length, request => request[0] < frame.serial);
  settleIterationRequests(self, sinceEntered, frame.marks.dropsReported);
}

/**
 * `settleReported` for an innermost frame that stores nothing under its query, like an
 * evaluation repeated only to report, or an uncached check. Call it before `leave`. Every task
 * that gets there evaluates the query, so only the file's own `checkFile` reports. The
 * diagnostics don't move to the enclosing frame, which may drop its own.
 */
export function settleReportedWithoutEntry(self: Checker): void {
  if (self.frames.length > 0) {
    const frame = self.frames.room[self.frames.length - 1];
    if (!frame.marks.tainted && !frame.marks.dropsReported) {
      for (const item of self.reported.splitOff(frame.reportedFrom).all()) {
        if (self.task.file === item.file) logDiagnostic(self, null, item);
      }
    }
  }
}

/**
 * `addDiagnostic` with an owner other than the innermost frame. The frames in progress don't
 * drop it.
 * - `Some(q)` is for the result of a resolution cycle, reported after the `leave` that found
 *   it (`!popTypeResolution()`) or while `q` is still in progress further down the stack. It
 *   belongs to the entry that `q` stores. tsgo caches that result regardless of the enclosing
 *   resolutions.
 * - `null` means it belongs to the task. Used for a limit, after which no query in progress is
 *   cacheable, and for a cycle that has no query.
 */
export function addDiagnosticOf(self: Checker, owner: Query | null, diagnostic: Pinned<Reported>): void {
  locateGlobalDiagnostic(self, owner, diagnostic);
  // As in `addDiagnostic`. A cycle's error is discarded in every file, because the check of its file doesn't find
  // the cycle again. Any other error in another file stays with the entry, which is already stored.
  if (self.serializationLevel >= MAX_SERIALIZATION_LEVEL && (self.task.file === diagnostic.file || isCircularityError(diagnostic.code))) {
    discardTaskUnlessFirst(self);
    return;
  }
  // Only the check of that file or an earlier one reports a cycle, and to do that it has to go around the cycle
  // itself. So it must not find what this task stored along the way. And if the check of an earlier file resolves
  // the type arguments first, there may be no cycle.
  if (
    owner !== null &&
    isCircularityError(diagnostic.code) &&
    diagnostic.file !== NOWHERE[0] &&
    reportsSemanticErrors(self, diagnostic.file)
  ) {
    if (owner.kind === QueryKind.TypeArguments || defersToEarlierFile(self, owner, diagnostic)) {
      const all: Lasting<u64[]> = [fxHash<Query>(owner, queryHash_1348)];
      self.task.closeCycleOf(
        () => false,
        0,
        all2 => {
          all2.add(all);
        },
      );
    }
  }
  logDiagnostic(self, owner, diagnostic);
}

/**
 * True if the last logged diagnostic belongs to the task and is `Reported.bare(at, code)`. It's still in the log,
 * so whatever reported it wasn't discarded.
 */
export function isLastDiagnosticOfTask(self: Checker, at: [FileId, u32, u32], code: u32): boolean {
  if (self.task.diagnostics.length === 0) return false;
  const [owner, last] = self.task.diagnostics.room[self.task.diagnostics.length - 1];
  return (
    owner === null &&
    last.code === code &&
    last.file === at[0] &&
    last.start === at[1] &&
    last.end === at[2] &&
    last.byEmit === self.isEmitting
  );
}

/**
 * Call where the result of `q`, which `leave` has just returned `Err` for, is stored with the permission of
 * `storedInCycle`. Nothing computes it again, so `reportedInCycle` belongs to it.
 */
export function logReportedInCycle(self: Checker, q: Query): void {
  "use cold";
  const old = self.reportedInCycle;
  self.reportedInCycle = [0n, new Records<Reported>()];
  const serial = old[0];
  const reported = old[1];
  const frame = self.leftFrame;
  if (frame === null) return;
  const isOfFrame = frame.serial === serial;
  self.reported.truncate(frame.reportedFrom);
  for (const item of reported.all()) {
    if (!isOfFrame) continue;
    logDiagnostic(self, q, item);
  }
}

/** Logs the diagnostics reported from index `from` on as belonging to the task. */
export function logReportedFrom(self: Checker, from: usize): void {
  "use inline";
  for (const item of self.reported.splitOff(from).all()) logDiagnostic(self, null, item);
}

/**
 * Logs the diagnostics reported from index `from` on, so they survive whatever the frames in progress do with
 * theirs. See `Query.ExprInFlowLoop`.
 */
export function logReportedInFlowLoop(self: Checker, from: usize, file: FileId, e: ExprId): void {
  "use inline";
  for (const item of self.reported.splitOff(from).all()) {
    logDiagnostic(self, { kind: QueryKind.ExprInFlowLoop, first: file, second: e }, item);
  }
}

/**
 * `owner` is the query whose entry the diagnostic belongs to, or `null` if it belongs to the
 * task.
 */
function logDiagnostic(self: Checker, owner: Query | null, diagnostic: Pinned<Reported>): void {
  // A query that runs after a file's `checkSourceFile` reports nothing in that file, because its diagnostics have
  // already been collected. A baseline writer can still be the first to evaluate another file's entry, and then
  // this task owns what that evaluation reports.
  if (self.isTypeChecked && self.task.file === diagnostic.file) return;
  // `GetGlobalDiagnostics` runs after the last `checkSourceFile` and before `Emit` or a baseline writer. Whatever
  // those two are the first to evaluate isn't stored, so the check of a later file that needs it evaluates it
  // again and reports.
  if ((self.isTypeChecked && diagnostic.file === NOWHERE[0]) || isReportedTooLate(self, owner, diagnostic.file)) {
    markTaintedFrom(self, 0);
    return;
  }
  diagnostic.byEmit ||= self.isEmitting;
  if (diagnostic.file !== NOWHERE[0] && !diagnostic.byEmit && defersToEarlierFile(self, owner, diagnostic)) {
    // Not every error goes through `addDiagnostic`.
    noteErrorIn(self, diagnostic.file);
    return;
  }
  if (self.task.isPlanned()) {
    self.task.diagnostics.push([owner, diagnostic]);
    return;
  }
  const room = pinned(HashMap.default2<FileId, Pinned<FileDirectives> | null, typeof OfFileId>(OfFileId));
  const diagnostic2 = settled(self, diagnostic, room);
  if (diagnostic2 !== null) {
    // A checker without a task shares no entries, so no other task reports under its queries.
    self.p.pushDiagnostic(diagnostic2);
  }
}

/**
 * `getBindAndCheckDiagnosticsWithChecker`: a file's diagnostics are the ones the checker has for it right after
 * `checkSourceFile`. Returns true if a diagnostic reported now for `file` would be reported by then. Other tasks
 * run before this one in no particular order.
 *
 * A file's check runs the queries about its own syntax. So a diagnostic reported now is reported no later than the
 * check of the earliest of these files: the task's file, and the files whose syntax `owner` and the queries in
 * progress are about. Any file can be the first to run a query about a type. No check requests the type of a
 * symbol that `isResolvedOnRequest`, or the type its pattern implies except for a name in the pattern, and a
 * declaration's check requests its inferred return type only if `isInferredReturnTypeRequested`.
 */
export function isReportedInTime(self: Checker, owner: Query | null, file: FileId): boolean {
  return isReportedInTimeUnder(self, owner, self.stack.all(), file);
}

/**
 * `isReportedInTime` for a diagnostic the innermost query reports, when no check requests
 * that query.
 */
export function isReportedInTimeOnRequest(self: Checker, file: FileId): boolean {
  "use inline";
  const below = Math.max(self.stack.length - 1, 0);
  return isReportedInTimeUnder(self, null, subarray(self.stack.room, 0, below), file);
}

/**
 * Keeps the diagnostics reported from index `from` on if `object` only has its early-bound members. A later check
 * finds all of them. The diagnostics belong to the innermost query that doesn't drop its own.
 */
export function keepReportedAboutEarlyMembers(self: Checker, object: TypeId, from: usize): void {
  "use cold";
  const all = self.frames.all();
  const keeps: usize | null = lastPositionFrom(0, all.length, i => !all[i].marks.dropsReported);
  if ((keeps !== null && keeps + 1 === self.frames.length) || !isLateBinding(self, object)) return;
  const owner: Query | null = keeps !== null ? self.stack.room[keeps] : null;
  for (const item of pinned(self.reported.splitOff(from)).all()) {
    addDiagnosticOf(self, owner, item);
  }
}

/**
 * `isReportedInTime` for a diagnostic that follows from the state of `stack[height]`, a
 * resolution in progress. A check that starts at a query above it doesn't see that state.
 */
export function isReportedInTimeUnderResolution(self: Checker, height: usize, file: FileId): boolean {
  "use inline";
  return isReportedInTimeUnder(self, null, subarray(self.stack.room, 0, height), file);
}

/** `inProgress` lists the queries in progress that count. */
function isReportedInTimeUnder(self: Checker, owner: Query | null, inProgress: Lasting<Query[]>, file: FileId): boolean {
  const visited = self.task.file;
  return visited === null || isCheckedNoLaterThan(self, visited, file) || isRequestedByCheckInTime(self, owner, inProgress, file);
}

/** `isReportedInTimeUnder`, ignoring the task's file. */
function isRequestedByCheckInTime(self: Checker, owner: Query | null, inProgress: Lasting<Query[]>, file: FileId): boolean {
  const all: Lasting<Query[]> = owner !== null ? [owner] : [];
  let found: boolean = false;
  const count = all.length;
  const count2 = count + inProgress.length;
  for (let i = 0; i < count2; i++) {
    const q: Query = i < count ? all[i] : inProgress[i - count];
    let holds: boolean;
    switch (q.kind) {
      case QueryKind.ParameterSymbol: {
        const { first: of, second: name } = q;
        const x = checkerBound(self, of).patParent[name];
        holds = !(x.kind === PatParentKind.Param && isResolvedOnRequest(self, of, x.value));
        break;
      }
      case QueryKind.Pat: {
        const { first: of, second: pattern } = q;
        // `getTypeForBindingElementParent`, for an element of the pattern.
        const x = checkerBound(self, of).patParent[pattern];
        holds = !(
          x.kind === PatParentKind.Param &&
          isResolvedOnRequest(self, of, x.value) &&
          returnsBeforeTypeOfEveryName(self, of, pattern)
        );
        break;
      }
      case QueryKind.Return: {
        const { first: of, second: func } = q;
        holds = typeNodeIdIsSome(checkerHir(self, of).fns[func].ret) || isInferredReturnTypeRequested(self, of, func);
        break;
      }
      default:
        holds = true;
    }
    if (holds) {
      const visited = querySyntax(q);
      if (visited === null || isCheckedNoLaterThan(self, visited, file)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/**
 * Logs the errors of `reportErrorsFromWidening` that the innermost query has reported. They're reported only while the call
 * around a function is being inferred, and a cycle may resolve that call for good.
 */
export function logWideningErrors(self: Checker): void {
  "use cold";
  if (!(self.frames.length > 0)) return;
  const frame = self.frames.room[self.frames.length - 1];
  for (const item of pinned(self.reported.splitOff(frame.reportedFrom)).all()) {
    let holds: boolean;
    switch (item.code as u32) {
      case 7010:
      case 7011:
      case 7018:
      case 7025:
      case 7055:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds) {
      logDiagnostic(self, null, item);
    } else {
      self.reported.push(item);
    }
  }
}

/**
 * True if `checkVariableLikeDeclaration` `returnsBeforeTypeOfSymbol` for every name
 * `pattern` binds, so it never requests the type that `pattern` destructures.
 */
function returnsBeforeTypeOfEveryName(self: Checker, file: FileId, pattern: PatId): boolean {
  const names = pinned(new Vec<[u32, u32]>());
  namesBoundBy(checkerHir(self, file), pattern, names);
  return names.all().every(x => returnsBeforeTypeOfSymbol(self, file, x[1]));
}

/**
 * `GetDiagnosticsOfAnyProgram`: `Emit`, like a baseline writer, runs after every file's
 * diagnostics are collected. Here it runs after those of the task's file. Returns true if only
 * `Emit` or a baseline writer causes a diagnostic in `file`, another checked file, because no
 * check requests `owner` or a query in progress in time. The caller then stores no result, so
 * the check of a later file that does request it evaluates it and reports.
 */
function isReportedTooLate(self: Checker, owner: Query | null, file: FileId): boolean {
  "use inline";
  return (
    self.isTypeChecked &&
    file !== NOWHERE[0] &&
    self.task.file !== file &&
    reportsSemanticErrors(self, file) &&
    !isRequestedByCheckInTime(self, owner, self.stack.all(), file)
  );
}

/**
 * Takes the diagnostics that a commit publishes. A query's diagnostics go with the query's entry, which the commit
 * stores. The task's own diagnostics go once the file has been checked to the end (`isBetweenFiles`). If the
 * task is discarded before that, the task that rechecks the file reports them.
 *
 * Returns `null` if the commit has to wait:
 * - One of them is a callback that hasn't been called yet. `checkFile` calls it at the end of the file.
 * - Or one of them belongs to a query about the file being checked, so it waits for the end of the file. If the
 *   query reported it because it re-entered itself, a commit now would publish what the query computed on the way.
 *   If the task is discarded later, the task that rechecks the file finds those results, doesn't re-enter the
 *   query, and doesn't report the error.
 *
 * The first list has the diagnostics that belong to a query about a shared record and were logged while the task
 * wrote immediately. Such a query's entry is already visible to every task, so they're reported even if the commit
 * fails or the task is discarded: the recheck hits the cached entry and never reports them.
 */
export function takeDiagnosticsForCommit(
  self: Checker,
  isBetweenFiles: boolean,
): [Pinned<Vec<[Query | null, Pinned<Reported>]>>, Pinned<Vec<[Query | null, Pinned<Reported>]>>] | null {
  const whileWritingImmediately = self.task.loggedWhileWritingImmediately();
  const logged = self.task.diagnostics;
  // See `withholdUntilTheFileEnds`.
  const uncommitted = self.task.uncommittedFiles;
  if (!isBetweenFiles) {
    const all = logged.all();
    const found = all.some(
      item =>
        item[1].deferred !== null ||
        (item[0] !== null &&
          item[0].kind !== QueryKind.Cond &&
          isSomeAnd(querySyntax(item[0]), syntax2 => uncommitted.all().includes(syntax2))),
    );
    if (found) return null;
  }
  const toPublish = pinned(new Vec<[usize, [Query | null, Pinned<Reported>]]>());
  const all = logged.all();
  for (let at = 0; at < all.length; at++) {
    if (
      isBetweenFiles ||
      isSomeAnd(
        all[at][0],
        q =>
          isSameInEveryTask(q) && !(q.kind !== QueryKind.Cond && isSomeAnd(querySyntax(q), syntax2 => uncommitted.all().includes(syntax2))),
      )
    ) {
      const old = all[at];
      all[at] = [null, pinned(Reported.placeholder())];
      toPublish.push([at, old]);
    }
  }
  if (isBetweenFiles) logged.length = 0;
  const directives = pinned(HashMap.default2<FileId, Pinned<FileDirectives> | null, typeof OfFileId>(OfFileId));
  const forVisibleEntries = pinned(new Vec<[Query | null, Pinned<Reported>]>());
  const others = pinned(new Vec<[Query | null, Pinned<Reported>]>());
  for (const item of toPublish.all()) {
    const at = item[0];
    const owner = item[1][0];
    const diagnostic = item[1][1];
    if (diagnostic.isPlaceholder()) continue;
    const diagnostic2 = settled(self, diagnostic, directives);
    if (diagnostic2 === null) continue;
    const owner2 = owner !== null && isSameInEveryTask(owner) ? owner : null;
    if (at < whileWritingImmediately && owner2 !== null && !isTaskIndependent(owner2)) forVisibleEntries.push([owner2, diagnostic2]);
    else others.push([owner2, diagnostic2]);
  }
  return [forVisibleEntries, others];
}
