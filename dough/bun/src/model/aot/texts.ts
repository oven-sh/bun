"use on demand";
import { Buf, concat, listed, orderOfBytes, stripPrefix, stripSuffix, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiDigit, isSame, isText, kept, startsWithText } from "../../../rust/bytes.ts";
import { errorInPattern } from "../../../rust/compiling.ts";
import { caught, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, numberAbs, numberIsInfinite, numberIsSignNegative } from "../../../rust/formatting.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec, mappedList, partitionPoint, pinned, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { bitOf, ch, i64, int, letters, rawEquals, wrapI64 } from "dough";
import {
  DiagnosticBuffer,
  JSON_PARSE_ERROR_FOR_BLANK_TEXT,
  ModuleRefKind,
  Span,
  equalsModuleRef,
  leftOutDeclarationsIsClassLeftOut,
  leftOutDeclarationsIsDeclaratorLeftOut,
  leftOutDeclarationsIsHeritageCheckKept,
  leftOutDeclarationsIsKeyConversionKept,
  leftOutDeclarationsIsStatementLeftOut,
  parsedSource,
} from "../../ahead.ts";
import { LoweredUnit } from "../../aot/compile/lower-stage.ts";
import { Removable } from "../../aot/compile/removable.ts";
import { removableFindRegexpLiteralsLeftOut } from "../../aot/compile/removable/unused.ts";
import { CodesCode } from "../../aot/diagnostic-codes.ts";
import { typeAttributeOf } from "../../aot/module-keys.ts";
import type { RemovableOptions } from "../../aot/options.ts";
import { regexpPatternAsPrinted } from "../../aot/lower/context.ts";
import { printNumber as functionTextPrintNumber, printString as functionTextPrintString } from "../../aot/lower/function/text.ts";
import { findParenthesesLeftByTypes, findTextOfHeads } from "../../aot/lower/function/text-of-heads.ts";
import { findTextWrittenForJsx } from "../../aot/lower/function/text-of-jsx.ts";
import { findTextReplacedByBundling } from "../../aot/lower/function/text-replaced-by-bundling.ts";
import { KnownHelpersLowered } from "../../aot/lower/index.ts";
import { type SiteAnswer, SiteAnswerKind } from "../../aot/modules/bindings.ts";
import {
  moduleGraphFindRow,
  moduleGraphFindSiteAnswer,
  moduleGraphJsxBindings,
  moduleGraphKind,
  moduleGraphRequests,
} from "../../aot/modules/graph.ts";
import { KnownMemberValues, KnownObjects, Validity } from "../../aot/modules/known-members.ts";
import type { ModuleGraph } from "../../aot/modules/plan.ts";
import { Loader } from "../../ast/loader.ts";
import { fdCwd } from "../../bun-core/util.ts";
import { ModuleKind } from "../../codegen/aot-schema.ts";
import { cowDeref_U8s } from "../alloc/borrow.ts";
import { LinkUnit } from "./link/unit.ts";
import type { LoweringInputs } from "./lower/context.ts";
import "../rustc-hash.ts";
import {
  type Interner,
  KNOWN_Infinity,
  KNOWN_NaN,
  KNOWN_arguments,
  KNOWN_type,
  KNOWN_undefined,
  type SemaAtom,
  ShadowRealm,
  __proto__,
  caller,
  numberToString,
} from "../../sema/atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_VALUE,
  classOwnerToParent,
  scopeIdFrom,
} from "../../sema/bind/index.ts";
import { BindingTag } from "../../sema/bind/runtime.ts";
import { FunctionRef, QueryStatistics } from "../../sema/check/aot/answers.ts";
import { typeOfExpr } from "../../sema/check/expr.ts";
import type { Checker } from "../../sema/check/flow.ts";
import { signatures } from "../../sema/check/shape.ts";
import { skipTriviaBack } from "../../sema/check/spans.ts";
import { ReplacedText, type TypeRange, type TypeRanges, findTypeRangesBesideWhatIsLaid } from "../../sema/erasure/type-ranges.ts";
import { type Constant, ConstantKind, type Decision, DecisionKind, constantToDataValue } from "../../sema/fold.ts";
import {
  CLASS_ID_NONE,
  type CallId,
  type ClassId,
  type DecoratorOwner,
  type EnumMember,
  type ExprId,
  ExprKindTag,
  type FnId,
  type ImportEqualsTarget,
  ImportEqualsTargetKind,
  type MemberId,
  MemberKind,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type StmtId,
  StmtKindTag,
  type TextWrittenByLoader,
  UnOp,
  classIdIsSome,
  endOfExpr,
  exportSpecIdFrom,
  exprIdCmp,
  exprIdFrom,
  exprIdIsSome,
  exprIdSome,
  fileInImportAttribute,
  fileInWrittenTextEnd,
  importSpecIdFrom,
  propIdFrom,
  startInsideParentheses,
  startOf,
  stmtIdFrom,
  varDeclIdFrom,
} from "../../sema/hir.ts";
import { type DataValue, DataValueKind } from "../../sema/hir-from-data.ts";
import { fileInMemberKey, fileInSkipTypeAssertions } from "../../sema/hir/expr-flags.ts";
import { fileInIsErasedStatement, findTranspiledMark } from "../../sema/hir/runtime-syntax.ts";
import { type ImportSiteKind, ImportSiteKindTag, equalsImportSiteKind, importSiteKindCmp } from "../../sema/import-sites.ts";
import { JsxCalleeKind, jsxCallee, jsxImportExportName, jsxImportSiteKind } from "../../sema/import-sites/jsx.ts";
import { listThisOfFile } from "../../sema/module-format/this-of-file.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";
import { type FileId, type Files, fileIdCmp } from "../../sema/program.ts";
import { type CodeAnswer, CodeAnswerKind, filesAnalysis, filesCompiled } from "../../sema/program/code-graph.ts";
import type { SigId } from "../../sema/types.ts";
import { listDeref } from "../../sema/util.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

const SETTLE_ENUMS_TABLE: Bytes = listed([ch("=")]);

export function lowered(file: FileId, text: Pinned<Buf>, cuts: Pinned<Buf>, isLeftOut: boolean, isRefused: boolean): LoweredUnit {
  return loweredSo(new LinkUnit(file, text, cuts, isLeftOut, isRefused, /* isAsWritten */ false));
}

export function loweredSo(unit: LinkUnit): LoweredUnit {
  "use inline";
  return new LoweredUnit(
    boxed(unit),
    /* diagnostics */ DiagnosticBuffer.default().moved(),
    /* queries */ QueryStatistics.default(),
    /* functionsLowered */ 0n,
    /* valuesLowered */ 0n,
    KnownHelpersLowered.default(),
    /* functionSourcesReparsed */ 0n,
    /* writtenFunctionNames */ new Buf(),
    /* thrownAtLoad */ null,
  );
}

/** Half of a pair of surrogates has three bytes. */
function printString(text: Bytes, into: Pinned<Buf>): void {
  let at: usize = 0;
  into.push(ch('"'));
  while (at < text.length) {
    const x = text.subarray(at);
    if (x.length >= 1 && (x[0] === ch('"') || x[0] === ch("\\"))) {
      const byte = x[0];
      into.add(twoBytes(ch("\\"), byte));
    } else if (x.length >= 1 && x[0] === 10) {
      into.addShort(0x6e5cn, 2);
    } else if (x.length >= 1 && x[0] < ch(" ")) {
      const byte = x[0];
      const how = Formatter.with(1761607712, 2, null);
      into.addText(`\\x${how.number(byte.toString(16), "0x")}`);
    } else if (x.length >= 3 && x[0] === 237 && x[1] >= 160 && x[1] < 192) {
      const second = x[1];
      const third = x[2];
      into.addText(`\\u${(53248 | ((second & 63) << 6) | (third & 63)).toString(16)}`);
      at += 2;
    } else {
      into.push(text[at]);
    }
    at++;
  }
  into.push(ch('"'));
}

