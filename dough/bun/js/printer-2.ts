import { ch, fixedOf } from "dough";
import { isText } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { isSameRef, isSliceRef } from "./base/ref.ts";
import type { SymbolRef } from "./base/ref.ts";
import { writePreQuoted } from "./base/quoting.ts";
import { isBmpIdentifier } from "./base/text.ts";
import { isIdentifierContinue } from "./ast-lexer-tables.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind, SymbolMap } from "./ast-symbol.ts";
import { Level, levelGte, levelSub } from "./ast-op.ts";
import { ImportRecord } from "./ast-import-record.ts";
import { LocalKind, SImport, localKindIsUsing } from "./ast-s.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { Arg, Class, Decl, Fn, PropertyKind } from "./ast-g.ts";
import { FnFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { eIdentifierCanBeRemovedIfUnused, eIdentifierMustKeepDueToWithStmt } from "./ast-e.ts";
import type { EIdentifier } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { EXPR_EMPTY, Expr, ExprTag } from "./ast-expr.ts";
import { BObject, BProperty } from "./ast-b.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import {
  ClauseItemAs,
  Printer,
  TopLevelAndIsExport,
  bestQuoteCharForStringU16,
  bestQuoteCharForStringU8,
  exprFlagNone,
  indent,
  printEquals,
  printIndent,
  printNewline,
  printSemicolonAfterStatement,
  printSemicolonIfNeeded,
  printSpace,
  sliceOfArg,
  sliceOfClauseItem,
  sliceOfProperty,
  sliceOfStmt,
  unindent,
} from "./printer.ts";
import { printClauseItemAs, printRequireOrImportExpr, printStringLiteralUtf8 } from "./printer-3.ts";
import { printExpr } from "./printer-4.ts";
import { printBinding, printProperty } from "./printer-5.ts";
import { printStmt } from "./printer-7.ts";
import { importRef, printIdentifier } from "./printer-8.ts";
import { NO_COMMENTS } from "./tables.ts";

export function printInternalBunImport(printer: Printer, import_: SImport, statement: Bytes | null): void {
  if (!printer.isBunPlatform) unreachable();
  if (import_.starNameLoc !== -1) {
    printer.writer.addText("var ");
    printSymbol(printer, import_.namespaceRef);
    printSpace(printer);
    printer.writer.push(ch("="));
    printSpaceBeforeIdentifier(printer);
    if (statement !== null) {
      printer.writer.add(statement);
    } else {
      printRequireOrImportExpr(printer, import_.importRecordIndex, false, NO_COMMENTS, EXPR_EMPTY, Level.Lowest, exprFlagNone());
    }
    printSemicolonAfterStatement(printer);
    printIndent(printer);
  }
  const default_ = import_.defaultName;
  if (default_ !== null) {
    printSemicolonIfNeeded(printer);
    printer.writer.addText("var ");
    printSymbol(printer, default_.ref);
    if (statement !== null) {
      printEquals(printer);
      printer.writer.add(statement);
    } else {
      printEquals(printer);
      printRequireOrImportExpr(printer, import_.importRecordIndex, false, NO_COMMENTS, EXPR_EMPTY, Level.Lowest, exprFlagNone());
    }
    printSemicolonAfterStatement(printer);
  }
  if (sliceOfClauseItem(import_.items).length > 0) {
    printSemicolonIfNeeded(printer);
    printer.writer.addText(printer.options.minifyWhitespace ? "var{" : "var {");
    if (!import_.isSingleLine) {
      printNewline(printer);
      indent(printer);
      printIndent(printer);
    }
    const items = sliceOfClauseItem(import_.items);
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (i > 0) {
        printer.writer.push(ch(","));
        printSpace(printer);
        if (!import_.isSingleLine) {
          printNewline(printer);
          printIndent(printer);
        }
      }
      printClauseItemAs(printer, item, ClauseItemAs.Var);
    }
    if (!import_.isSingleLine) {
      printNewline(printer);
      unindent(printer);
    } else {
      printSpace(printer);
    }
    printer.writer.addText(printer.options.minifyWhitespace ? "}=" : "} = ");
    if (import_.starNameLoc === -1 && import_.defaultName === null) {
      if (statement !== null) {
        printer.writer.add(statement);
      } else {
        printRequireOrImportExpr(printer, import_.importRecordIndex, false, NO_COMMENTS, EXPR_EMPTY, Level.Lowest, exprFlagNone());
      }
    } else {
      const name = import_.defaultName;
      if (name !== null) {
        printSymbol(printer, name.ref);
      } else {
        printSymbol(printer, import_.namespaceRef);
      }
    }
    printSemicolonAfterStatement(printer);
    return;
  }
}

