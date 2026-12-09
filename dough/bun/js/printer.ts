import { ch } from "dough";
import { NOTHING, Vec8, bytesOf } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { BytesMap, IntMap } from "../rust/maps.ts";
import { NO_REF, keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { SourceMapBuilder } from "./base/source-map.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import {
  Level,
  OpCode,
  OpInfo,
  TABLE,
  levelGte,
  levelSub,
  opCodeIsLeftAssociative,
  opCodeIsRightAssociative,
  opCodeUnaryAssignTarget,
  opTableGetPtrConst,
} from "./ast-op.ts";
import { Target } from "./ast-target.ts";
import { ImportRecord } from "./ast-import-record.ts";
import { Format, ModuleType } from "./options-types-bundle-enums.ts";
import { SImport } from "./ast-s.ts";
import { Arg, Property } from "./ast-g.ts";
import { Indentation, IndentationCharacter, PropertyFlag } from "./ast.ts";
import { CommonJSNamedExport } from "./ast-result.ts";
import { EBinary } from "./ast-e.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { Renamer } from "./printer-renamer.ts";
import { BProperty } from "./ast-b.ts";
import { ArrayBinding, AssignTarget, Case, ClauseItem } from "./ast-nodes.ts";
import type { InlinedEnumValueDecoded } from "./ast-nodes.ts";
import { addSourceMappingForName, nameForSymbol, printInternalBunImport, printSpaceBeforeIdentifier, symbols } from "./printer-2.ts";
import { printExpr } from "./printer-4.ts";
import { printSpaceBeforeOperator } from "./printer-5.ts";
import { printIdentifier } from "./printer-8.ts";

const BYTES_GLOBALTHIS_DOT_BUN = bytesOf("globalThis.Bun");

/** For support JavaScriptCore */
export const ASCII_ONLY_ALWAYS_ON_UNLESS_MINIFYING = true;

export function bestQuoteCharForStringU8(str: Uint8Array, allowBacktick: boolean): u8 {
  let singleCost: usize = 0;
  let doubleCost: usize = 0;
  let backtickCost: usize = 0;
  let i: usize = 0;
  const n = Math.min(str.length, 1024);
  while (i < n) {
    // Loop invariant `i < n ≤ str.len()`; LLVM elides the bounds check.
    switch (str[i]) {
      case ch("'"):
        singleCost++;
        break;
      case ch('"'):
        doubleCost++;
        break;
      case ch("`"):
        backtickCost++;
        break;
      case ch("\n"):
        singleCost++;
        doubleCost++;
        break;
      case ch("\\"):
        i++;
        break;
      case ch("$"):
        if (i + 1 < str.length && str[i + 1] === ch("{")) backtickCost++;
        break;
    }
    i++;
  }
  if (allowBacktick && backtickCost < Math.min(singleCost, doubleCost)) return ch("`");
  if (singleCost < doubleCost) return ch("'");
  return ch('"');
}

export function bestQuoteCharForStringU16(str: Uint16Array, allowBacktick: boolean): u8 {
  let singleCost: usize = 0;
  let doubleCost: usize = 0;
  let backtickCost: usize = 0;
  let i: usize = 0;
  const n = Math.min(str.length, 1024);
  while (i < n) {
    // Loop invariant `i < n ≤ str.len()`; LLVM elides the bounds check.
    switch (str[i]) {
      case ch("'"):
        singleCost++;
        break;
      case ch('"'):
        doubleCost++;
        break;
      case ch("`"):
        backtickCost++;
        break;
      case ch("\n"):
        singleCost++;
        doubleCost++;
        break;
      case ch("\\"):
        i++;
        break;
      case ch("$"):
        if (i + 1 < str.length && str[i + 1] === ch("{")) backtickCost++;
        break;
    }
    i++;
  }
  if (allowBacktick && backtickCost < Math.min(singleCost, doubleCost)) return ch("`");
  if (singleCost < doubleCost) return ch("'");
  return ch('"');
}