function printNumber(number: number, into: Pinned<Buf>): void {
  if (!rawEquals(number, number)) {
    into.addShort(0x29302f3028n, 5);
    return;
  }
  const size = numberIsInfinite(+number) ? pinned(Buf.ofText("1/0")) : pinned(numberToString(numberAbs(+number)));
  const numberIsSignNegative2 = numberIsSignNegative(+number);
  const numberIsInfinite2 = numberIsInfinite(+number);
  if (numberIsSignNegative2) {
    into.add(concat(letters("(-"), size.bytes(), letters(")")).bytes());
    return;
  }
  if (!numberIsSignNegative2 && numberIsInfinite2) {
    into.addShort(0x29302f3128n, 5);
    return;
  }
  into.add(size.bytes());
}

function printKey(key: SemaAtom, atoms: Pinned<Interner>, into: Pinned<Buf>): void {
  "use inline";
  const isComputed = key === __proto__;
  if (isComputed) into.push(ch("["));
  printString(atoms.bytes(key), into);
  if (isComputed) into.push(ch("]"));
  into.push(ch(":"));
}

const enum NextKind {
  Value,
  Key,
  Sign,
}
type Next =
  | { readonly kind: NextKind.Value; readonly value: DataValue }
  | { readonly kind: NextKind.Key; readonly value: SemaAtom }
  | { readonly kind: NextKind.Sign; readonly value: u8 };

function printData(data: DataValue, atoms: Pinned<Interner>, into: Pinned<Buf>): void {
  const left = pinned(vecOf<Next>([{ kind: NextKind.Value, value: data }]));
  while (left.length > 0) {
    const next = left.pop();
    switch (next.kind) {
      case NextKind.Sign: {
        const sign = next.value;
        into.push(sign);
        break;
      }
      case NextKind.Key: {
        const key = next.value;
        printKey(key, atoms, into);
        break;
      }
      case NextKind.Value: {
        const value = next.value;
        switch (value.kind) {
          case DataValueKind.Undefined:
            into.addShort(0x29302064696f7628n, 8);
            break;
          case DataValueKind.Null:
            into.addShort(0x6c6c756en, 4);
            break;
          case DataValueKind.Boolean:
            into.add(value.value ? letters("true") : letters("false"));
            break;
          case DataValueKind.Number: {
            const number = value.value;
            printNumber(number, into);
            break;
          }
          case DataValueKind.String: {
            const text = value.value;
            printString(atoms.bytes(text), into);
            break;
          }
          case DataValueKind.BigInt: {
            const digits = value.value;
            into.add(concat(letters("("), atoms.bytes(digits), letters("n)")).bytes());
            break;
          }
          case DataValueKind.Temporal: {
            const { class_, text } = value;
            into.add(concat(letters("Temporal."), atoms.bytes(class_), letters(".from(")).bytes());
            printString(atoms.bytes(text), into);
            into.push(ch(")"));
            break;
          }
          case DataValueKind.Array: {
            const elements = value.value;
            into.push(ch("["));
            left.push({ kind: NextKind.Sign, value: ch("]") });
            for (let i = elements.length - 1; i >= 0; i--) {
              const element = elements[i];
              left.push({ kind: NextKind.Sign, value: ch(",") });
              left.push({ kind: NextKind.Value, value: element });
            }
            break;
          }
          case DataValueKind.Object: {
            const properties = value.value;
            into.push(ch("{"));
            left.push({ kind: NextKind.Sign, value: ch("}") });
            for (let i = properties.length - 1; i >= 0; i--) {
              const [key, value] = properties[i];
              left.push({ kind: NextKind.Sign, value: ch(",") });
              left.push({ kind: NextKind.Value, value });
              left.push({ kind: NextKind.Key, value: key });
            }
            break;
          }
        }
        break;
      }
    }
  }
}

/** What `hir_from_data` builds */
class DataPrinter implements Value {
  constructor(
    readonly files: Files,
    readonly file: FileId,
    readonly deferred: Bytes,
    readonly text: Inline<Pinned<Buf>>,
  ) {}

  put(this: Pinned<DataPrinter>, text: Bytes): void {
    this.text.add(text);
  }

  expression(this: Pinned<DataPrinter>, e: ExprId): void {
    const hir = this.files.hir(this.file);
    const atoms = this.files.atoms;
    const decision = filesAnalysis(this.files, this.file).decisions.decision(e);
    switch (decision.kind) {
      case DecisionKind.Constant: {
        const constant = decision.value;
        printData(constantToDataValue(constant), atoms, this.text);
        return;
      }
      case DecisionKind.Data: {
        const data = decision.value;
        printData(data, atoms, this.text);
        return;
      }
      case DecisionKind.DeferredData:
        this.put(this.deferred);
        return;
      case DecisionKind.GlobalPath:
      case DecisionKind.Unknown:
        break;
    }
    const kind = hir.exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.Null:
        this.put(letters("null"));
        return;
      case ExprKindTag.True:
        this.put(letters("true"));
        return;
      case ExprKindTag.False:
        this.put(letters("false"));
        return;
      case ExprKindTag.ImportMeta:
        this.put(letters("import.meta"));
        return;
      case ExprKindTag.Number: {
        const at = kind.value;
        printNumber(hir.numbers[at], this.text);
        return;
      }
      case ExprKindTag.String: {
        const text = kind.value;
        printString(atoms.bytes(text), this.text);
        return;
      }
      case ExprKindTag.BigInt: {
        const digits = kind.value;
        this.put(concat(atoms.bytes(digits), letters("n")).bytes());
        return;
      }
      case ExprKindTag.Ident: {
        const name = kind.value;
        this.put(atoms.bytes(name));
        return;
      }
      case ExprKindTag.Unary: {
        const { op, operand } = kind;
        this.put(op === UnOp.Minus ? letters("-") : letters("void "));
        this.expression(operand);
        return;
      }
      case ExprKindTag.Dot: {
        const { obj, name } = kind;
        this.expression(obj);
        this.put(concat(letters("."), atoms.bytes(name)).bytes());
        return;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        this.expression(obj);
        const all: Lasting<u32[]> = [index];
        this.text.push(ch("["));
        for (let at = 0; at < 1; at++) {
          const item = all[at];
          if (at > 0) this.text.push(ch(","));
          this.expression(item);
        }
        this.text.push(ch("]"));
        return;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        this.expression(hir.calls[call].callee);
        const range = hir.calls[call].args.range();
        const all = hir.ids;
        const [from, to] = range;
        this.text.push(ch("("));
        const count = to - from;
        for (let at = 0; at < count; at++) {
          const item = exprIdFrom(all[from + at]);
          if (at > 0) this.text.push(ch(","));
          this.expression(item);
        }
        this.text.push(ch(")"));
        return;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        this.put(letters("new "));
        const all: Lasting<u32[]> = [hir.calls[call].callee];
        this.text.push(ch("("));
        for (let at = 0; at < 1; at++) {
          const item = all[at];
          if (at > 0) this.text.push(ch(","));
          this.expression(item);
        }
        this.text.push(ch(")"));
        const range = hir.calls[call].args.range();
        const ids = hir.ids;
        const [from, to] = range;
        this.text.push(ch("("));
        const count = to - from;
        for (let at = 0; at < count; at++) {
          const item = exprIdFrom(ids[from + at]);
          if (at > 0) this.text.push(ch(","));
          this.expression(item);
        }
        this.text.push(ch(")"));
        return;
      }
      case ExprKindTag.Assign: {
        const { target, value } = kind;
        this.expression(target);
        this.put(letters(" = "));
        this.expression(value);
        return;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        const range = elements.range();
        const all = hir.ids;
        const [from, to] = range;
        this.text.push(ch("["));
        const count = to - from;
        for (let at = 0; at < count; at++) {
          const item = exprIdFrom(all[from + at]);
          if (at > 0) this.text.push(ch(","));
          this.expression(item);
        }
        this.text.push(ch("]"));
        return;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        this.put(letters("{"));
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = propIdFrom(i);
          const key2 = hir.props[property].key;
          if (key2.kind !== PropKeyKind.Name) unreachable();
          const key = key2.value;
          printKey(key, atoms, this.text);
          this.expression(hir.props[property].value);
          this.put(letters(","));
        }
        this.put(letters("}"));
        return;
      }
      default:
        unreachable();
    }
  }

  statement(this: Pinned<DataPrinter>, s: StmtId): void {
    const hir = this.files.hir(this.file);
    const atoms = this.files.atoms;
    const kind = hir.stmts[s].kind;
    switch (kind.kind) {
      case StmtKindTag.Expr:
        this.expression(kind.value);
        break;
      case StmtKindTag.ExportDefault: {
        const e = kind.value;
        this.put(letters("export default "));
        this.expression(e);
        break;
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        const from = declarations.start;
        const end = (declarations.start + declarations.len) >>> 0;
        for (let i = from; i < end; i++) {
          const declaration = varDeclIdFrom(i);
          const kind = hir.pats[hir.varDecls[declaration].pat].kind;
          if (kind.kind !== PatKindTag.Ident) unreachable();
          const name = kind.value;
          this.put(concat(letters("const "), atoms.bytes(name), letters(" = ")).bytes());
          this.expression(hir.varDecls[declaration].init);
          this.put(letters(";"));
        }
        break;
      }
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        const self = hir.exports[export_].items;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i = from; i < end; i++) {
          const item = exportSpecIdFrom(i);
          exportAs(atoms.bytes(hir.exportSpecs[item].local), atoms.bytes(hir.exportSpecs[item].exported), this.text);
        }
        break;
      }
      default:
        unreachable();
    }
    this.put(letters(";\n"));
  }
}