export function printSpaceBeforeIdentifier(printer: Printer): void {
  "use inline";
  if (printer.writer.length > 0 && (isIdentifierContinue(printer.writer.last()) || printer.writer.length === printer.prevRegExpEnd)) {
    printer.writer.push(ch(" "));
    return;
  }
}

export function maybePrintSpace(printer: Printer): void {
  "use inline";
  const prevChar = printer.writer.last();
  if (prevChar === 0 || prevChar === ch(" ") || prevChar === ch("\n")) return;
  printer.writer.push(ch(" "));
}

export function printDotThenPrefix(printer: Printer): Level {
  printer.writer.addText(".then(() => ");
  return Level.Comma;
}

export function printUndefined(printer: Printer, loc: Loc, level: Level): void {
  if (printer.options.minifySyntax) {
    if (levelGte(level, Level.Prefix)) {
      addSourceMapping(printer, loc);
      printer.writer.addText("(void 0)");
      return;
    }
    printSpaceBeforeIdentifier(printer);
    addSourceMapping(printer, loc);
    printer.writer.addText("void 0");
    return;
  }
  printSpaceBeforeIdentifier(printer);
  addSourceMapping(printer, loc);
  printer.writer.addText("undefined");
}

export function printBody(printer: Printer, stmt: Stmt): void {
  const data = stmt.data;
  if (data.kind === StmtTag.SBlock) {
    const block = data.value;
    printSpace(printer);
    printBlock(printer, stmt.loc, sliceOfStmt(block.stmts), block.closeBraceLoc);
    printNewline(printer);
    return;
  }
  printNewline(printer);
  indent(printer);
  printStmt(printer, stmt);
  unindent(printer);
}

function printBlockBody(printer: Printer, stmts: Fixed<Stmt>): void {
  for (const stmt of stmts) {
    printSemicolonIfNeeded(printer);
    printStmt(printer, stmt);
  }
}

export function printBlock(printer: Printer, loc: Loc, stmts: Fixed<Stmt>, closeBraceLoc: Loc | null): void {
  addSourceMapping(printer, loc);
  printer.writer.push(ch("{"));
  if (stmts.length !== 0) {
    printNewline(printer);
    indent(printer);
    printBlockBody(printer, stmts);
    unindent(printer);
    printIndent(printer);
  }
  if (closeBraceLoc !== null) if (closeBraceLoc > loc) addSourceMapping(printer, closeBraceLoc);
  printer.writer.push(ch("}"));
  printer.needsSemicolon = false;
}

