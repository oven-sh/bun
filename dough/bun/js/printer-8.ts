import { ch, fixedOf, int, u64 } from "dough";
import { Cursor, Vec8, indexOfText, isAllAscii, startsWithText, storeWtf8 } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { BytesMap } from "../rust/maps.ts";
import { hasStack } from "./base/failure.ts";
import { keyOfRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { SourceMapBuilder } from "./base/source-map.ts";
import { printNonNegative } from "./base/quoting.ts";
import { initialReservedNames } from "./by-hand.ts";
import { bmpEscape, isNegative } from "./base/text.ts";
import { charFreqCompile, charFreqDefault } from "./ast-char-freq.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import type { StmtData } from "./ast-stmt.ts";
import { Sym, SymbolKind, SymbolMap } from "./ast-symbol.ts";
import { Level, OpCode, levelGte, levelSub } from "./ast-op.ts";
import { Target } from "./ast-target.ts";
import { ImportRecord } from "./ast-import-record.ts";
import { LocalKind, SIf } from "./ast-s.ts";
import { BindingTag } from "./ast-binding.ts";
import { Decl } from "./ast-g.ts";
import { Source, locToNullable } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { Ast } from "./ast-result.ts";
import { eImportIdentifierCreate } from "./ast-e.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { MinifyRenamer, Renamer, StableSymbolCount, computeReservedNamesForScope } from "./printer-renamer.ts";
import { ExportsKind, InlinedEnumValueDecodedKind } from "./ast-nodes.ts";
import type { InlinedEnumValueDecoded } from "./ast-nodes.ts";
import { Scope } from "./ast-scope.ts";
import {
  ExprFlag,
  PrintOptions,
  Printer,
  TopLevelAndIsExport,
  bestQuoteCharForStringU8,
  exprFlagExprResultIsUnused,
  exprFlagNone,
  indent,
  printIndent,
  printNewline,
  printSemicolonAfterStatement,
  printSemicolonIfNeeded,
  printSpace,
  sliceOfBProperty,
  sliceOfStmt,
  unindent,
} from "./printer.ts";
import { addSourceMapping, printBlock, printDecls, printSpaceBeforeIdentifier, printStringCharactersUtf8, symbols } from "./printer-2.ts";
import { checkStackOverflow } from "./printer-3.ts";
import { printExpr } from "./printer-4.ts";
import { printSpaceBeforeOperator } from "./printer-5.ts";
import { printStmt } from "./printer-7.ts";

export function printImportRecordPath(printer: Printer, importRecord: ImportRecord): void {
  const quote = bestQuoteCharForStringU8(importRecord.path.text, false);
  printer.writer.push(quote);
  printStringCharactersUtf8(printer, importRecord.path.text, quote);
  printer.writer.push(quote);
}

export function printDisabledImport(printer: Printer): void {
  "use inline";
  printer.writer.addText(printer.options.minifyWhitespace ? "(()=>({}))" : "(() => ({}))");
}

export function printForLoopInit(printer: Printer, initSt: Stmt, extraFlags: u8): void {
  const data = initSt.data;
  switch (data.kind) {
    case StmtTag.SExpr: {
      const s = data.value;
      printExpr(printer, s.value, Level.Lowest, (1 << ExprFlag.ForbidIn) | (1 << ExprFlag.ExprResultIsUnused) | extraFlags);
      return;
    }
    case StmtTag.SLocal: {
      const s = data.value;
      const flags = 1 << ExprFlag.ForbidIn;
      printDecls(printer, s.kind, s.decls, flags, TopLevelAndIsExport.initial());
      return;
    }
    case StmtTag.SEmpty:
      return;
    default:
      unreachable();
  }
}

export function printIf(printer: Printer, s: SIf, loc: Loc): void {
  // `else if` chains recurse here directly without passing through
  // `print_stmt`, so they need their own guard.
  if (!hasStack()) {
    printer.stackOverflowed = true;
    return;
  }
  printSpaceBeforeIdentifier(printer);
  addSourceMapping(printer, loc);
  printer.writer.addText("if");
  printSpace(printer);
  printer.writer.push(ch("("));
  printExpr(printer, s.test, Level.Lowest, exprFlagNone());
  printer.writer.push(ch(")"));
  const data = s.yes.data;
  if (data.kind === StmtTag.SBlock) {
    const block = data.value;
    printSpace(printer);
    printBlock(printer, s.yes.loc, sliceOfStmt(block.stmts), block.closeBraceLoc);
    if (s.no !== null) {
      printSpace(printer);
    } else {
      printNewline(printer);
    }
  } else if (wrapToAvoidAmbiguousElse(s.yes.data)) {
    printSpace(printer);
    printer.writer.push(ch("{"));
    printNewline(printer);
    indent(printer);
    printStmt(printer, s.yes);
    unindent(printer);
    printer.needsSemicolon = false;
    printIndent(printer);
    printer.writer.push(ch("}"));
    if (s.no !== null) {
      printSpace(printer);
    } else {
      printNewline(printer);
    }
  } else {
    printNewline(printer);
    indent(printer);
    printStmt(printer, s.yes);
    unindent(printer);
    if (s.no !== null) printIndent(printer);
  }
  const noBlock = s.no;
  if (noBlock !== null) {
    printSemicolonIfNeeded(printer);
    printSpaceBeforeIdentifier(printer);
    addSourceMapping(printer, locToNullable(s.elseLoc) ?? noBlock.loc);
    printer.writer.addText("else");
    const data2 = noBlock.data;
    if (data2.kind === StmtTag.SBlock) {
      const block2 = data2.value;
      printSpace(printer);
      printBlock(printer, noBlock.loc, sliceOfStmt(block2.stmts), null);
      printNewline(printer);
      return;
    }
    if (data2.kind === StmtTag.SIf) {
      const sIf = data2.value;
      printIf(printer, sIf, noBlock.loc);
      return;
    }
    printNewline(printer);
    indent(printer);
    printStmt(printer, noBlock);
    unindent(printer);
    return;
  }
}

function wrapToAvoidAmbiguousElse(s: StmtData): boolean {
  let s2: StmtData = s;
  for (;;) {
    switch (s2.kind) {
      case StmtTag.SIf: {
        const index = s2.value;
        const no = index.no;
        if (no !== null) {
          s2 = no.data;
        } else {
          return true;
        }
        break;
      }
      case StmtTag.SFor: {
        const current = s2.value;
        s2 = current.body.data;
        break;
      }
      case StmtTag.SForIn: {
        const current = s2.value;
        s2 = current.body.data;
        break;
      }
      case StmtTag.SForOf: {
        const current = s2.value;
        s2 = current.body.data;
        break;
      }
      case StmtTag.SWhile: {
        const current = s2.value;
        s2 = current.body.data;
        break;
      }
      case StmtTag.SWith: {
        const current = s2.value;
        s2 = current.body.data;
        break;
      }
      case StmtTag.SLabel: {
        const current = s2.value;
        s2 = current.stmt.data;
        break;
      }
      default:
        return false;
    }
  }
}

/**
 * A declarator whose pattern binds only names the linker bound to
 * exports, so it declares nothing.
 */
export function bindsOnlyBoundImports(printer: Printer, decl: Decl): boolean {
  const data = decl.binding.data;
  if (data.kind !== BindingTag.BObject) return false;
  const object = data.value;
  const properties = sliceOfBProperty(object.properties);
  return (
    properties.length !== 0 &&
    properties.every(property => {
      const data2 = property.value.data;
      let it: Sym | null;
      if (data2.kind === BindingTag.BIdentifier && (it = symbols(printer).getConst(data2.value.ref)) !== null && it.isBoundImportItem())
        return true;
      return false;
    })
  );
}

export function printLocalStmt(printer: Printer, loc: Loc, isExport: boolean, kind: LocalKind, decls: Fixed<Decl>): void {
  printSemicolonIfNeeded(printer);
  printIndent(printer);
  printSpaceBeforeIdentifier(printer);
  printDeclStmt(printer, loc, isExport, kind, decls);
}

/**
 * The initializer of such a declarator, as a statement. Its value is
 * `{}`, so an `await` of it is unused too.
 */
export function printUnusedLoad(printer: Printer, loc: Loc, value: Expr): void {
  const data = value.data;
  if (data.kind === ExprTag.EIdentifier) return;
  printSemicolonIfNeeded(printer);
  if (!printer.options.minifyWhitespace && printer.options.indent.count > 0) printIndent(printer);
  printer.stmtStart = printer.writer.length;
  addSourceMapping(printer, loc);
  const data2 = value.data;
  if (data2.kind === ExprTag.EAwait) {
    const e = data2.value;
    printSpaceBeforeIdentifier(printer);
    printer.writer.addText("await");
    printSpace(printer);
    printExpr(printer, e.value, levelSub(Level.Prefix, 1), exprFlagExprResultIsUnused());
  } else {
    printExpr(printer, value, Level.Lowest, exprFlagExprResultIsUnused());
  }
  printSemicolonAfterStatement(printer);
}

/**
 * The import `target` names: an import identifier, or a local a
 * pattern binds that the linker bound like one (`const { X } = await
 * import(…)`).
 */
export function importRef(printer: Printer, target: Expr): SymbolRef | null {
  const data = target.data;
  let it: Sym | null;
  if (data.kind === ExprTag.EImportIdentifier) {
    const id = data.value;
    return id;
  }
  if (
    data.kind === ExprTag.EIdentifier &&
    printer.options.hasDynamicImportItems &&
    (it = symbols(printer).getConst(data.value)) !== null &&
    it.isBoundImportItem()
  ) {
    const id2 = data.value;
    return id2;
  }
  return null;
}

/**
 * `X.name` where the linker bound the access straight to an export
 * (`LinkerGraph::import_member_bindings`): the import identifier to
 * print in its place.
 */
export function importMemberBinding(printer: Printer, target: Expr, name: Uint8Array): Expr | null {
  const importRef2 = importRef(printer, target);
  if (importRef2 === null) return null;
  if (printer.options.importMemberBindings === null) return null;
  const found2 = printer.options.importMemberBindings.get(keyOfRef(importRef2));
  if (found2 === null) return null;
  const binding = found2.get(name);
  if (binding === null) return null;
  return new Expr(target.loc, { kind: ExprTag.EImportIdentifier, value: eImportIdentifierCreate(binding, false) });
}

export function tryToGetImportedEnumValue(printer: Printer, target: Expr, name: Uint8Array): InlinedEnumValueDecoded | null {
  const base = importRef(printer, target);
  if (base === null) return null;
  const ref = symbols(printer).follow(base);
  const symbol = symbols(printer).getConst(ref);
  let found2: BytesMap<InlinedEnumValueDecoded> | null;
  if (symbol !== null) {
    if (symbol.kind === SymbolKind.TsEnum) {
      if (printer.options.tsEnums !== null && (found2 = printer.options.tsEnums.get(keyOfRef(ref))) !== null) {
        const value = found2.get(name);
        if (value !== null) return value;
      }
    }
  }
  return null;
}

export function printInlinedEnum(printer: Printer, inlined: InlinedEnumValueDecoded, comment: Uint8Array, level: Level): void {
  if (inlined.kind === InlinedEnumValueDecodedKind.Number) {
    const num = inlined.value;
    printNumber(printer, num, level);
  } else {
    const str = inlined.value;
    printExpr(printer, new Expr(-1, { kind: ExprTag.EString, value: str! }), level, 0);
  }
  if (!printer.options.minifyWhitespace && !printer.options.minifyIdentifiers) {
    if (indexOfText(comment, "*/") < 0) {
      printer.writer.addText(" /* ");
      printer.writer.add(comment);
      printer.writer.addText(" */");
      return;
    }
    return;
  }
}

function printDeclStmt(printer: Printer, loc: Loc, isExport: boolean, kind: LocalKind, decls: Fixed<Decl>): void {
  if (isExport) printer.writer.addText("export ");
  addSourceMapping(printer, loc);
  const tlm = TopLevelAndIsExport.initial();
  printDecls(printer, kind, decls, exprFlagNone(), tlm);
  printSemicolonAfterStatement(printer);
}

export function printIdentifier(printer: Printer, identifier: Uint8Array): void {
  if (printer.asciiOnly) {
    printIdentifierAsciiOnly(printer, identifier);
    return;
  }
  printer.writer.addPartOf(printer.contents, identifier);
}

function printIdentifierAsciiOnly(printer: Printer, identifier: Uint8Array): void {
  // Fast path: ~all identifiers are pure ASCII. A single SIMD scan + one
  // print() beats the per-byte CodepointIterator loop below. Valid JS
  // identifier bytes in the ASCII range are [$_a-zA-Z0-9], so the < 0x80
  // check is equivalent to the FIRST_ASCII..=LAST_ASCII range here.
  if (isAllAscii(identifier)) {
    printer.writer.addPartOf(printer.contents, identifier);
    return;
  }
  let asciiStart: usize = 0;
  let isAscii: boolean = false;
  const iter = identifier;
  const cursor = new Cursor();
  while (cursor.advance(iter)) {
    const c = cursor.c >>> 0;
    if (c >= ch(" ") && c <= ch("~")) {
      if (!isAscii) {
        asciiStart = cursor.i;
        isAscii = true;
      }
    } else {
      if (isAscii) {
        printer.writer.add(identifier.subarray(asciiStart, cursor.i));
        isAscii = false;
      }
      printer.writer.addText("\\u{");
      printer.writer.addUtf8(`${cursor.c.toString(16)}`);
      printer.writer.push(ch("}"));
    }
  }
  if (isAscii) {
    printer.writer.add(identifier.subarray(asciiStart));
    return;
  }
}

export function printIdentifierUtf16(printer: Printer, name: Uint16Array): void {
  const n = name.length;
  let i: usize = 0;
  while (i < n) {
    let c: u32 = name[i];
    i++;
    if ((name[i - 1] & 0xfc00) === 0xd800 && i < n) {
      // INTENTIONALLY no `u16_is_trail` check.
      c = 0x10000 + ((name[i - 1] & 0x3ff) << 10) + (name[i] & 0x3ff);
      i++;
    }
    if (printer.asciiOnly && c > 0x7e) {
      if (c <= 0xffff) {
        printer.writer.addText(bmpEscape(c));
      } else {
        printer.writer.addText("\\u");
        const tmp: Inline<Uint8Array, 4> = new Uint8Array(4);
        const len = storeWtf8(tmp, c);
        printer.writer.add(tmp.subarray(0, len));
      }
      continue;
    }
    const tmp: Inline<Uint8Array, 4> = new Uint8Array(4);
    const len = storeWtf8(tmp, c);
    printer.writer.add(tmp.subarray(0, len));
  }
}

export function printNumber(printer: Printer, value: number, level: Level): void {
  const absValue = Math.abs(value);
  if (Number.isNaN(value)) {
    printSpaceBeforeIdentifier(printer);
    printer.writer.addText("NaN");
    return;
  }
  if (Math.abs(value) === Infinity) {
    const isNegInf = isNegative(value);
    const wrap =
      ((!printer.options.hasRunSymbolRenamer || printer.options.minifySyntax) && levelGte(level, Level.Multiply)) ||
      (isNegInf && levelGte(level, Level.Prefix));
    if (wrap) printer.writer.push(ch("("));
    if (isNegInf) {
      printSpaceBeforeOperator(printer, OpCode.UnNeg);
      printer.writer.push(ch("-"));
    } else {
      printSpaceBeforeIdentifier(printer);
    }
    // If we are not running the symbol renamer, we must not print "Infinity".
    if (!printer.options.minifySyntax && printer.options.hasRunSymbolRenamer) {
      printer.writer.addText("Infinity");
    } else if (printer.options.minifyWhitespace) {
      printer.writer.addText("1/0");
    } else {
      printer.writer.addText("1 / 0");
    }
    if (wrap) {
      printer.writer.push(ch(")"));
      return;
    }
    return;
  }
  if (!isNegative(value)) {
    printSpaceBeforeIdentifier(printer);
    printNonNegative(printer.writer, absValue);
    // Remember the end of the latest number
    printer.prevNumEnd = printer.writer.length;
    return;
  }
  if (levelGte(level, Level.Prefix)) {
    // Expressions such as "(-1).toString" need to wrap negative numbers.
    // Instead of testing for "value < 0" we test for "signbit(value)" and
    // "!isNaN(value)" because we need this to be true for "-0" and "-0 < 0"
    // is false.
    printer.writer.addText("(-");
    printNonNegative(printer.writer, absValue);
    printer.writer.push(ch(")"));
    return;
  }
  printSpaceBeforeOperator(printer, OpCode.UnNeg);
  printer.writer.push(ch("-"));
  printNonNegative(printer.writer, absValue);
  // Remember the end of the latest number
  printer.prevNumEnd = printer.writer.length;
}

export function printIndentedComment(printer: Printer, text: Uint8Array): void {
  let text2: View<Uint8Array> = text;
  if (!startsWithText(text2, "/*")) {
    // Print a mandatory newline after single-line comments
    if (text2.length !== 0 && text2[text2.length - 1] === ch("\r")) text2 = text2.subarray(0, text2.length - 1);
    printer.writer.add(text2);
    printer.writer.push(ch("\n"));
    return;
  }
  // Re-indent multi-line comments
  for (;;) {
    const newlineIndex = text2.indexOf(ch("\n"));
    if (newlineIndex < 0) break;
    const newlineIndex2 = newlineIndex;
    // Skip over \r if it precedes \n
    if (newlineIndex2 > 0 && text2[newlineIndex2 - 1] === ch("\r")) {
      printer.writer.add(text2.subarray(0, newlineIndex2 - 1));
      printer.writer.push(ch("\n"));
    } else {
      printer.writer.add(text2.subarray(0, newlineIndex2 + 1));
    }
    printIndent(printer);
    text2 = text2.subarray(newlineIndex2 + 1);
  }
  printer.writer.add(text2);
  printNewline(printer);
}

function printerInit(
  asciiOnly: boolean,
  isBunPlatform: boolean,
  generateSourceMap: boolean,
  writer: Own<Vec8>,
  importRecords: Fixed<ImportRecord>,
  opts: Own<PrintOptions>,
  renamer: Renamer,
  sourceMapBuilder: SourceMapBuilder,
): Printer {
  return new Printer(
    asciiOnly,
    isBunPlatform,
    generateSourceMap,
    importRecords,
    false,
    -1,
    opts,
    -1,
    -1,
    -1,
    OpCode.BinAdd,
    -1,
    -1,
    -1,
    writer,
    renamer,
    StmtTag.SEmpty,
    sourceMapBuilder,
    [],
    [],
    false,
    false,
  );
}

export function printAst(
  asciiOnly: boolean,
  mappings: Vec8 | null,
  writer: Own<Vec8>,
  tree: Ast,
  symbols: SymbolMap,
  source: Source,
  opts: Own<PrintOptions>,
): Vec8 {
  // Declared out here so that what `renamer` borrows outlives the branch that makes it.
  let minifyRenamer: MinifyRenamer;
  // `Scope` isn't `Copy` here and the only
  // consumer (`compute_reserved_names_for_scope`) walks `members`/`generated`/
  // `children` — never `parent` — so we re-point at the in-place
  // `tree.module_scope` instead (lives for `'a`).
  const moduleScope = tree.moduleScope;
  const stableSourceIndices: u32[] = [source.index];
  let renamer: Renamer;
  if (opts.minifyIdentifiers) {
    // Pinned before the reserved names are computed so no slot takes one of these names.
    for (const ref of [tree.moduleRef, tree.exportsRef, tree.requireRef]) {
      let ref2: SymbolRef = ref;
      for (;;) {
        const symbol = symbols.getMut(ref2);
        if (symbol === null) break;
        symbol.setMustNotBeRenamed(true);
        if (!symbol.hasLink()) break;
        ref2 = symbol.link;
      }
    }
    for (const x of tree.namedExports.values) {
      let ref: SymbolRef = x.ref;
      for (;;) {
        const symbol = symbols.getMut(ref);
        if (symbol === null) break;
        symbol.setMustNotBeRenamed(true);
        if (!symbol.hasLink()) break;
        ref = symbol.link;
      }
    }
    const reservedNames = initialReservedNames(opts.moduleType);
    for (const child of moduleScope.children) {
      // `StoreRef<Scope>` has safe `DerefMut`; copy the handle to a mut
      // local so the write goes through the encapsulated arena invariant
      // rather than an open-coded `(*ptr).field = …`.
      let child2: Scope = child;
      child2.parent = moduleScope;
    }
    computeReservedNamesForScope(moduleScope, symbols, reservedNames);
    minifyRenamer = MinifyRenamer.init(tree.nestedScopeSlotCounts, reservedNames);
    const topLevelSymbols: StableSymbolCount[] = [];
    const { usesExportsRef, usesModuleRef, exportsRef, moduleRef, parts } = tree;
    if (usesExportsRef) minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, exportsRef, 1, stableSourceIndices);
    if (usesModuleRef) minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, moduleRef, 1, stableSourceIndices);
    for (const part of parts) {
      minifyRenamer.accumulateSymbolUseCounts(symbols, topLevelSymbols, part.symbolUses, stableSourceIndices);
      for (const declaredRef of part.declaredSymbols.refs)
        minifyRenamer.accumulateSymbolUseCount(symbols, topLevelSymbols, declaredRef, 1, stableSourceIndices);
    }
    topLevelSymbols.sort((a, b) => StableSymbolCount.lessThan(a, b));
    minifyRenamer.allocateTopLevelSymbolSlots(symbols, topLevelSymbols);
    // `None` if the JS parser did not build `tree`: an empty file, a data loader.
    const charFreq = tree.charFreq !== null ? tree.charFreq : charFreqDefault();
    minifyRenamer.assignNamesByFrequency(charFreqCompile(charFreq));
    renamer = minifyRenamer.asRenamer(symbols);
  } else {
    renamer = Renamer.noOp(symbols, source);
  }
  // Pre-size the output buffer ~proportional to the source. Transpiled output
  // is almost always within a small factor of the input, so reserving up front
  // keeps the per-token appends below from repeatedly growing+memmoving the
  // backing `Vec`. Cheap no-op on a reused (already-grown) writer.
  writer.reserve(int(u64(source.contents.length)));
  const opts2 = opts;
  const sourceMapBuilder = new SourceMapBuilder(source.contents);
  const printer = printerInit(
    asciiOnly,
    asciiOnly,
    mappings !== null,
    writer,
    fixedOf(tree.importRecords),
    opts2,
    renamer,
    sourceMapBuilder,
  );
  printer.wasLazyExport = tree.hasLazyExport;
  printer.contents = source.contents;
  // Borrowck: `opts` was moved into `Printer::init`; populate
  // `printer.module_info` by taking it back out of `printer.options`
  // (see `print_with_writer_and_platform`).
  printer.binaryExpressionStack = [];
  // The directive prologue comes ahead of every statement the printer adds.
  for (const stmt of tree.directives) {
    printStmt(printer, stmt);
    printSemicolonIfNeeded(printer);
  }
  if (!printer.options.bundling && tree.usesRequireRef && tree.exportsKind === ExportsKind.Esm && printer.options.target === Target.Bun) {
    // Hoist the `var {require}=import.meta;` declaration. Previously,
    // `import.meta.require` was inlined into transpiled files, which
    // meant calling `func.toString()` on a function with `require`
    // would observe `import.meta.require` inside of the source code.
    // https://github.com/oven-sh/bun/issues/15738#issuecomment-2574283514
    //
    // This is never a symbol collision because `uses_require_ref` means
    // `require` must be an unbound variable.
    printer.writer.addText("var {require}=import.meta;");
  }
  for (const part of tree.parts) {
    const items = sliceOfStmt(part.stmts);
    for (const stmt of items) {
      printStmt(printer, stmt);
      printSemicolonIfNeeded(printer);
    }
  }
  checkStackOverflow(printer);
  if (mappings !== null) mappings.add(sourceMapBuilder.finish(printer.writer.view()));
  const written = printer.writer;
  printer.writer = new Vec8();
  return written;
}