function exportAs(local: Bytes, exported: Bytes, into: Pinned<Buf>): void {
  "use inline";
  into.add(concat(letters("export { "), local, letters(" as ")).bytes());
  printString(exported, into);
  into.addShort(0x3b7d20n, 3);
}

export function ofData(files: Files, file: FileId, pageManifests: Lasting<[FileId, Pinned<Buf>][]>): Buf {
  const result = pageManifests.find(item => item[0] === file) ?? null;
  const deferred = result !== null ? result[1].bytes() : letters("void 0");
  const hir = files.hir(file);
  const printer = pinned(new DataPrinter(files, file, deferred, /* text */ new Buf()));
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    printer.statement(s);
  }
  return printer.text.moved();
}

class Edit implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
    readonly text: Pinned<Buf>,
    /** The program comes to the same without. */
    readonly isOptional: boolean,
  ) {}
}

/** As many units of UTF-16, and the same lines */
function blank(text: Bytes, into: Pinned<Buf>): void {
  "use inline";
  for (const byte of text) {
    if (byte === 10 || byte === 13) {
      into.push(byte);
    } else if (!(byte >= 128 && byte < 192)) {
      if (byte >= 240) into.addShort(0x2020n, 2);
      else into.push(ch(" "));
    }
  }
}

/** And of each edit that has been made: where it begins and ends before, and where it ends afterwards */
function edited(text: Bytes, edits: Pinned<Vec<Edit>>): [Pinned<Buf>, Pinned<Vec<[u32, u32, u32]>>] {
  sortPart(edits.room, 0, edits.length, (x, y) => {
    const x2 = x.start !== x.end;
    const x3 = y.start !== y.end;
    const x4 = 0xffffffff - x.end;
    const x5 = 0xffffffff - y.end;
    return orderOf(x.start, y.start) || bitOf(x2) - bitOf(x3) || orderOf(x4, x5);
  });
  const made = pinned(new Buf(text.length));
  const room = pinned(new Buf());
  const places = pinned(new Vec<[u32, u32, u32]>());
  let done: usize = 0;
  for (const edit of edits.all()) {
    const { start, end } = edit;
    if (start < done || end > text.length || start > end) continue;
    room.length = 0;
    blank(text.subarray(start, end), room);
    let count = 0;
    for (const item of room.bytes()) {
      if (item !== ch(" ")) break;
      count++;
    }
    if (edit.isOptional && (edit.text.length > count || count < room.length)) continue;
    made.add(text.subarray(done, start));
    if (
      edit.text.length > 0 &&
      (edit.text.room[edit.text.length - 1] === ch(")") ||
        edit.text.room[edit.text.length - 1] === ch("]") ||
        edit.text.room[edit.text.length - 1] === ch("}"))
    ) {
      const last = edit.text.room[edit.text.length - 1];
      const before = edit.text.room.subarray(0, edit.text.length - 1);
      made.add(before);
      const left = room.room.subarray(Math.min(count, before.length), room.length);
      made.add(stripSuffix(left, " ") ?? left);
      made.push(last);
    } else {
      made.add(edit.text.bytes());
      made.add(room.room.subarray(Math.min(count, edit.text.length), room.length));
    }
    places.push([edit.start, edit.end, made.length >>> 0]);
    done = end;
  }
  made.add(text.subarray(done));
  return [made, places];
}

/** What `toString` of a function has otherwise than it has been written */
function shownOtherwise(files: Files, graph: ModuleGraph, file: FileId, inPlace: Lasting<[ExprId, Constant][]>): TypeRanges {
  const hir = files.hir(file);
  const compiled = filesCompiled(files, file)!;
  const atoms = files.atoms;
  const list = hir.textsWrittenByLoader;
  const all: Lasting<TextWrittenByLoader[]> = list !== null ? list.all() : [];
  const replaced = mappedList<TextWrittenByLoader, ReplacedText>(
    all,
    item => new ReplacedText(item.start, item.end, kept(atoms.bytes(item.text))),
  );
  const room = pinned(findTextWrittenForJsx(hir, atoms, compiled.jsxMode, compiled.jsx));
  replaced.add(room.all());
  room.length = 0;
  const decorators = hir.decorators;
  const decoratorOwners: Lasting<[DecoratorOwner, u32][]> = decorators !== null ? decorators.all() : [];
  for (const decoratorOwner of decoratorOwners) {
    if (!hir.legacyDecorators) continue;
    const decorator = decoratorOwner[1];
    const start = ((skipTriviaBack(cowDeref_U8s(hir.text), startOf(hir, decorator)) >>> 0) - 1) >>> 0;
    replaced.push(new ReplacedText(start, endOfExpr(hir, decorator), NOTHING));
  }
  const isPrinted = findTranspiledMark(cowDeref_U8s(hir.text)) === null;
  if (isPrinted) {
    const graphKind = moduleGraphKind(graph, file);
    const this_ = compiled.analysis.hasEsmSyntax
      ? letters("null")
      : graphKind === ModuleKind.CommonJs
        ? letters("exports")
        : letters("undefined");
    for (const item of listThisOfFile(hir).all()) replaced.push(new ReplacedText(hir.exprs[item].pos, hir.exprs[item].end, kept(this_)));
    const firstSigns = pinned(new Vec<[u32, u8]>());
    for (const [e, value] of inPlace) {
      let text: Pinned<Buf>;
      if (value.kind === ConstantKind.Number) {
        const number = value.value;
        const all = cowDeref_U8s(hir.text);
        const at = hir.exprs[e].end;
        text = functionTextPrintNumber(number, at < all.length && all[at] === ch("."));
      } else if (value.kind === ConstantKind.String) {
        const text2 = value.value;
        text = functionTextPrintString(atoms.bytes(text2));
      } else {
        continue;
      }
      const x = text.room[0];
      if (x === 40 || x === 34) firstSigns.push([e, text.room[0]]);
      replaced.push(new ReplacedText(hir.exprs[e].pos, hir.exprs[e].end, text.bytes()));
    }
    const room = pinned(findTextReplacedByBundling(hir, files.bound(file), filesAnalysis(files, file).decisions, atoms, firstSigns, false));
    replaced.add(room.all());
    room.length = 0;
  }
  replaced.retain(it => it.start <= fileInWrittenTextEnd(hir));
  return findTypeRangesBesideWhatIsLaid(hir, replaced, (types, replaced2) => {
    if (isPrinted && !hir.isJs) {
      const parentheses = pinned(findParenthesesLeftByTypes(hir, replaced2.all()));
      replaced2.add(parentheses.all());
      parentheses.length = 0;
    }
    if (isPrinted) {
      const heads = pinned(findTextOfHeads(hir, types, replaced2.all()));
      replaced2.add(heads.all());
      heads.length = 0;
      replaced2.retain(it => it.start <= fileInWrittenTextEnd(hir));
      return;
    }
  });
}