export function printDecls(printer: Printer, kind: LocalKind, decls: Fixed<Decl>, flags: u8, tlm: TopLevelAndIsExport): void {
  let keyword: string;
  switch (kind) {
    case LocalKind.KVar:
      keyword = "var";
      break;
    case LocalKind.KLet:
      keyword = "let";
      break;
    case LocalKind.KConst:
      keyword = "const";
      break;
    case LocalKind.KUsing:
      keyword = "using";
      break;
    case LocalKind.KAwaitUsing:
      keyword = "await using";
      break;
  }
  printer.writer.addText(keyword);
  printSpace(printer);
  let at = 0;
  if (decls.length === 0) unreachable();
  // A `using` or `await using` declaration admits only identifier
  // bindings, never a binding pattern.
  const allowDestructuring = !localKindIsUsing(kind);
  let needsComma: boolean = false;
  while (at < decls.length) {
    if (needsComma) {
      printer.writer.push(ch(","));
      printSpace(printer);
    }
    needsComma = true;
    if (allowDestructuring) {
      brk: {
        if (at + 1 >= decls.length) break brk;
        const firstDecl = decls[at];
        const secondDecl = decls[at + 1];
        const data = firstDecl.binding.data;
        if (data.kind !== BindingTag.BIdentifier) break brk;
        const firstBinding = data.value;
        const data2 = secondDecl.binding.data;
        if (data2.kind !== BindingTag.BIdentifier) break brk;
        const secondBinding = data2.value;
        const targetValue = firstDecl.value;
        if (targetValue === null) break brk;
        const data3 = targetValue.data;
        if (data3.kind !== ExprTag.EDot) break brk;
        const targetEDot = data3.value;
        const data4 = targetEDot.target.data;
        if (data4.kind !== ExprTag.EIdentifier) break brk;
        const targetId = data4.value;
        if (targetEDot.optionalChain !== NoOptionalChain.None) break brk;
        // Compare symbols, not raw refs. A `var` that re-declares
        // a parameter or an earlier `var` gets its own ref, linked
        // to the existing symbol, so `n` in `var n = n.next` and
        // the `n` it reads are two refs for one variable.
        const symbols2 = symbols(printer);
        const targetRef = symbols2.follow(targetId);
        if (!isStableDestructuringTarget(printer, targetId, targetRef) || importRef(printer, targetEDot.target) !== null) break brk;
        // A group evaluates its target once, before any
        // assignment, but the original declarators execute in
        // order. A declarator that binds the target itself can
        // only be the last member of a group: a later member
        // would read the rebound target.
        if (isSameRef(symbols2.follow(firstBinding.ref), targetRef)) break brk;
        const secondValue = secondDecl.value;
        if (secondValue === null) break brk;
        const data5 = secondValue.data;
        if (data5.kind !== ExprTag.EDot) break brk;
        const secondEDot = data5.value;
        const data6 = secondEDot.target.data;
        if (data6.kind !== ExprTag.EIdentifier) break brk;
        const secondId = data6.value;
        if (secondEDot.optionalChain !== NoOptionalChain.None || !isSameRef(symbols2.follow(secondId), targetRef)) break brk;
        let targetRebound: boolean = isSameRef(symbols2.follow(secondBinding.ref), targetRef);
        // Reset the temporary bindings array early on
        const tempBindings = printer.temporaryBindings;
        printer.temporaryBindings = [];
        tempBindings.push(
          new BProperty(
            0,
            new Expr(targetEDot.nameLoc, { kind: ExprTag.EString, value: EString.init(targetEDot.name) }),
            decls[at].binding,
            null,
          ),
        );
        tempBindings.push(
          new BProperty(
            0,
            new Expr(secondEDot.nameLoc, { kind: ExprTag.EString, value: EString.init(secondEDot.name) }),
            decls[at + 1].binding,
            null,
          ),
        );
        at += 2;
        while (at < decls.length && !targetRebound) {
          const decl = decls[at];
          const data7 = decl.binding.data;
          if (data7.kind !== BindingTag.BIdentifier) break;
          const binding = data7.value;
          const value = decl.value;
          if (value === null) break;
          const data8 = value.data;
          if (data8.kind !== ExprTag.EDot) break;
          const eDot = data8.value;
          const data9 = eDot.target.data;
          if (data9.kind !== ExprTag.EIdentifier) break;
          const id = data9.value;
          if (eDot.optionalChain !== NoOptionalChain.None || !isSameRef(symbols2.follow(id), targetRef)) break;
          targetRebound = isSameRef(symbols2.follow(binding.ref), targetRef);
          tempBindings.push(
            new BProperty(0, new Expr(eDot.nameLoc, { kind: ExprTag.EString, value: EString.init(eDot.name) }), decl.binding, null),
          );
          at++;
        }
        const bObject = new BObject(fixedOf(tempBindings), true, -1);
        // `from_bump` wraps a `&mut T` as a non-null arena ref; here the
        // pointee is a stack local but `print_binding` only reads it and
        // returns before `b_object` is dropped (same as the prior `&raw mut`).
        const binding = new Binding(targetEDot.target.loc, { kind: BindingTag.BObject, value: bObject });
        printBinding(printer, binding, tlm);
        // If recursion replaced
        // `self.temporary_bindings`, drop our local; else clear+restore.
        if (0 <= 0) {
          tempBindings.length = 0;
          printer.temporaryBindings = tempBindings;
        }
        printer.writer.addText(printer.options.minifyWhitespace ? "=" : " = ");
        printExpr(printer, secondEDot.target, Level.Comma, flags);
        continue;
      }
    }
    printBinding(printer, decls[at].binding, tlm);
    const value = decls[at].value;
    if (value !== null) {
      printer.writer.addText(printer.options.minifyWhitespace ? "=" : " = ");
      printExpr(printer, value, Level.Comma, flags);
    }
    at++;
  }
}

