import { ch, fixedOf } from "dough";
import { unreachable } from "../rust/core.ts";
import { swapRemoved } from "../rust/rows.ts";
import { hasStack } from "./base/failure.ts";
import { Stmt, StmtTag, nameOfStmtTag, stmtTagIsExportLike } from "./ast-stmt.ts";
import { Level } from "./ast-op.ts";
import { ImportRecordTag } from "./ast-import-record.ts";
import { FnFlag, importKindIsCommonJs } from "./ast.ts";
import { Loader } from "./ast-loader.ts";
import { ClauseItem, StmtOrExprKind } from "./ast-nodes.ts";
import {
  ClauseItemAs,
  Printer,
  TopLevelAndIsExport,
  exprFlagExprResultIsUnused,
  exprFlagIsFollowedByOf,
  exprFlagNone,
  indent,
  printEquals,
  printGlobalBunImportStatement,
  printIndent,
  printNewline,
  printSemicolonAfterStatement,
  printSemicolonIfNeeded,
  printSpace,
  sliceOfCase,
  sliceOfClauseItem,
  sliceOfStmt,
  unindent,
} from "./printer.ts";
import {
  addSourceMapping,
  importRecord,
  maybePrintSpace,
  nameForSymbol,
  printBlock,
  printBody,
  printClass,
  printClauseAlias,
  printFunc,
  printSpaceBeforeIdentifier,
  printSymbol,
  symbols,
} from "./printer-2.ts";
import {
  printClauseItem,
  printClauseItemAs,
  printExportClauseItem,
  printExportFromClauseItem,
  printStringLiteralUtf8,
} from "./printer-3.ts";
import { printExpr } from "./printer-4.ts";
import { printBinding, printNamespaceAlias } from "./printer-5.ts";
import {
  bindsOnlyBoundImports,
  printDisabledImport,
  printForLoopInit,
  printIdentifier,
  printIf,
  printImportRecordPath,
  printIndentedComment,
  printLocalStmt,
  printUnusedLoad,
} from "./printer-8.ts";
import {
  IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR,
  IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS,
  IMPORT_RECORD_FLAGS_PHASE_DEFER,
} from "./tables.ts";