/** How many, for each the units of `made` at which it begins and ends and where its text ends, then the texts that are shown there */
function textsCuts(written: Bytes, otherwise: Pinned<TypeRanges>, made: Bytes, places: Lasting<[u32, u32, u32][]>): Buf {
  const packed = otherwise.pack();
  const ranges = otherwise.ranges;
  const shown = pinned(Buf.filled(packed.keptLen(written.length), ch(" ")));
  packed.removeFrom(written, shown.bytes());
  const before = (at: u32): u32 => {
    const past = partitionPoint(ranges.room, 0, ranges.length, it => wrapI64(i64(it.end) - it.removedBehind()) <= i64(at));
    return int(wrapI64(i64(at) + (past >= 1 ? ranges.room[past - 1].removedBehind() : i64(0))) & 0xffffffffn);
  };
  const all = ranges.all();
  const stretches = mappedList<TypeRange, [u32, u32]>(all, item => [item.start, item.end]);
  const bytess = otherwise.writtenOver.all();
  for (const [at, text] of bytess) {
    const end = (at + (text.length >>> 0)) >>> 0;
    stretches.push([before(at), before(end)]);
  }
  for (const place of places) stretches.push([place[0], place[1]]);
  sortPart(stretches.room, 0, stretches.length, (x, y) => {
    const x2 = x[0];
    const x3 = y[0];
    const x4 = x[1];
    const x5 = y[1];
    return orderOf(x2, x3) || orderOf(x4, x5);
  });
  const joined = pinned(new Vec<[u32, u32]>());
  const stretchesAll = stretches.all();
  for (const [start, end] of stretchesAll) {
    const last = joined.length - 1;
    if (joined.length > 0) {
      let holds: boolean = start < joined.room[last][1];
      if (!holds) {
        const item = joined.room[last];
        holds = item[0] === start && item[1] === start;
      }
      if (holds) {
        joined.room[last] = [joined.room[last][0], Math.max(joined.room[last][1], end)];
        continue;
      }
    }
    joined.push([start, end]);
  }
  const after = (at: u32, past: usize): usize => {
    if (past >= 1) {
      const last = past - 1;
      return (((places[last][2] + at) >>> 0) - places[last][1]) >>> 0;
    }
    return at;
  };
  const numbers = pinned(vecOf<u32>([0]));
  const texts = pinned(new Buf());
  let done: usize = 0;
  let units: u32 = 0;
  let taken: u32 = 0;
  const joinedAll = joined.all();
  for (const [start, end] of joinedAll) {
    const from = after(
      start,
      partitionPoint(places, 0, places.length, it => it[0] < start),
    );
    const to = after(
      end,
      partitionPoint(places, 0, places.length, it => it[1] <= end),
    );
    const first = Math.max(otherwise.mapOffset(start), taken);
    taken = otherwise.mapEnd(end);
    const text = shown.room.subarray(first, taken);
    if (to > made.length || isSame(made.subarray(from, to), text)) continue;
    for (const at of [from, to] as const) {
      let sum: u32 = 0;
      for (let i = done; i < at; i++) {
        const byte = made[i];
        sum += bitOf((byte & 192) !== 128) + bitOf(byte >= 240);
      }
      units = (units + sum) >>> 0;
      numbers.push(units);
      done = at;
    }
    texts.add(text);
    numbers.push(texts.length >>> 0);
    numbers.room[0] = (numbers.room[0] + 1) >>> 0;
  }
  const all2 = pinned(new Buf(4 * numbers.length + texts.length));
  for (const number2 of numbers.all()) all2.add32(number2);
  all2.add(texts.bytes());
  texts.length = 0;
  return all2.moved();
}

/** The statement before it may have no semicolon. */
function followsStatement(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId, start: u32): boolean {
  const s = bound.statementOfExpr(e);
  const stmtId = s !== null ? (hir.stmts[s].kind.kind === StmtKindTag.Expr && hir.stmts[s].start === start ? s : null) : null;
  if (stmtId === null) return false;
  const parentOfStmt = bound.parentOfStmt(stmtId);
  if (parentOfStmt.kind === ParentKind.Stmt) {
    const above = parentOfStmt.value;
    if (hir.stmts[above].kind.kind === StmtKindTag.Block) return true;
    return false;
  }
  return true;
}

function settle(files: Files, file: FileId, e: ExprId, decision: Decision): Edit | null {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const text = pinned(new Buf());
  const atoms = files.atoms;
  let text2 = text;
  switch (decision.kind) {
    case DecisionKind.Constant: {
      const constant = decision.value;
      printData(constantToDataValue(constant), atoms, text2);
      break;
    }
    case DecisionKind.Data: {
      const data = decision.value;
      printData(data, atoms, text2);
      break;
    }
    case DecisionKind.GlobalPath: {
      const path = decision.value;
      const all = mappedList<SemaAtom, Bytes>(path, item => atoms.bytes(item));
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const item of all.all()) {
        if (!isFirst) buf.push(ch("."));
        isFirst = false;
        buf.add(item);
      }
      text2 = buf;
      break;
    }
    case DecisionKind.Unknown:
    case DecisionKind.DeferredData:
      return null;
  }
  const isBound = hir.exprs[e].kind.kind === ExprKindTag.Ident && bound.binding(e).kind === BindingTag.Symbol;
  return put(hir, bound, e, text2, isBound && decision.kind === DecisionKind.Constant);
}

function put(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId, text: Pinned<Buf>, isOptional: boolean): Edit | null {
  const start = startInsideParentheses(hir, e);
  const end = hir.exprs[e].end;
  const all = cowDeref_U8s(hir.text);
  if (!(start <= end && end <= all.length)) return null;
  const it = all.subarray(start, end);
  const written = it.length !== 0 && !isSame(it, text.bytes()) ? all.subarray(start, end) : null;
  if (written === null) return null;
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Prop && hir.props[parentOfExpr.value].kind === PropKind.Shorthand)
    return new Edit(start, end, concat(written, letters(":"), text.bytes()), isOptional);
  const hasLines = written.some(x => x === 10 || x === 13);
  const holds =
    text.room[0] === ch("{") ||
    (isAsciiDigit(text.room[0]) && holdsFor(cowDeref_U8s(hir.text), it => end < it.length && it[end] === ch(".")));
  if (holds || (hasLines && text.room[0] !== ch("("))) text = concat(letters("("), text.bytes(), letters(")"));
  const x = text.room[0];
  if ((x === 40 || x === 91) && followsStatement(hir, bound, e, start)) text.insert(0, ch(";"));
  return new Edit(start, end, text, isOptional);
}