/**
 * The group reads its target once where the declarators read it once
 * each, and a getter on the first property runs in between. The
 * target must be a declared symbol that nothing assigns, outside
 * `with` and direct `eval`, or a known pure global such as `Math`.
 */
function isStableDestructuringTarget(printer: Printer, id: EIdentifier, targetRef: SymbolRef): boolean {
  if (eIdentifierMustKeepDueToWithStmt(id)) return false;
  const symbol = symbols(printer).getConst(targetRef);
  if (symbol === null) return false;
  if (symbol.hasBeenAssignedTo() || symbol.namespaceAlias !== null) return false;
  if (symbol.kind === SymbolKind.Unbound) return eIdentifierCanBeRemovedIfUnused(id);
  return !symbol.mustNotBeRenamed();
}

export function addSourceMapping(printer: Printer, location: Loc): void {
  "use inline";
  if (!printer.generateSourceMap) return;
  printer.sourceMapBuilder.add(location, printer.writer.view());
}

export function markObjectBrace(printer: Printer): void {
  "use inline";
}

export function addSourceMappingForName(printer: Printer, location: Loc, name: Uint8Array, ref: SymbolRef): void {
  "use inline";
  if (!printer.generateSourceMap) return;
  addSourceMapping(printer, location);
}

export function printSymbol(printer: Printer, ref: SymbolRef): void {
  const name = nameForSymbol(printer, ref);
  printIdentifier(printer, name);
}

export function printClauseAlias(printer: Printer, alias: Uint8Array): void {
  if (isBmpIdentifier(alias)) {
    printSpaceBeforeIdentifier(printer);
    printIdentifier(printer, alias);
    return;
  }
  printStringLiteralUtf8(printer, alias, false);
}

export function printFnArgs(printer: Printer, openParenLoc: Loc | null, args: Fixed<Arg>, hasRestArg: boolean, isArrow: boolean): void {
  const wrap = true;
  if (wrap) {
    if (openParenLoc !== null) addSourceMapping(printer, openParenLoc);
    printer.writer.push(ch("("));
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (i !== 0) {
      printer.writer.push(ch(","));
      printSpace(printer);
    }
    if (hasRestArg && i + 1 === args.length) printer.writer.addText("...");
    printBinding(printer, arg.binding, TopLevelAndIsExport.initial());
    const default_ = arg.default_;
    if (default_ !== null) {
      printer.writer.addText(printer.options.minifyWhitespace ? "=" : " = ");
      printExpr(printer, default_, Level.Comma, exprFlagNone());
    }
  }
  if (wrap) {
    printer.writer.push(ch(")"));
    return;
  }
}