export function printStmt(printer: Printer, stmt: Stmt): void {
  if (!hasStack()) {
    printer.stackOverflowed = true;
    return;
  }
  const prevStmtTag: StmtTag = printer.prevStmtTag;
  // Borrowck: scopeguard would hold `&mut self.prev_stmt_tag`
  // across the whole match body and conflict with every `&mut self` call below. Instead
  // we assign `self.prev_stmt_tag = new_tag` at every return point (early + tail).
  const newTag: StmtTag = stmt.data.kind;
  const other = stmt.data;
  switch (other.kind) {
    case StmtTag.SComment: {
      const s = other.value;
      printIndent(printer);
      addSourceMapping(printer, stmt.loc);
      printIndentedComment(printer, s.text);
      break;
    }
    case StmtTag.SFunction: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      const name = s.func.name!;
      const nameRef = name.ref;
      // `stmt.loc` is what follows `export`.
      if ((s.func.flags & (1 << FnFlag.IsExport)) !== 0) printer.writer.addText("export ");
      addSourceMapping(printer, stmt.loc);
      if ((s.func.flags & (1 << FnFlag.IsAsync)) !== 0) printer.writer.addText("async ");
      printer.writer.addText("function");
      if ((s.func.flags & (1 << FnFlag.IsGenerator)) !== 0) {
        printer.writer.push(ch("*"));
        printSpace(printer);
      } else {
        printSpaceBeforeIdentifier(printer);
      }
      addSourceMapping(printer, name.loc);
      const localName = nameForSymbol(printer, nameRef);
      printIdentifier(printer, localName);
      printFunc(printer, s.func);
      printNewline(printer);
      break;
    }
    case StmtTag.SClass: {
      const s = other.value;
      // Give an extra newline for readaiblity
      if (prevStmtTag !== StmtTag.SEmpty) printNewline(printer);
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      const nameRef = s.class_.className!.ref;
      if (s.isExport) printer.writer.addText("export ");
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("class ");
      addSourceMapping(printer, s.class_.className!.loc);
      const nameStr = nameForSymbol(printer, nameRef);
      printIdentifier(printer, nameStr);
      printClass(printer, s.class_);
      printNewline(printer);
      break;
    }
    case StmtTag.SEmpty:
      if (prevStmtTag === StmtTag.SEmpty && printer.options.indent.count === 0) {
        printer.prevStmtTag = newTag;
        return;
      }
      printIndent(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.push(ch(";"));
      printNewline(printer);
      break;
    case StmtTag.SExportDefault: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      const value = s.value;
      if (value.kind === StmtOrExprKind.Expr) addSourceMapping(printer, stmt.loc);
      printer.writer.addText("export default ");
      const value2 = s.value;
      if (value2.kind === StmtOrExprKind.Expr) {
        const expr = value2.value;
        // Functions and classes must be wrapped to avoid confusion with their statement forms
        printer.exportDefaultStart = printer.writer.length;
        printExpr(printer, expr, Level.Comma, exprFlagNone());
        printSemicolonAfterStatement(printer);
        printer.prevStmtTag = newTag;
        return;
      }
      const s2 = value2.value;
      addSourceMapping(printer, s2.loc);
      const data = s2.data;
      if (data.kind === StmtTag.SFunction) {
        const func = data.value;
        printSpaceBeforeIdentifier(printer);
        if ((func.func.flags & (1 << FnFlag.IsAsync)) !== 0) printer.writer.addText("async ");
        printer.writer.addText("function");
        if ((func.func.flags & (1 << FnFlag.IsGenerator)) !== 0) {
          printer.writer.push(ch("*"));
          printSpace(printer);
        } else {
          maybePrintSpace(printer);
        }
        const funcName = func.func.name !== null ? nameForSymbol(printer, func.func.name.ref) : null;
        if (funcName !== null) printIdentifier(printer, funcName);
        printFunc(printer, func.func);
        printNewline(printer);
      } else if (data.kind === StmtTag.SClass) {
        const class_ = data.value;
        printSpaceBeforeIdentifier(printer);
        const className = class_.class_.className !== null ? nameForSymbol(printer, class_.class_.className.ref) : null;
        const name2 = class_.class_.className;
        if (name2 !== null) {
          printer.writer.addText("class ");
          const n = nameForSymbol(printer, name2.ref);
          printIdentifier(printer, n);
        } else {
          printer.writer.addText("class");
        }
        printClass(printer, class_.class_);
        printNewline(printer);
      } else {
        unreachable();
      }
      break;
    }
    case StmtTag.SExportStar: {
      const s = other.value;
      // Give an extra newline for readaiblity
      if (!stmtTagIsExportLike(prevStmtTag)) printNewline(printer);
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      if (s.alias !== null) {
        // The " as " literal must stay in BOTH fields (minify keeps it).
        printer.writer.addText(printer.options.minifyWhitespace ? "export* as " : "export * as ");
      } else {
        printer.writer.addText(printer.options.minifyWhitespace ? "export*from" : "export * from ");
      }
      const alias = s.alias;
      if (alias !== null) {
        printClauseAlias(printer, alias.originalName);
        printer.writer.push(ch(" "));
        printer.writer.addText(printer.options.minifyWhitespace ? "from" : "from ");
      }
      const importRecord2 = importRecord(printer, s.importRecordIndex);
      printImportRecordPath(printer, importRecord2);
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SExportClause: {
      const s = other.value;
      // Give an extra newline for export default for readability
      if (!stmtTagIsExportLike(prevStmtTag)) printNewline(printer);
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("export");
      printSpace(printer);
      if (sliceOfClauseItem(s.items).length === 0) {
        printer.writer.addText("{}");
        printSemicolonAfterStatement(printer);
        printer.prevStmtTag = newTag;
        return;
      }
      // No need to copy the items: build a Vec of arena
      // borrows instead and swap-remove the borrows; the printer is
      // the only consumer of the filtered list, and a re-print
      // recomputes the identical filtering, so the AST write-back
      // is unnecessary.
      const items = sliceOfClauseItem(s.items);
      const array: ClauseItem[] = [];
      for (const x of items) array.push(x);
      let i: usize = 0;
      while (i < array.length) {
        const item = array[i];
        if (item.originalName.length !== 0) {
          const symbol = symbols(printer).getConst(item.name.ref);
          if (symbol !== null) {
            const namespace = symbol.namespaceAlias;
            if (namespace !== null) {
              if (namespace.wasOriginallyPropertyAccess) {
                const importRecord2 = importRecord(printer, namespace.importRecordIndex);
                printer.writer.addText("var ");
                printSymbol(printer, item.name.ref);
                printEquals(printer);
                printNamespaceAlias(printer, importRecord2, namespace);
                printSemicolonAfterStatement(printer);
                swapRemoved(array, i);
                if (i < array.length) {
                  printIndent(printer);
                  printSpaceBeforeIdentifier(printer);
                  printer.writer.addText("export");
                  printSpace(printer);
                }
                continue;
              }
            }
          }
        }
        i++;
      }
      if (array.length === 0) {
        printer.prevStmtTag = newTag;
        return;
      }
      printer.writer.push(ch("{"));
      if (!s.isSingleLine) {
        indent(printer);
      } else {
        printSpace(printer);
      }
      for (let i2 = 0; i2 < array.length; i2++) {
        const item = array[i2];
        if (i2 !== 0) {
          printer.writer.push(ch(","));
          if (s.isSingleLine) printSpace(printer);
        }
        if (!s.isSingleLine) {
          printNewline(printer);
          printIndent(printer);
        }
        const name = nameForSymbol(printer, item.name.ref);
        printExportClauseItem(printer, item);
      }
      if (!s.isSingleLine) {
        unindent(printer);
        printNewline(printer);
        printIndent(printer);
      } else {
        printSpace(printer);
      }
      printer.writer.push(ch("}"));
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SExportFrom: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      const importRecord2 = importRecord(printer, s.importRecordIndex);
      printer.writer.addText(printer.options.minifyWhitespace ? "export{" : "export {");
      if (!s.isSingleLine) {
        indent(printer);
      } else {
        printSpace(printer);
      }
      const items = sliceOfClauseItem(s.items);
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (i !== 0) {
          printer.writer.push(ch(","));
          if (s.isSingleLine) printSpace(printer);
        }
        if (!s.isSingleLine) {
          printNewline(printer);
          printIndent(printer);
        }
        printExportFromClauseItem(printer, item);
      }
      if (!s.isSingleLine) {
        unindent(printer);
        printNewline(printer);
        printIndent(printer);
      } else {
        printSpace(printer);
      }
      printer.writer.addText(printer.options.minifyWhitespace ? "}from" : "} from ");
      printImportRecordPath(printer, importRecord2);
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SLocal: {
      const s = other.value;
      // `const { a } = await import(…)` whose names are all bound
      // to exports declares nothing: only the load is left. The
      // other declarators keep their order around it.
      const decls = s.decls;
      let runStart: usize = 0;
      if (printer.options.hasDynamicImportItems && !s.isExport) {
        for (let i = 0; i < decls.length; i++) {
          const decl = decls[i];
          if (!bindsOnlyBoundImports(printer, decl)) continue;
          if (runStart < i) printLocalStmt(printer, stmt.loc, false, s.kind, fixedOf(decls, runStart, i));
          runStart = i + 1;
          const value = decl.value;
          if (value !== null) printUnusedLoad(printer, stmt.loc, value);
        }
      }
      if (runStart === 0 || runStart < decls.length) printLocalStmt(printer, stmt.loc, s.isExport, s.kind, fixedOf(decls, runStart));
      break;
    }
    case StmtTag.SIf: {
      const s = other.value;
      printIndent(printer);
      printIf(printer, s, stmt.loc);
      break;
    }
    case StmtTag.SDoWhile: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("do");
      const data = s.body.data;
      if (data.kind === StmtTag.SBlock) {
        const block = data.value;
        printSpace(printer);
        printBlock(printer, s.body.loc, sliceOfStmt(block.stmts), block.closeBraceLoc);
        printSpace(printer);
      } else {
        printNewline(printer);
        indent(printer);
        printStmt(printer, s.body);
        printSemicolonIfNeeded(printer);
        unindent(printer);
        printIndent(printer);
      }
      printer.writer.addText("while");
      printSpace(printer);
      printer.writer.push(ch("("));
      printExpr(printer, s.test, Level.Lowest, exprFlagNone());
      printer.writer.push(ch(")"));
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SForIn: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("for");
      printSpace(printer);
      printer.writer.push(ch("("));
      printForLoopInit(printer, s.init, exprFlagNone());
      printSpace(printer);
      printSpaceBeforeIdentifier(printer);
      printer.writer.addText("in");
      printSpace(printer);
      printExpr(printer, s.value, Level.Lowest, exprFlagNone());
      printer.writer.push(ch(")"));
      printBody(printer, s.body);
      break;
    }
    case StmtTag.SForOf: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("for");
      if (s.isAwait) printer.writer.addText(" await");
      printSpace(printer);
      printer.writer.push(ch("("));
      printer.forOfInitStart = printer.writer.length;
      printForLoopInit(printer, s.init, exprFlagIsFollowedByOf());
      printSpace(printer);
      printSpaceBeforeIdentifier(printer);
      printer.writer.addText("of");
      printSpace(printer);
      printExpr(printer, s.value, Level.Comma, exprFlagNone());
      printer.writer.push(ch(")"));
      printBody(printer, s.body);
      break;
    }
    case StmtTag.SWhile: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("while");
      printSpace(printer);
      printer.writer.push(ch("("));
      printExpr(printer, s.test, Level.Lowest, exprFlagNone());
      printer.writer.push(ch(")"));
      printBody(printer, s.body);
      break;
    }
    case StmtTag.SWith: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("with");
      printSpace(printer);
      printer.writer.push(ch("("));
      printExpr(printer, s.value, Level.Lowest, exprFlagNone());
      printer.writer.push(ch(")"));
      printBody(printer, s.body);
      break;
    }
    case StmtTag.SLabel: {
      const s = other.value;
      if (!printer.options.minifyWhitespace && printer.options.indent.count > 0) printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printSymbol(printer, s.name.ref);
      printer.writer.push(ch(":"));
      printBody(printer, s.stmt);
      break;
    }
    case StmtTag.STry: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("try");
      printSpace(printer);
      printBlock(printer, s.bodyLoc, sliceOfStmt(s.body), null);
      const catch_ = s.catch_;
      if (catch_ !== null) {
        printSpace(printer);
        addSourceMapping(printer, catch_.loc);
        printer.writer.addText("catch");
        const binding = catch_.binding;
        if (binding !== null) {
          printSpace(printer);
          printer.writer.push(ch("("));
          printBinding(printer, binding, TopLevelAndIsExport.initial());
          printer.writer.push(ch(")"));
        }
        printSpace(printer);
        printBlock(printer, catch_.bodyLoc, sliceOfStmt(catch_.body), null);
      }
      const finally_ = s.finally_;
      if (finally_ !== null) {
        printSpace(printer);
        addSourceMapping(printer, finally_.loc);
        printer.writer.addText("finally");
        printSpace(printer);
        printBlock(printer, finally_.bodyLoc, sliceOfStmt(finally_.stmts), null);
      }
      printNewline(printer);
      break;
    }
    case StmtTag.SFor: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("for");
      printSpace(printer);
      printer.writer.push(ch("("));
      const init = s.init;
      if (init !== null) printForLoopInit(printer, init, exprFlagNone());
      printer.writer.push(ch(";"));
      const test = s.test;
      if (test !== null) printExpr(printer, test, Level.Lowest, exprFlagNone());
      printer.writer.push(ch(";"));
      printSpace(printer);
      const update = s.update;
      if (update !== null) printExpr(printer, update, Level.Lowest, exprFlagNone());
      printer.writer.push(ch(")"));
      printBody(printer, s.body);
      break;
    }
    case StmtTag.SSwitch: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("switch");
      printSpace(printer);
      printer.writer.push(ch("("));
      printExpr(printer, s.test, Level.Lowest, exprFlagNone());
      printer.writer.push(ch(")"));
      printSpace(printer);
      printer.writer.push(ch("{"));
      printNewline(printer);
      indent(printer);
      const items = sliceOfCase(s.cases);
      for (const c of items) {
        printSemicolonIfNeeded(printer);
        printIndent(printer);
        addSourceMapping(printer, c.loc);
        const val = c.value;
        if (val !== null) {
          printer.writer.addText("case");
          printSpace(printer);
          printExpr(printer, val, Level.LogicalAnd, exprFlagNone());
        } else {
          printer.writer.addText("default");
        }
        printer.writer.push(ch(":"));
        const cBody = sliceOfStmt(c.body);
        if (cBody.length === 1) {
          const data = cBody[0].data;
          if (data.kind === StmtTag.SBlock) {
            const block = data.value;
            printSpace(printer);
            printBlock(printer, cBody[0].loc, sliceOfStmt(block.stmts), block.closeBraceLoc);
            printNewline(printer);
            continue;
          }
        }
        printNewline(printer);
        indent(printer);
        for (const st of cBody) {
          printSemicolonIfNeeded(printer);
          printStmt(printer, st);
        }
        unindent(printer);
      }
      unindent(printer);
      printIndent(printer);
      printer.writer.push(ch("}"));
      printNewline(printer);
      printer.needsSemicolon = false;
      break;
    }
    case StmtTag.SImport: {
      const s = other.value;
      const record = importRecord(printer, s.importRecordIndex);
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      if (printer.isBunPlatform) {
        if (record.tag === ImportRecordTag.Bun) {
          printGlobalBunImportStatement(printer, s);
          printer.prevStmtTag = newTag;
          return;
        }
      }
      if (record.path.isDisabled) {
        if ((record.flags & IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR) !== 0) {
          printer.writer.addText("var ");
          printSymbol(printer, s.namespaceRef);
          printEquals(printer);
          printDisabledImport(printer);
          printSemicolonAfterStatement(printer);
        }
        if (sliceOfClauseItem(s.items).length !== 0 || s.defaultName !== null) {
          printIndent(printer);
          printSpaceBeforeIdentifier(printer);
          printer.writer.addText(printer.options.minifyWhitespace ? "var{" : "var {");
          const defaultName = s.defaultName;
          if (defaultName !== null) {
            printSpace(printer);
            printer.writer.addText("default:");
            printSpace(printer);
            printSymbol(printer, defaultName.ref);
            if (sliceOfClauseItem(s.items).length !== 0) {
              printSpace(printer);
              printer.writer.push(ch(","));
              printSpace(printer);
              const items = sliceOfClauseItem(s.items);
              for (let i = 0; i < items.length; i++) {
                const item = items[i];
                printClauseItemAs(printer, item, ClauseItemAs.Var);
                if (i < sliceOfClauseItem(s.items).length - 1) {
                  printer.writer.push(ch(","));
                  printSpace(printer);
                }
              }
            }
          } else {
            const items = sliceOfClauseItem(s.items);
            for (let i = 0; i < items.length; i++) {
              const item = items[i];
              printClauseItemAs(printer, item, ClauseItemAs.Var);
              if (i < sliceOfClauseItem(s.items).length - 1) {
                printer.writer.push(ch(","));
                printSpace(printer);
              }
            }
          }
          printer.writer.push(ch("}"));
          printEquals(printer);
          if ((record.flags & IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR) !== 0) {
            printSymbol(printer, s.namespaceRef);
            printSemicolonAfterStatement(printer);
          } else {
            printDisabledImport(printer);
            printSemicolonAfterStatement(printer);
          }
        }
        printer.prevStmtTag = newTag;
        return;
      }
      if ((record.flags & IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS) !== 0 && record.path.isDisabled && importKindIsCommonJs(record.kind)) {
        printer.prevStmtTag = newTag;
        return;
      }
      printer.writer.addText("import");
      // `import defer` grammatically requires `* as ns`; if a
      // later pass stripped the star binding (or disabled it on
      // the record) the statement can no longer be printed as a
      // phase import, so drop the `defer` token rather than emit
      // `import defer"./x";`. scan_imports preserves the binding
      // for `phase_defer` imports, so this is belt-and-suspenders.
      const phaseDefer =
        (record.flags & IMPORT_RECORD_FLAGS_PHASE_DEFER) !== 0 && (record.flags & IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR) !== 0;
      if (phaseDefer) printer.writer.addText(" defer");
      let itemCount: usize = 0;
      const name = s.defaultName;
      if (name !== null) {
        printer.writer.push(ch(" "));
        printSymbol(printer, name.ref);
        itemCount++;
      }
      if (sliceOfClauseItem(s.items).length !== 0) {
        if (itemCount > 0) printer.writer.push(ch(","));
        printSpace(printer);
        printer.writer.push(ch("{"));
        if (!s.isSingleLine) {
          indent(printer);
        } else {
          printSpace(printer);
        }
        const items = sliceOfClauseItem(s.items);
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (i !== 0) {
            printer.writer.push(ch(","));
            if (s.isSingleLine) printSpace(printer);
          }
          if (!s.isSingleLine) {
            printNewline(printer);
            printIndent(printer);
          }
          printClauseItem(printer, item);
        }
        if (!s.isSingleLine) {
          unindent(printer);
          printNewline(printer);
          printIndent(printer);
        } else {
          printSpace(printer);
        }
        printer.writer.push(ch("}"));
        itemCount++;
      }
      if ((record.flags & IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR) !== 0) {
        if (itemCount > 0) printer.writer.push(ch(","));
        printSpace(printer);
        printer.writer.addText(printer.options.minifyWhitespace ? "*as" : "* as");
        printer.writer.push(ch(" "));
        printSymbol(printer, s.namespaceRef);
        itemCount++;
      }
      if (itemCount > 0) {
        if (
          !printer.options.minifyWhitespace ||
          (record.flags & IMPORT_RECORD_FLAGS_CONTAINS_IMPORT_STAR) !== 0 ||
          sliceOfClauseItem(s.items).length === 0
        )
          printer.writer.push(ch(" "));
        printer.writer.addText(printer.options.minifyWhitespace ? "from" : "from ");
      }
      printImportRecordPath(printer, record);
      // backwards compatibility: previously, we always stripped type
      if (printer.isBunPlatform) {
        const loader = record.loader;
        if (loader !== null) {
          switch (loader) {
            case Loader.Jsx:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"jsx"}' : ' with { type: "jsx" }');
              break;
            case Loader.Js:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"js"}' : ' with { type: "js" }');
              break;
            case Loader.Ts:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"ts"}' : ' with { type: "ts" }');
              break;
            case Loader.Tsx:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"tsx"}' : ' with { type: "tsx" }');
              break;
            case Loader.Css:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"css"}' : ' with { type: "css" }');
              break;
            case Loader.File:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"file"}' : ' with { type: "file" }');
              break;
            case Loader.Json:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"json"}' : ' with { type: "json" }');
              break;
            case Loader.Jsonc:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"jsonc"}' : ' with { type: "jsonc" }');
              break;
            case Loader.Toml:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"toml"}' : ' with { type: "toml" }');
              break;
            case Loader.Yaml:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"yaml"}' : ' with { type: "yaml" }');
              break;
            case Loader.Json5:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"json5"}' : ' with { type: "json5" }');
              break;
            case Loader.Xml:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"xml"}' : ' with { type: "xml" }');
              break;
            case Loader.Wasm:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"wasm"}' : ' with { type: "wasm" }');
              break;
            case Loader.Napi:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"napi"}' : ' with { type: "napi" }');
              break;
            case Loader.Base64:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"base64"}' : ' with { type: "base64" }');
              break;
            case Loader.Dataurl:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"dataurl"}' : ' with { type: "dataurl" }');
              break;
            case Loader.Text:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"text"}' : ' with { type: "text" }');
              break;
            case Loader.Bunsh:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"sh"}' : ' with { type: "sh" }');
              break;
            case Loader.Sqlite:
            case Loader.SqliteEmbedded:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"sqlite"}' : ' with { type: "sqlite" }');
              break;
            case Loader.Html:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"html"}' : ' with { type: "html" }');
              break;
            case Loader.Md:
              printer.writer.addText(printer.options.minifyWhitespace ? 'with{type:"md"}' : ' with { type: "md" }');
              break;
          }
        }
      }
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SBlock: {
      const s = other.value;
      printIndent(printer);
      printBlock(printer, stmt.loc, sliceOfStmt(s.stmts), s.closeBraceLoc);
      printNewline(printer);
      break;
    }
    case StmtTag.SDebugger:
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("debugger");
      printSemicolonAfterStatement(printer);
      break;
    case StmtTag.SDirective: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printStringLiteralUtf8(printer, s.value, false);
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SBreak: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("break");
      const label = s.label;
      if (label !== null) {
        printer.writer.push(ch(" "));
        printSymbol(printer, label.ref);
      }
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SContinue: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("continue");
      const label = s.label;
      if (label !== null) {
        printer.writer.push(ch(" "));
        printSymbol(printer, label.ref);
      }
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SReturn: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("return");
      const value = s.value;
      if (value !== null) {
        printSpace(printer);
        printExpr(printer, value, Level.Lowest, exprFlagNone());
      }
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SThrow: {
      const s = other.value;
      printIndent(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, stmt.loc);
      printer.writer.addText("throw");
      printSpace(printer);
      printExpr(printer, s.value, Level.Lowest, exprFlagNone());
      printSemicolonAfterStatement(printer);
      break;
    }
    case StmtTag.SExpr: {
      const s = other.value;
      if (!printer.options.minifyWhitespace && printer.options.indent.count > 0) printIndent(printer);
      printer.stmtStart = printer.writer.length;
      printExpr(printer, s.value, Level.Lowest, exprFlagExprResultIsUnused());
      printSemicolonAfterStatement(printer);
      break;
    }
    default: {
      const name = nameOfStmtTag(other.kind);
      unreachable();
    }
  }
  printer.prevStmtTag = newTag;
}