function siteOf(hir: Pinned<FileInInArena>, s: StmtId): ImportSiteKind | null {
  const kind = hir.stmts[s].kind;
  switch (kind.kind) {
    case StmtKindTag.Import: {
      const import_ = kind.value;
      return { kind: ImportSiteKindTag.Import, value: import_ };
    }
    case StmtKindTag.ExportNamed: {
      const export_ = kind.value;
      if (hir.exports[export_].hasModuleSpecifier) return { kind: ImportSiteKindTag.ExportFrom, value: export_ };
      break;
    }
    case StmtKindTag.ExportStar:
      return { kind: ImportSiteKindTag.ExportStar, value: s };
  }
  return null;
}

/** Of each site. The graph forgets what a module asks for that will fail to load. */
export function answers(files: Files, graph: ModuleGraph, file: FileId): Vec<SiteAnswer | null> {
  const compiled = filesCompiled(files, file)!;
  const all = compiled.analysis.importSites;
  const codeAnswers = compiled.codeAnswers;
  const count = Math.min(all.length, codeAnswers.length);
  const answer = (kind: ImportSiteKind, first: CodeAnswer): SiteAnswer | null => {
    const siteAnswer = moduleGraphFindSiteAnswer(graph, file, kind);
    if (siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Erased && first.kind === CodeAnswerKind.File) {
      const target = first.value;
      return { kind: SiteAnswerKind.Module, value: { kind: ModuleRefKind.File, value: target } };
    }
    return siteAnswer;
  };
  const vec = pinned(new Vec<SiteAnswer | null>());
  vec.reserve(count);
  for (let i = 0; i < count; i++) vec.push(answer(all[i].kind, codeAnswers[i]));
  return vec.moved();
}

function textsLoading(files: Files, file: FileId): Vec<ImportSiteKind> {
  const compiled = filesCompiled(files, file)!;
  const all = compiled.analysis.importSites;
  const codeAnswers = compiled.codeAnswers;
  const count = Math.min(all.length, codeAnswers.length);
  const vec = pinned(new Vec<ImportSiteKind>());
  for (let i = 0; i < count; i++) {
    const item = all[i];
    if (codeAnswers[i].kind === CodeAnswerKind.Erased) continue;
    vec.push(item.kind);
  }
  sortPart(vec.room, 0, vec.length, (x, y) => importSiteKindCmp(x, y));
  return vec.moved();
}

/** The build does not follow what it leaves out, so what that needs may be gone. */
class Hollows implements Value {
  constructor(
    readonly files: Files,
    readonly graph: ModuleGraph,
    readonly inputs: Pinned<LoweringInputs>,
    readonly file: FileId,
  ) {}

  /** A function in between ends the search, unless it does not matter when the code would run. */
  isLeftOut(at: Parent, whenever: boolean): boolean {
    const hir = this.files.hir(this.file);
    const bound = this.files.bound(this.file);
    const file = this.file;
    const leftOut = this.inputs.leftOut.declarations;
    const classOf2 = (member: MemberId): ClassId => {
      const item = bound.memberOwner[member];
      if (item.kind === MemberOwnerKind.Class) return item.value;
      return CLASS_ID_NONE;
    };
    for (;;) {
      let class_: ClassId;
      matched: {
        switch (at.kind) {
          case ParentKind.ClassExtends: {
            const parentClass = at.value;
            if (!leftOutDeclarationsIsHeritageCheckKept(leftOut, file, parentClass)) {
              class_ = parentClass;
              break matched;
            }
            break;
          }
          case ParentKind.MemberKey: {
            const member = at.value;
            if (!leftOutDeclarationsIsKeyConversionKept(leftOut, file, member)) {
              class_ = classOf2(member);
              break matched;
            }
            break;
          }
          case ParentKind.MemberInit: {
            const member = at.value;
            class_ = classOf2(member);
            break matched;
          }
        }
        class_ = CLASS_ID_NONE;
      }
      let parent3: Parent;
      matched2: {
        let it: PropId;
        if (classIdIsSome(class_) && leftOutDeclarationsIsClassLeftOut(leftOut, file, class_)) return true;
        if (classIdIsSome(class_)) {
          parent3 = classOwnerToParent(bound.classOwner[class_]);
          break matched2;
        }
        switch (at.kind) {
          case ParentKind.Expr:
            parent3 = bound.parentOfExpr(at.value);
            break matched2;
          case ParentKind.Prop:
            it = at.value;
            break;
          case ParentKind.PropKey:
            it = at.value;
            break;
          case ParentKind.MethodKey:
            it = at.value;
            break;
          case ParentKind.EnumInit: {
            const it = at.value;
            const list = bound.enumMemberOwner;
            const id = (list !== null ? list.all() : [])[it];
            const enums = hir.enums;
            parent3 = { kind: ParentKind.Stmt, value: (enums !== null ? enums.all() : [])[id].stmt };
            break matched2;
          }
          case ParentKind.VarInit: {
            const declarator = at.value;
            if (leftOutDeclarationsIsDeclaratorLeftOut(leftOut, file, declarator)) {
              return this.graph.holder(file, bound.declaredSymbol({ kind: DeclKind.Var, value: hir.varDecls[declarator].pat })) === null;
            }
            const it = at.value;
            parent3 = { kind: ParentKind.Stmt, value: bound.varStmt[it] };
            break matched2;
          }
          case ParentKind.Stmt: {
            const statement = at.value;
            if (leftOutDeclarationsIsStatementLeftOut(leftOut, file, statement)) return !this.graph.erased(file, statement);
            parent3 = bound.parentOfStmt(at.value);
            break matched2;
          }
          case ParentKind.FnBody: {
            const function_ = at.value;
            const owner = bound.fns[function_].owner;
            matched3: {
              switch (owner.kind) {
                case FnOwnerKind.Member: {
                  const it = owner.value;
                  if (hir.members[it].kind === MemberKind.StaticBlock) {
                    parent3 = { kind: ParentKind.MemberInit, value: it };
                    break matched3;
                  }
                  break;
                }
              }
              if (!whenever) return false;
              if (this.inputs.leftOut.functions.has(new FunctionRef(file, function_))) return true;
              switch (owner.kind) {
                case FnOwnerKind.Member:
                  parent3 = { kind: ParentKind.MemberInit, value: owner.value };
                  break;
                case FnOwnerKind.Expr:
                  parent3 = { kind: ParentKind.Expr, value: owner.value };
                  break;
                case FnOwnerKind.Stmt:
                  parent3 = { kind: ParentKind.Stmt, value: owner.value };
                  break;
                case FnOwnerKind.Type:
                case FnOwnerKind.None:
                  return false;
              }
            }
            break matched2;
          }
          default:
            return false;
        }
        parent3 = { kind: ParentKind.Expr, value: bound.propOwner[it] };
      }
      at = parent3;
    }
  }

  /** The build sees through these, and has bound names to what is inside. */
  laysOutModule(e: ExprId, call: CallId): boolean {
    const hir = this.files.hir(this.file);
    const bound = this.files.bound(this.file);
    const isInside = (given: FnId): boolean => {
      const start = hir.fns[given].start;
      return start >= hir.exprs[e].pos && start < hir.exprs[e].end;
    };
    const binding = bound.binding(hir.calls[call].callee);
    return (
      (binding.kind === BindingTag.Symbol && this.inputs.helpers.binding(this.file, binding.value) !== null) ||
      this.graph.innerModules(this.file).some(x => isInside(x))
    );
  }