export function printFunc(printer: Printer, func: Fn): void {
  printFnArgs(printer, func.openParensLoc, sliceOfArg(func.args), (func.flags & (1 << FnFlag.HasRestArg)) !== 0, false);
  printSpace(printer);
  printBlock(printer, func.body.loc, sliceOfStmt(func.body.stmts), null);
}

export function printClass(printer: Printer, class_: Class): void {
  const extends_ = class_.extends_;
  if (extends_ !== null) {
    printer.writer.addText(" extends");
    printSpace(printer);
    printExpr(printer, extends_, levelSub(Level.New, 1), exprFlagNone());
  }
  printSpace(printer);
  addSourceMapping(printer, class_.bodyLoc);
  printer.writer.push(ch("{"));
  printNewline(printer);
  indent(printer);
  const items = sliceOfProperty(class_.properties);
  for (const item of items) {
    printSemicolonIfNeeded(printer);
    printIndent(printer);
    if (item.kind === PropertyKind.ClassStaticBlock) {
      printer.writer.addText("static");
      printSpace(printer);
      const csb = item.classStaticBlockRef()!;
      printBlock(printer, csb.loc, csb.stmts, null);
      printNewline(printer);
      continue;
    }
    printProperty(printer, item);
    if (item.value === null) {
      printSemicolonAfterStatement(printer);
    } else {
      printNewline(printer);
    }
  }
  printer.needsSemicolon = false;
  unindent(printer);
  printIndent(printer);
  if (class_.closeBraceLoc > class_.bodyLoc) addSourceMapping(printer, class_.closeBraceLoc);
  printer.writer.push(ch("}"));
}

export function bestQuoteCharForEString(str: EString, allowBacktick: boolean): u8 {
  if (str.isUtf8()) return bestQuoteCharForStringU8(str.slice8(), allowBacktick);
  return bestQuoteCharForStringU16(str.units(), allowBacktick);
}

export function printStringCharactersUtf8(printer: Printer, text: Uint8Array, quote: u8): void {
  const writer = printer.writer;
  writePreQuoted(writer, text, quote, printer.asciiOnly, false);
}

export function isUnboundEvalIdentifier(printer: Printer, value: Expr): boolean {
  const data = value.data;
  if (data.kind === ExprTag.EIdentifier) {
    const ident = data.value;
    if (isSliceRef(ident)) return false;
    const symbol = symbols(printer).getConst(symbols(printer).follow(ident));
    if (symbol === null) return false;
    return symbol.kind === SymbolKind.Unbound && isText(symbol.originalName, "eval");
  }
  return false;
}

export function symbols(printer: Printer): SymbolMap {
  "use inline";
  return printer.renamer.symbols;
}

export function nameForSymbol(printer: Printer, ref: SymbolRef): Bytes {
  "use inline";
  return printer.renamer.nameForSymbol(ref);
}

export function printRequireError(printer: Printer, text: Uint8Array): void {
  "use cold";
  printer.writer.addText('(()=>{throw new Error("Cannot require module "+');
  printStringLiteralUtf8(printer, text, false);
  printer.writer.addText(");})()");
}

export function importRecord(printer: Printer, importRecordIndex: usize): ImportRecord {
  "use inline";
  return printer.importRecords[importRecordIndex];
}

export function isDeferredRequire(printer: Printer, ref: SymbolRef): boolean {
  "use inline";
  return false;
}

export function isUnboundIdentifier(printer: Printer, expr: Expr): boolean {
  const data = expr.data;
  if (data.kind !== ExprTag.EIdentifier) return false;
  const id = data.value;
  const ref = id;
  const symbol = symbols(printer).getConst(symbols(printer).follow(ref));
  if (symbol === null) return false;
  return symbol.kind === SymbolKind.Unbound;
}