export class PrintOptions implements Value {
  constructor(
    public bundling: boolean,
    public toCommonjsRef: SymbolRef,
    public toEsmRef: SymbolRef,
    /** `__preload`: when set, an `import()` of a chunk is printed as `(__preload(chunkId), import(path))`. */
    public modulePreloadRef: SymbolRef,
    public requireRef: SymbolRef | null,
    public importMetaRef: SymbolRef,
    public hmrRef: SymbolRef,
    public indent: Indentation,
    public target: Target,
    /**
     * Borrowed from `BundledAst.commonjs_named_exports`; the printer only
     * reads from it.
     */
    public commonjsNamedExports: BytesMap<CommonJSNamedExport> | null,
    public commonjsNamedExportsDeoptimized: boolean,
    public commonjsModuleExportsAssignedDeoptimized: boolean,
    public commonjsNamedExportsRef: SymbolRef,
    public commonjsModuleRef: SymbolRef,
    public minifyWhitespace: boolean,
    public minifyIdentifiers: boolean,
    public minifySyntax: boolean,
    public printDceAnnotations: boolean,
    public inlineRequireAndImportErrors: boolean,
    /**
     * A bundler renamer named every symbol. Those renamers reserve `NaN`,
     * `Infinity` and `undefined`, so the printer may emit those globals as
     * bare identifiers without a user binding shadowing them.
     */
    public hasRunSymbolRenamer: boolean,
    /** Module type of the file being printed. `Esm` prints `__toESM(.., 1)`, which ignores `__esModule`. */
    public inputModuleType: ModuleType,
    public moduleType: Format,
    /**
     * Borrowed from `LinkerGraph.ts_enums` (one shared map for the whole
     * bundle); the printer only reads from it.
     */
    public tsEnums: IntMap<BytesMap<InlinedEnumValueDecoded>> | null,
    /**
     * Borrowed from `LinkerGraph.import_member_bindings`: `X.name` property
     * reads the linker bound straight to an export (see `E::Dot::is_import_property_use`).
     */
    public importMemberBindings: IntMap<BytesMap<SymbolRef>> | null,
    /**
     * Some `import()` / `require()` in this file reads through import items,
     * so a pattern may bind one (see `Symbol::is_bound_import_item`).
     */
    public hasDynamicImportItems: boolean,
    public mangledProps: IntMap<Bytes> | null,
  ) {}

  requireOrImportMetaForSource(id: u32, wasUnwrappedRequire: boolean): RequireOrImportMeta {
    return RequireOrImportMeta.initial();
  }

  static initial(): PrintOptions {
    return new PrintOptions(
      false,
      NO_REF,
      NO_REF,
      NO_REF,
      null,
      NO_REF,
      NO_REF,
      Indentation.initial(),
      Target.Browser,
      null,
      false,
      false,
      NO_REF,
      NO_REF,
      false,
      false,
      false,
      true,
      true,
      false,
      ModuleType.Unknown,
      Format.Esm,
      null,
      null,
      false,
      null,
    );
  }
}

export class TopLevelAndIsExport implements Value {
  constructor(readonly isExport: boolean) {}

  static initial(): TopLevelAndIsExport {
    return new TopLevelAndIsExport(false);
  }
}

class RequireOrImportMeta implements Value {
  constructor(
    readonly wrapperRef: SymbolRef,
    public exportsRef: SymbolRef,
    readonly isWrapperAsync: boolean,
    readonly wasUnwrappedRequire: boolean,
  ) {}

  static initial(): RequireOrImportMeta {
    return new RequireOrImportMeta(NO_REF, NO_REF, false, false);
  }
}