  isRequested(site: ImportSiteKind): boolean {
    const siteAnswer = moduleGraphFindSiteAnswer(this.graph, this.file, site);
    if (!(siteAnswer !== null && siteAnswer.kind === SiteAnswerKind.Module)) return false;
    const target = siteAnswer.value;
    return (
      moduleGraphKind(this.graph, this.file) === ModuleKind.CommonJs ||
      moduleGraphRequests(this.graph, this.file).some(x => equalsModuleRef(x.target, target))
    );
  }

  find(edits: Pinned<Vec<Edit>>): void {
    const hir = this.files.hir(this.file);
    const bound = this.files.bound(this.file);
    const compiled = filesCompiled(this.files, this.file)!;
    // Of two edits of a place, the first counts.
    for (let i = 0; i < hir.classes.length; i++) {
      const it = hir.classes[i];
      if (!exprIdIsSome(it.extends_)) continue;
      if (this.isLeftOut({ kind: ParentKind.ClassExtends, value: i >>> 0 }, false)) {
        const edit = put(hir, bound, it.extends_, Buf.ofText("null"), false);
        if (edit !== null) edits.push(edit);
      }
    }
    const all = hir.exprs;
    for (let i = 0; i < all.length; i++) {
      const e = i >>> 0;
      const kind = all[i].kind;
      let isHollow: boolean;
      if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
        const call = kind.value;
        isHollow = hir.calls[call].isPure && this.isLeftOut({ kind: ParentKind.Expr, value: e }, false) && !this.laysOutModule(e, call);
      } else if (kind.kind === ExprKindTag.Jsx) {
        const element = kind.value;
        const callee = jsxCallee(hir, compiled.jsxMode, element);
        const isUnasked = callee.kind === JsxCalleeKind.Import && !this.isRequested(jsxImportSiteKind(callee.value));
        isHollow = compiled.analysis.decisions.isDeadExpr(e) || this.isLeftOut({ kind: ParentKind.Expr, value: e }, isUnasked);
      } else {
        isHollow = false;
      }
      const edit = isHollow ? put(hir, bound, e, Buf.ofText("0"), false) : undefined;
      const edit2 = edit !== undefined ? edit : null;
      if (edit2 !== null) edits.push(edit2);
    }
  }
}

function startsWithName(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  for (;;) {
    const key = fileInMemberKey(hir, e);
    if (key === null) break;
    const object = key[0];
    e = fileInSkipTypeAssertions(hir, object);
  }
  if (hir.exprs[e].kind.kind === ExprKindTag.Ident) return true;
  return false;
}

/** Members of enums get their values, and so do those that read them, which are given back. */
function settleEnums(files: Files, graph: ModuleGraph, file: FileId, edits: Pinned<Vec<Edit>>): Vec<[ExprId, Constant]> {
  const hir = files.hir(file);
  const known = KnownMemberValues.default();
  const inPlace = pinned(new Vec<[u32, Constant]>());
  const members = KnownObjects.new(files, graph, known);
  const end = hir.exprs.length;
  for (let e = 0; e < end; e++) {
    const kind = hir.exprs[e].kind;
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) continue;
    const membersRead = members.findRead(file, e);
    const read = membersRead !== null && membersRead.validity === Validity.Always && startsWithName(hir, e) ? membersRead : null;
    if (read !== null) inPlace.push([e, read.value]);
  }
  for (const item of inPlace.all()) {
    const edit = settle(files, file, item[0], { kind: DecisionKind.Constant, value: item[1] });
    if (edit === null) continue;
    edits.push(edit);
  }
  const list = hir.enumMembers;
  const enumMembers: Lasting<EnumMember[]> = list !== null ? list.all() : [];
  for (let at = 0; at < enumMembers.length; at++) {
    const it = enumMembers[at];
    const value = members.findValueInPlace(file, at >>> 0);
    if (value === null) continue;
    if (exprIdIsSome(it.init)) {
      const edit = settle(files, file, it.init, { kind: DecisionKind.Constant, value });
      if (edit !== null) edits.push(edit);
    } else {
      const text = pinned(Buf.of(SETTLE_ENUMS_TABLE));
      printData(constantToDataValue(value), files.atoms, text);
      edits.push(new Edit(/* start */ it.loc.end, it.loc.end, text, /* isOptional */ false));
    }
  }
  return inPlace.moved();
}

/** The statements that bring the eager entries of `import.meta.glob` have no text yet. */
function headOfGlobs(files: Files, file: FileId): Edit | null {
  const hir = files.hir(file);
  const text = pinned(new Buf());
  const atoms = files.atoms;
  const named = (local: SemaAtom): Pinned<Buf> | null => {
    const rest = stripPrefix(atoms.bytes(local), "%glob:");
    return rest !== null ? concat(letters("$glob$"), rest) : null;
  };
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    if (hir.stmts[s].loc.end !== 0) break;
    const kind = hir.stmts[s].kind;
    if (kind.kind === StmtKindTag.ImportEquals) {
      const it = kind.value;
      const list = hir.importEquals;
      const local = named((list !== null ? list.all() : [])[it].name);
      const importEquals = hir.importEquals;
      const importEqualsTarget: ImportEqualsTarget = (importEquals !== null ? importEquals.all() : [])[it].target;
      if (!(local !== null && importEqualsTarget.kind === ImportEqualsTargetKind.Require)) continue;
      const name = importEqualsTarget.value;
      text.add(concat(letters("var "), local.bytes(), letters("=import.meta.require(")).bytes());
      printString(atoms.bytes(name), text);
      text.addShort(0x3b29n, 2);
    } else if (kind.kind === StmtKindTag.Import) {
      const it = kind.value;
      const self = hir.imports[it].named;
      const self2 = hir.imports[it].named;
      const fromStart = self2.start;
      const end = (self2.start + self2.len) >>> 0;
      const importSpecId = fromStart < end ? importSpecIdFrom(fromStart) : null;
      const local = named(importSpecId !== null ? hir.importSpecs[importSpecId].local : hir.imports[it].namespace);
      if (local === null) continue;
      text.add(importSpecId !== null ? letters("import{") : letters("import*"));
      const all: Lasting<u32[]> = importSpecId !== null ? [importSpecId] : [];
      for (const item of all) printString(atoms.bytes(hir.importSpecs[item].imported), text);
      text.add(concat(letters("as "), local.bytes(), importSpecId !== null ? letters("}from") : letters(" from")).bytes());
      printString(atoms.bytes(hir.imports[it].spec), text);
      const attributes = exprIdSome(hir.imports[it].attributes);
      const kind2 = attributes !== null ? fileInImportAttribute(hir, attributes, KNOWN_type) : null;
      if (kind2 !== null) {
        text.addText("with{type:");
        printString(atoms.bytes(kind2), text);
        text.push(ch("}"));
      }
      text.push(ch(";"));
    }
  }
  const range2 = hir.body.range();
  const ids = hir.ids;
  const [from2, to2] = range2;
  let first: u32 | null = null;
  for (let i = from2; i < to2; i++) {
    const s = stmtIdFrom(ids[i]);
    if (hir.stmts[s].loc.end > 0 && hir.stmts[s].kind.kind !== StmtKindTag.Directive) {
      first = s;
      break;
    }
  }
  if (first === null) return null;
  return text.length !== 0 ? new Edit(hir.stmts[first].start, /* end */ hir.stmts[first].start, text, /* isOptional */ false) : null;
}

/** What there is to say about a file, and the patterns that are none but never run */
export function remarks(
  checker: Checker,
  files: Files,
  file: FileId,
  options: RemovableOptions,
): [Pinned<DiagnosticBuffer>, Pinned<Vec<ExprId>>] {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const decisions = filesAnalysis(files, file).decisions;
  const atoms = files.atoms;
  const said = DiagnosticBuffer.default();
  const idle = pinned(new Vec<u32>());
  let leftOut: Pinned<Vec<ExprId>> | null = null;
  const all = hir.exprs;
  for (let i = 0; i < all.length; i++) {
    const e = i >>> 0;
    const it = all[i];
    const span = (): Span => Span.ofNode(hir, file, { kind: NodeDataKind.Expr, value: e });
    const kind = it.kind;
    switch (kind.kind) {
      case ExprKindTag.Regex: {
        const { pattern, flags } = kind;
        const sentence = errorInPattern(cowDeref_U8s(regexpPatternAsPrinted(atoms.bytes(pattern))), atoms.bytes(flags));
        if (sentence === null) continue;
        const find = (): Pinned<Vec<ExprId>> => {
          const removable = Removable.new(files, file, options);
          return removable !== null ? removableFindRegexpLiteralsLeftOut(removable) : new Vec<u32>();
        };
        let isDeadExpr = decisions.isDeadExpr(e);
        if (!isDeadExpr) {
          if (leftOut === null) leftOut = find();
          isDeadExpr = !(searchBy(leftOut.all(), x => exprIdCmp(x, e)) instanceof ThrownUsize);
        }
        if (isDeadExpr) idle.push(e);
        else said.report(CodesCode.InvalidRegExp, span(), [sentence.bytes()]);
        continue;
      }
      case ExprKindTag.Ident:
        if (kind.value === ShadowRealm && !decisions.isDeadExpr(e) && bound.binding(e).kind === BindingTag.Free) {
          const parentOfExpr = bound.parentOfExpr(e);
          done3: {
            if (parentOfExpr.kind === ParentKind.Expr) {
              const above = parentOfExpr.value;
              const kind = hir.exprs[above].kind;
              if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof) break done3;
            }
            said.report(CodesCode.ShadowRealmIsAbsent, new Span(file, it.pos, it.pos), []);
          }
          continue;
        }
        break;
      case ExprKindTag.Dot:
        if (kind.name === KNOWN_arguments || kind.name === caller) {
          const obj = kind.obj;
          const name = kind.name;
          if (!decisions.isDeadExpr(e)) {
            const of = typeOfExpr(checker, file, obj);
            if (listDeref<SigId>(signatures(checker, of, false)).length !== 0)
              said.report(CodesCode.FunctionIntrospection, span(), [atoms.bytes(name)]);
            continue;
          }
        }
        break;
    }
  }
  return [said, idle];
}

/** The text alone tells what it comes to. */
function isEvident(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  atoms: Pinned<Interner>,
  e: ExprId,
  decision: Decision,
): boolean {
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Ident:
      if (kind.value === KNOWN_undefined || kind.value === KNOWN_NaN || kind.value === KNOWN_Infinity) return true;
      return bound.binding(e).kind === BindingTag.Symbol && decision.kind === DecisionKind.Constant;
    case ExprKindTag.Call: {
      const call = kind.value;
      const kind2 = hir.exprs[hir.calls[call].callee].kind;
      if (kind2.kind === ExprKindTag.Dot) {
        const bytes = atoms.bytes(kind2.name);
        if (isText(bytes, "charCodeAt") || isText(bytes, "split") || isText(bytes, "join")) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

export function isDough(files: Files, file: FileId): boolean {
  const hir = files.hir(file);
  const range = hir.body.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom >= to) return false;
  const s = stmtIdFrom(ids[rangeFrom]);
  const text = cowDeref_U8s(hir.text).subarray(hir.stmts[s].start);
  return hir.stmts[s].kind.kind === StmtKindTag.Directive && (startsWithText(text, '"use dough"') || startsWithText(text, "'use dough'"));
}

/** The file at that path can be compiled in its place. */
export function isAsWritten(files: Files, file: FileId, path: Bytes): boolean {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const atoms = files.atoms;
  const holds = isDough(files, file) && (hir.textsWrittenByLoader !== null ? hir.textsWrittenByLoader.all() : []).length === 0;
  if (!(holds && filesAnalysis(files, file).decisions.decided.every(x => isEvident(hir, bound, atoms, x[0], x[1])))) return false;
  const result = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
  return !(result instanceof ThrownSysErrorError) && isSame(result.bytes(), cowDeref_U8s(hir.text).subarray(0, fileInWrittenTextEnd(hir)));
}

export function ofCode(
  files: Files,
  graph: ModuleGraph,
  file: FileId,
  inputs: Pinned<LoweringInputs>,
  idle: Lasting<ExprId[]>,
  path: Bytes,
): LinkUnit {
  const hir = files.hir(file);
  const decisions = filesAnalysis(files, file).decisions;
  const loading = pinned(textsLoading(files, file));
  const all = decisions.decided;
  const edits = pinned(new Vec<Edit>());
  for (const item of all) {
    const edit = settle(files, file, item[0], item[1]);
    if (edit === null) continue;
    edits.push(edit);
  }
  for (const item of idle) {
    edits.push(new Edit(/* start */ hir.exprs[item].pos, hir.exprs[item].end, Buf.ofText("/./"), /* isOptional */ false));
  }
  const list = hir.textsWrittenByLoader;
  const textWrittenByLoaders: Lasting<TextWrittenByLoader[]> = list !== null ? list.all() : [];
  for (const textWrittenByLoader of textWrittenByLoaders) {
    edits.push(
      new Edit(
        textWrittenByLoader.start,
        textWrittenByLoader.end,
        Buf.of(files.atoms.bytes(textWrittenByLoader.text)),
        /* isOptional */ false,
      ),
    );
  }
  const before = edits.length;
  new Hollows(files, graph, inputs, file).find(edits);
  const isAsWritten2 = edits.length === before && isAsWritten(files, file, path);
  const inPlace = pinned(settleEnums(files, graph, file, edits));
  const head = headOfGlobs(files, file);
  if (head !== null) edits.push(head);
  const range = hir.body.range();
  const ids = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(ids[i]);
    if (hir.stmts[s].loc.end <= 0) continue;
    const other = siteOf(hir, s);
    if (!(other !== null && searchBy(loading.all(), x => importSiteKindCmp(x, other)) instanceof ThrownUsize)) continue;
    edits.push(new Edit(hir.stmts[s].start, hir.stmts[s].loc.end, Buf.ofText(";"), /* isOptional */ false));
  }
  const [made, places]: [Pinned<Buf>, Pinned<Vec<[u32, u32, u32]>>] = edited(
    cowDeref_U8s(hir.text).subarray(0, fileInWrittenTextEnd(hir)),
    edits,
  );
  const cuts =
    inputs.showsFunctions && hir.fns.length !== 0
      ? pinned(textsCuts(cowDeref_U8s(hir.text), shownOtherwise(files, graph, file, inPlace.all()), made.bytes(), places.all()))
      : pinned(new Buf());
  return new LinkUnit(file, /* text */ made, cuts, /* isLeftOut */ false, /* isRefused */ false, isAsWritten2);
}

const TEXTS_NOTHING: Bytes = bytesOf("$left_out");

/** In the place of the text: what is thrown, where, and with which words */
export function throwing(file: FileId, sentence: Bytes): LoweredUnit {
  const base = pinned(lowered(file, concat(letters("SyntaxError 0 0 0 0 "), sentence), new Buf(), false, true));
  return new LoweredUnit(
    base.unit,
    base.diagnostics.moved(),
    base.queries.copy(),
    base.functionsLowered,
    base.valuesLowered,
    base.knownHelpers,
    base.functionSourcesReparsed,
    base.writtenFunctionNames.moved(),
    /* thrownAtLoad */ Buf.of(sentence),
  );
}

export function unread(files: Files, file: FileId, shown: Bytes): Pinned<LoweredUnit> | null {
  const source = parsedSource(files, file);
  if (source === null) return null;
  const sourceFailure = source.parseFailure;
  if (sourceFailure === null) return null;
  const failure = sourceFailure.bytes();
  const refusedAt = source.refusedAt;
  if (refusedAt === null) return lowered(file, Buf.ofText("ResolveMessage 0 0 0 0 "), new Buf(), false, true);
  const [loader, at] = refusedAt;
  const class_ = loader === Loader.Json ? "SyntaxError" : "BuildMessage";
  const text = pinned(Buf.ofText(`${class_} ${at.line} ${at.column} ${at.offset} ${at.length} `));
  if (isSame(failure, JSON_PARSE_ERROR_FOR_BLANK_TEXT)) text.add(failure);
  else text.add(concat(letters('"'), shown, letters('" could not be parsed as '), bytesOf(typeAttributeOf(loader))).bytes());
  return lowered(file, text, new Buf(), false, true);
}

function namesAsked(files: Files, graph: ModuleGraph, isWanted: (a: FileId) => boolean): Vec<[FileId, Bytes]> {
  const asked = pinned(new Vec<[u32, Bytes]>());
  for (const file of files.codeGraph.compiledFiles) {
    const hir = files.hir(file);
    const atoms = files.atoms;
    const importSites = filesAnalysis(files, file).importSites;
    const siteAnswers = answers(files, graph, file).all();
    const count = Math.min(importSites.length, siteAnswers.length);
    for (let i = 0; i < count; i++) {
      const site = importSites[i];
      const answer = siteAnswers[i];
      if (!(
        answer !== null &&
        answer.kind === SiteAnswerKind.Module &&
        (answer.value.kind === ModuleRefKind.File || answer.value.kind === ModuleRefKind.Facade)
      ))
        continue;
      const target = answer.value.value;
      const kind = site.kind;
      if (isWanted(target)) {
        if (kind.kind === ImportSiteKindTag.Import) {
          const import_ = kind.value;
          const self = hir.imports[import_].named;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i2 = from; i2 < end; i2++) asked.push([target, atoms.bytes(hir.importSpecs[scopeIdFrom(i2)].imported)]);
        } else if (kind.kind === ImportSiteKindTag.ExportFrom) {
          const export_ = kind.value;
          const self = hir.exports[export_].items;
          const from = self.start;
          const end = (self.start + self.len) >>> 0;
          for (let i2 = from; i2 < end; i2++) asked.push([target, atoms.bytes(hir.exportSpecs[scopeIdFrom(i2)].local)]);
        } else {
          for (const item of moduleGraphJsxBindings(graph, file)) {
            if (!equalsImportSiteKind(jsxImportSiteKind(item[0]), kind)) continue;
            asked.push([target, jsxImportExportName(item[0])]);
          }
        }
      }
    }
  }
  return asked.moved();
}