export function isIdentifierOrNumericConstantOrPropertyAccess(expr: Expr): boolean {
  const data = expr.data;
  switch (data.kind) {
    case ExprTag.EIdentifier:
    case ExprTag.EDot:
    case ExprTag.EIndex:
      return true;
    case ExprTag.EImportIdentifier:
    case ExprTag.ECommonjsExportIdentifier:
    case ExprTag.ESpecial:
    case ExprTag.ERequireCallTarget:
    case ExprTag.ERequireResolveCallTarget:
    case ExprTag.ERequireMain:
    case ExprTag.EImportMeta:
    case ExprTag.EImportMetaMain:
    case ExprTag.EUndefined:
      return true;
    case ExprTag.EInlinedEnum: {
      const e = data.value;
      return isIdentifierOrNumericConstantOrPropertyAccess(e.value);
    }
    case ExprTag.ENumber: {
      const e = data.value;
      return Math.abs(e) === Infinity || Number.isNaN(e);
    }
    default:
      return false;
  }
}

export const enum ExprFlag {
  ForbidCall,
  ForbidIn,
  HasNonOptionalChainParent,
  ExprResultIsUnused,
  IsFollowedByOf,
}

export function exprFlagNone(): u8 {
  "use inline";
  return 0;
}

export function exprFlagForbidCall(): u8 {
  "use inline";
  return 1 << ExprFlag.ForbidCall;
}

export function exprFlagHasNonOptionalChainParent(): u8 {
  "use inline";
  return 1 << ExprFlag.HasNonOptionalChainParent;
}

export function exprFlagExprResultIsUnused(): u8 {
  "use inline";
  return 1 << ExprFlag.ExprResultIsUnused;
}

export function exprFlagIsFollowedByOf(): u8 {
  "use inline";
  return 1 << ExprFlag.IsFollowedByOf;
}

export const enum ClauseItemAs {
  Import,
  Var,
  Export,
  ExportFrom,
}

/**
 * Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
 * free fn (vs. calling `.slice()` inline); the printer only ever reads these.
 */
export function sliceOfStmt(p: Fixed<Stmt>): Fixed<Stmt> {
  "use inline";
  return p;
}

/**
 * Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
 * free fn (vs. calling `.slice()` inline); the printer only ever reads these.
 */
export function sliceOfCase(p: Fixed<Case>): Fixed<Case> {
  "use inline";
  return p;
}

/**
 * Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
 * free fn (vs. calling `.slice()` inline); the printer only ever reads these.
 */
export function sliceOfBProperty(p: Fixed<BProperty>): Fixed<BProperty> {
  "use inline";
  return p;
}

/**
 * Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
 * free fn (vs. calling `.slice()` inline); the printer only ever reads these.
 */
export function sliceOfArrayBinding(p: Fixed<ArrayBinding>): Fixed<ArrayBinding> {
  "use inline";
  return p;
}

/**
 * Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
 * free fn (vs. calling `.slice()` inline); the printer only ever reads these.
 */
export function sliceOfClauseItem(p: Fixed<ClauseItem>): Fixed<ClauseItem> {
  "use inline";
  return p;
}

/**
 * Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
 * free fn (vs. calling `.slice()` inline); the printer only ever reads these.
 */
export function sliceOfProperty(p: Fixed<Property>): Fixed<Property> {
  "use inline";
  return p;
}

/**
 * Re-borrow an arena-owned `StoreSlice<T>` for the print pass. Kept as a
 * free fn (vs. calling `.slice()` inline); the printer only ever reads these.
 */
export function sliceOfArg(p: Fixed<Arg>): Fixed<Arg> {
  "use inline";
  return p;
}

/** `EnumSet<T>` field-style mutation helper. */
export function setFlagPropertyFlag(set: u8, flag: PropertyFlag, on: boolean): u8 {
  "use inline";
  if (on) {
    set |= 1 << flag;
    return set;
  }
  set &= ~(1 << flag);
  return set;
}

/** `fn NewPrinter(...) type` → generic struct. */
export class Printer {
  constructor(
    readonly asciiOnly: boolean,
    readonly isBunPlatform: boolean,
    readonly generateSourceMap: boolean,
    readonly importRecords: Fixed<ImportRecord>,
    public needsSemicolon: boolean,
    public stmtStart: i32,
    readonly options: PrintOptions,
    public exportDefaultStart: i32,
    public arrowExprStart: i32,
    public forOfInitStart: i32,
    public prevOp: OpCode,
    public prevOpEnd: i32,
    public prevNumEnd: i32,
    public prevRegExpEnd: i32,
    public writer: Vec8,
    readonly renamer: Renamer,
    public prevStmtTag: StmtTag,
    readonly sourceMapBuilder: SourceMapBuilder,
    public temporaryBindings: BProperty[],
    public binaryExpressionStack: BinaryExpressionPrinter[],
    public stackOverflowed: boolean,
    public wasLazyExport: boolean,
  ) {}

  contents: Bytes = NOTHING;
}

/**
 * The handling of binary expressions is convoluted because we're using
 * iteration on the heap instead of recursion on the call stack to avoid
 * stack overflow for deeply-nested ASTs. See the comments for the similar
 * code in the JavaScript parser for details.
 */
export class BinaryExpressionPrinter implements Value {
  constructor(
    readonly e: EBinary,
    readonly level: Level,
    public flags: u8,
    public leftLevel: Level,
    public leftFlags: u8,
    public entry: OpInfo,
    public wrap: boolean,
    public rightLevel: Level,
  ) {}
}

export function binaryCheckAndPrepare(printer: Printer, v: BinaryExpressionPrinter): boolean {
  const e = v.e;
  const entry = opTableGetPtrConst(TABLE, e.op);
  const eLevel: Level = entry.level;
  v.entry = entry;
  v.wrap = levelGte(v.level, eLevel) || (e.op === OpCode.BinIn && (v.flags & (1 << ExprFlag.ForbidIn)) !== 0);
  // Destructuring assignments must be parenthesized
  const n = printer.writer.length;
  if (n === printer.stmtStart || n === printer.arrowExprStart) {
    const data = e.left.data;
    if (data.kind === ExprTag.EObject) v.wrap = true;
  }
  if (v.wrap) {
    printer.writer.push(ch("("));
    v.flags |= 1 << ExprFlag.ForbidIn;
  }
  v.leftLevel = levelSub(eLevel, 1);
  v.rightLevel = levelSub(eLevel, 1);
  if (opCodeIsRightAssociative(e.op)) v.leftLevel = eLevel;
  if (opCodeIsLeftAssociative(e.op)) v.rightLevel = eLevel;
  if (e.op === OpCode.BinNullishCoalescing) {
    const data = e.left.data;
    if (data.kind === ExprTag.EBinary) {
      const left = data.value;
      if (left.op === OpCode.BinLogicalAnd || left.op === OpCode.BinLogicalOr) v.leftLevel = Level.Prefix;
    }
    const data2 = e.right.data;
    if (data2.kind === ExprTag.EBinary) {
      const right = data2.value;
      if (right.op === OpCode.BinLogicalAnd || right.op === OpCode.BinLogicalOr) v.rightLevel = Level.Prefix;
    }
  } else if (e.op === OpCode.BinPow) {
    const data = e.left.data;
    switch (data.kind) {
      case ExprTag.EUnary: {
        const left = data.value;
        if (opCodeUnaryAssignTarget(left.op) === AssignTarget.None) v.leftLevel = Level.Call;
        break;
      }
      case ExprTag.EAwait:
      case ExprTag.EUndefined:
      case ExprTag.ENumber:
        v.leftLevel = Level.Call;
        break;
      case ExprTag.EBoolean:
      case ExprTag.EBranchBoolean:
        if (printer.options.minifySyntax) v.leftLevel = Level.Call;
        break;
    }
  }
  // Special-case "#foo in bar"
  const data = e.left.data;
  if (data.kind === ExprTag.EPrivateIdentifier && e.op === OpCode.BinIn) {
    const private_ = data.value;
    const name = nameForSymbol(printer, private_);
    addSourceMappingForName(printer, e.left.loc, name, private_);
    printIdentifier(printer, name);
    binaryVisitRightAndFinish(printer, v);
    return false;
  }
  v.leftFlags = 0;
  if ((v.flags & (1 << ExprFlag.ForbidIn)) !== 0) v.leftFlags |= 1 << ExprFlag.ForbidIn;
  if (e.op === OpCode.BinComma) v.leftFlags |= 1 << ExprFlag.ExprResultIsUnused;
  return true;
}