function stubOfModule(files: Files, file: FileId, text: Pinned<Buf>): Vec<Bytes> {
  const hir = files.hir(file);
  const bound = files.bound(file);
  const handedOn = pinned(new Vec<u32>());
  const loading = pinned(textsLoading(files, file));
  const atoms = files.atoms;
  const isImported = (name: SemaAtom): boolean => {
    return hir.importSpecs.some(x => x.local === name) || hir.imports.some(x => x.default_ === name || x.namespace === name);
  };
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const s = stmtIdFrom(all[i]);
    if (fileInIsErasedStatement(hir, s)) continue;
    const other = siteOf(hir, s);
    if (other !== null && !(searchBy(loading.all(), x => importSiteKindCmp(x, other)) instanceof ThrownUsize)) {
      text.add(cowDeref_U8s(hir.text).subarray(hir.stmts[s].start, hir.stmts[s].loc.end));
      text.addShort(0xa3bn, 2);
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ExportNamed) {
        const export_ = kind.value;
        const self = hir.exports[export_].items;
        const fromStart = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i2 = fromStart; i2 < end; i2++) handedOn.push(hir.exportSpecs[exportSpecIdFrom(i2)].exported);
      } else if (kind.kind === StmtKindTag.ExportStar) {
        handedOn.push(kind.alias);
      }
    } else {
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.ExportNamed) {
        const export_ = kind.value;
        const self = hir.exports[export_].items;
        const fromStart = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i2 = fromStart; i2 < end; i2++) {
          const item = exportSpecIdFrom(i2);
          if (!(!hir.exportSpecs[item].typeOnly && isImported(hir.exportSpecs[item].local))) continue;
          exportAs(atoms.bytes(hir.exportSpecs[item].local), atoms.bytes(hir.exportSpecs[item].exported), text);
          handedOn.push(hir.exportSpecs[item].exported);
        }
      }
    }
  }
  const table = bound.table(bound.symbol(bound.fileSymbol).exports);
  const vec = pinned(new Vec<Bytes>());
  for (const item of table) {
    if (!((bound.symbolFlags(item[1]) & (SYM_FLAGS_VALUE | SYM_FLAGS_ALIAS)) !== 0 && !handedOn.all().includes(item[0]))) continue;
    vec.push(atoms.bytes(item[0]));
  }
  return vec.moved();
}

/** A file that is left out does not run. It hands on what it imports, and has the names that code which never runs asks for. Data may be read. */
export function stubs(files: Files, graph: ModuleGraph, leftOut: Lasting<FileId[]>): Vec<[FileId, Pinned<Buf>]> {
  const hasRow = (file: FileId): boolean => moduleGraphFindRow(graph, file) !== null;
  const isCommon = (file: FileId): boolean => moduleGraphKind(graph, file) === ModuleKind.CommonJs;
  const isWanted = (file: FileId): boolean => !(searchBy(leftOut, x => fileIdCmp(x, file)) instanceof ThrownUsize) && isCommon(file);
  const asked = leftOut.length === 0 ? pinned(new Vec<[u32, Bytes]>()) : pinned(namesAsked(files, graph, isWanted));
  const stub = (file: FileId): Pinned<Buf> => {
    const text = pinned(new Buf());
    for (const item of [letters("var "), TEXTS_NOTHING, letters(";\n")] as const) text.add(item);
    const common = isCommon(file);
    let names: Pinned<Vec<Bytes>>;
    if (common) {
      const bytess = asked.all();
      const bytess2: Lasting<Bytes[]> = [letters("default")];
      const vec = pinned(new Vec<Bytes>());
      for (const item of bytess) {
        if (item[0] !== file) continue;
        vec.push(item[1]);
      }
      for (const item of [letters("default")] as const) vec.push(item);
      names = vec;
    } else {
      names = stubOfModule(files, file, text);
    }
    sortPart(names.room, 0, names.length, (x, y) => orderOfBytes(x, y));
    names.dedup((x, y) => isSame(x, y));
    for (const item of names.all()) exportAs(TEXTS_NOTHING, item, text);
    return text;
  };
  const isData = (file: FileId): boolean => {
    if (moduleGraphKind(graph, file) !== ModuleKind.Data) return false;
    const source = parsedSource(files, file);
    return source === null || source.parseFailure === null;
  };
  const text = (file: FileId): Pinned<Buf> => {
    if (isData(file)) return ofData(files, file, []);
    return stub(file);
  };
  const all = pinned(new Vec<[u32, Pinned<Buf>]>());
  for (const item of leftOut) {
    if (!hasRow(item)) continue;
    all.push([item, text(item)]);
  }
  return all.moved();
}