export function binaryVisitRightAndFinish(printer: Printer, v: BinaryExpressionPrinter): void {
  const { e, entry } = v;
  let flags: u8 = 0;
  if (e.op !== OpCode.BinComma) printSpace(printer);
  if (entry.isKeyword) {
    printSpaceBeforeIdentifier(printer);
    printer.writer.add(entry.text);
  } else {
    printSpaceBeforeOperator(printer, e.op);
    printer.writer.add(entry.text);
    printer.prevOp = e.op;
    printer.prevOpEnd = printer.writer.length;
  }
  printSpace(printer);
  // The result of the right operand of the comma operator is unused if the caller doesn't use it
  if (e.op === OpCode.BinComma && (v.flags & (1 << ExprFlag.ExprResultIsUnused)) !== 0) flags |= 1 << ExprFlag.ExprResultIsUnused;
  if ((v.flags & (1 << ExprFlag.ForbidIn)) !== 0) flags |= 1 << ExprFlag.ForbidIn;
  printExpr(printer, e.right, v.rightLevel, flags);
  if (v.wrap) {
    printer.writer.push(ch(")"));
    return;
  }
}

export function unindent(printer: Printer): void {
  "use inline";
  printer.options.indent = printer.options.indent.withCount(Math.max(printer.options.indent.count - 1, 0));
}

export function indent(printer: Printer): void {
  "use inline";
  printer.options.indent = printer.options.indent.withCount(printer.options.indent.count + 1);
}

export function printIndent(printer: Printer): void {
  if (printer.options.indent.count === 0 || printer.options.minifyWhitespace) return;
  printer.writer.addTimes(
    printer.options.indent.character === IndentationCharacter.Space ? ch(" ") : ch("\t"),
    printer.options.indent.count * printer.options.indent.scalar,
  );
}

export function mangledPropName(printer: Printer, ref: SymbolRef): Bytes {
  const ref2 = symbols(printer).follow(ref);
  const mangledProps = printer.options.mangledProps;
  if (mangledProps !== null) {
    const name = mangledProps.get(keyOfRef(ref2));
    if (name !== null) return name;
  }
  return nameForSymbol(printer, ref2);
}

export function printSpace(printer: Printer): void {
  "use inline";
  if (!printer.options.minifyWhitespace) {
    printer.writer.push(ch(" "));
    return;
  }
}

export function printNewline(printer: Printer): void {
  "use inline";
  if (!printer.options.minifyWhitespace) {
    printer.writer.push(ch("\n"));
    return;
  }
}

export function printSemicolonAfterStatement(printer: Printer): void {
  "use inline";
  if (!printer.options.minifyWhitespace) {
    printer.writer.addText(";\n");
    return;
  }
  printer.needsSemicolon = true;
}

export function printSemicolonIfNeeded(printer: Printer): void {
  if (printer.needsSemicolon) {
    printer.writer.push(ch(";"));
    printer.needsSemicolon = false;
    return;
  }
}

export function printEquals(printer: Printer): void {
  if (printer.options.minifyWhitespace) {
    printer.writer.push(ch("="));
    return;
  }
  printer.writer.addText(" = ");
}

export function printGlobalBunImportStatement(printer: Printer, import_: SImport): void {
  if (!printer.isBunPlatform) unreachable();
  printInternalBunImport(printer, import_, BYTES_GLOBALTHIS_DOT_BUN);
}
