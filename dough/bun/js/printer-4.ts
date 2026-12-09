import { ch, fixedOf } from "dough";
import { isText } from "../rust/bytes.ts";
import { hasStack } from "./base/failure.ts";
import { isValidRef } from "./base/ref.ts";
import { isIdentifier } from "./base/text.ts";
import { StmtTag } from "./ast-stmt.ts";
import { Level, OpCode, TABLE, levelGte, levelSub, opCodeIsPrefix, opTableGetPtrConst } from "./ast-op.ts";
import { Target } from "./ast-target.ts";
import { Format } from "./options-types-bundle-enums.ts";
import { Property } from "./ast-g.ts";
import { FnFlag, PropertyFlag } from "./ast.ts";
import { CallKind, CallUnwrap, ESpecialKind, NoTomlDateTimeKind } from "./ast-e.ts";
import { EString, ETemplate, TemplateContentsKind, TemplatePart, flattenedDeref, tomlDateTimeKindTemporalClass } from "./ast-e-2.ts";
import type { Flattened } from "./ast-e-2.ts";
import { EXPR_EMPTY, Expr, ExprTag } from "./ast-expr.ts";
import { exprDataAsEString } from "./ast-expr-2.ts";
import { ImportItemStatus, NoOptionalChain, OptionalChain } from "./ast-nodes.ts";
import {
  BinaryExpressionPrinter,
  ExprFlag,
  Printer,
  binaryCheckAndPrepare,
  binaryVisitRightAndFinish,
  exprFlagForbidCall,
  exprFlagHasNonOptionalChainParent,
  exprFlagNone,
  indent,
  isIdentifierOrNumericConstantOrPropertyAccess,
  mangledPropName,
  printIndent,
  printNewline,
  printSpace,
  sliceOfStmt,
  unindent,
} from "./printer.ts";
import {
  addSourceMapping,
  addSourceMappingForName,
  importRecord,
  isDeferredRequire,
  isUnboundEvalIdentifier,
  isUnboundIdentifier,
  markObjectBrace,
  nameForSymbol,
  printBlock,
  printClass,
  printFnArgs,
  printFunc,
  printRequireError,
  printSpaceBeforeIdentifier,
  printStringCharactersUtf8,
  printSymbol,
  printUndefined,
  symbols,
} from "./printer-2.ts";
import {
  printPure,
  printRawTemplateLiteral,
  printRequireOrImportExpr,
  printStringLiteralEString,
  printStringLiteralUtf8,
} from "./printer-3.ts";
import {
  partClone,
  printCallee,
  printCommonjsExportIdentifier,
  printNamespaceAlias,
  printProperty,
  printRegExpLiteral,
  printSpaceBeforeOperator,
  printStringCharactersEString,
} from "./printer-5.ts";
import {
  importMemberBinding,
  printDisabledImport,
  printIdentifier,
  printInlinedEnum,
  printNumber,
  tryToGetImportedEnumValue,
} from "./printer-8.ts";
import { templateContentsCooked } from "./bun-core.ts";
import {
  IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS,
  IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_REQUIRE,
  IMPORT_RECORD_FLAGS_WAS_UNRESOLVED,
  NO_COMMENTS,
  UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS,
  UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER,
} from "./tables.ts";

export function printExpr(printer: Printer, expr: Expr, level: Level, inFlags: u8): void {
  if (!hasStack()) {
    printer.stackOverflowed = true;
    return;
  }
  let flags: u8 = inFlags;
  const data = expr.data;
  switch (data.kind) {
    case ExprTag.EMissing:
      return;
    case ExprTag.EUndefined:
      addSourceMapping(printer, expr.loc);
      printUndefined(printer, expr.loc, level);
      return;
    case ExprTag.ESuper:
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("super");
      return;
    case ExprTag.ENull:
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("null");
      return;
    case ExprTag.EThis:
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("this");
      return;
    case ExprTag.ESpread: {
      const e = data.value;
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("...");
      printExpr(printer, e.value, Level.Comma, exprFlagNone());
      return;
    }
    case ExprTag.ENewTarget:
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("new.target");
      return;
    case ExprTag.EImportMeta:
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      if (printer.options.moduleType === Format.InternalBakeDev) {
        printSymbol(printer, printer.options.hmrRef);
        printer.writer.addText(".importMeta");
        return;
      }
      if (!isValidRef(printer.options.importMetaRef)) {
        // Most of the time, leave it in there
        printer.writer.addText("import.meta");
        return;
      }
      printSymbol(printer, printer.options.importMetaRef);
      return;
    case ExprTag.EImportMetaMain: {
      const data2 = data.value;
      if (printer.options.moduleType === Format.Esm && printer.options.target !== Target.Node) {
        // Node.js doesn't support import.meta.main
        // Most of the time, leave it in there
        const wrap = data2 && levelGte(level, Level.Prefix);
        if (wrap) printer.writer.push(ch("("));
        if (data2) {
          addSourceMapping(printer, expr.loc);
          printer.writer.push(ch("!"));
        } else {
          printSpaceBeforeIdentifier(printer);
          addSourceMapping(printer, expr.loc);
        }
        printer.writer.addText("import.meta.main");
        if (wrap) {
          printer.writer.push(ch(")"));
          return;
        }
        return;
      }
      const wrap = levelGte(level, Level.Equals);
      if (wrap) printer.writer.push(ch("("));
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      const require = printer.options.requireRef;
      if (require !== null) {
        printSymbol(printer, require);
      } else {
        printer.writer.addText("require");
      }
      if (data2) {
        printer.writer.addText(printer.options.minifyWhitespace ? ".main!=" : ".main != ");
      } else {
        printer.writer.addText(printer.options.minifyWhitespace ? ".main==" : ".main == ");
      }
      if (printer.options.target === Target.Node) {
        const require2 = printer.options.requireRef;
        if (require2 !== null) {
          printSymbol(printer, require2);
          printer.writer.addText(".module");
        } else {
          printer.writer.addText("module");
        }
      } else if (isValidRef(printer.options.commonjsModuleRef)) {
        printSymbol(printer, printer.options.commonjsModuleRef);
      } else {
        printer.writer.addText("module");
      }
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.ESpecial: {
      const special = data.value;
      switch (special.kind) {
        case ESpecialKind.ModuleExports:
          printSpaceBeforeIdentifier(printer);
          addSourceMapping(printer, expr.loc);
          if (printer.options.commonjsModuleExportsAssignedDeoptimized) {
            if (isValidRef(printer.options.commonjsModuleRef)) {
              printSymbol(printer, printer.options.commonjsModuleRef);
            } else {
              printer.writer.addText("module");
            }
            printer.writer.addText(".exports");
            return;
          }
          printSymbol(printer, printer.options.commonjsNamedExportsRef);
          return;
        case ESpecialKind.HotEnabled:
          printSymbol(printer, printer.options.hmrRef);
          printer.writer.addText(".indirectHot");
          return;
        case ESpecialKind.HotData:
          printSymbol(printer, printer.options.hmrRef);
          printer.writer.addText(".data");
          return;
        case ESpecialKind.HotAccept:
          printSymbol(printer, printer.options.hmrRef);
          printer.writer.addText(".accept");
          return;
        case ESpecialKind.HotAcceptVisited:
          printSymbol(printer, printer.options.hmrRef);
          printer.writer.addText(".acceptSpecifiers");
          return;
        case ESpecialKind.HotDisabled:
          printExpr(printer, new Expr(expr.loc, { kind: ExprTag.EUndefined }), level, inFlags);
          return;
        case ESpecialKind.ResolvedSpecifierString: {
          const index = special.value;
          printStringLiteralUtf8(printer, importRecord(printer, index).path.pretty, true);
          return;
        }
      }
    }
    case ExprTag.ECommonjsExportIdentifier: {
      const id = data.value;
      printCommonjsExportIdentifier(printer, id, expr.loc, false);
      return;
    }
    case ExprTag.ENew: {
      const e = data.value;
      const hasPureComment = e.canBeUnwrappedIfUnused === CallUnwrap.IfUnused && printer.options.printDceAnnotations;
      const wrap = levelGte(level, Level.Call) || (hasPureComment && levelGte(level, Level.Postfix));
      if (wrap) printer.writer.push(ch("("));
      if (hasPureComment) printPure(printer);
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("new");
      printSpace(printer);
      printExpr(printer, e.target, Level.New, exprFlagForbidCall());
      const args = e.args;
      if (args.length !== 0 || levelGte(level, Level.Postfix)) {
        printer.writer.push(ch("("));
        if (args.length !== 0) {
          printExpr(printer, args[0], Level.Comma, exprFlagNone());
          for (let i = 1; i < args.length; i++) {
            const arg = args[i];
            printer.writer.push(ch(","));
            printSpace(printer);
            printExpr(printer, arg, Level.Comma, exprFlagNone());
          }
        }
        if (e.closeParensLoc > expr.loc) addSourceMapping(printer, e.closeParensLoc);
        printer.writer.push(ch(")"));
      }
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.ECall: {
      const e = data.value;
      let wrap: boolean = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
      let targetFlags: u8 = exprFlagNone();
      if (e.optionalChain === NoOptionalChain.None) {
        targetFlags = exprFlagHasNonOptionalChainParent();
      } else if ((flags & (1 << ExprFlag.HasNonOptionalChainParent)) !== 0) {
        wrap = true;
      }
      const hasPureComment = e.canBeUnwrappedIfUnused === CallUnwrap.IfUnused && printer.options.printDceAnnotations;
      if (hasPureComment && levelGte(level, Level.Postfix)) wrap = true;
      if (wrap) printer.writer.push(ch("("));
      if (hasPureComment) {
        const wasStmtStart = printer.stmtStart === printer.writer.length;
        printPure(printer);
        if (wasStmtStart) printer.stmtStart = printer.writer.length;
      }
      // We only want to generate an unbound eval() in CommonJS
      const isUnboundEval =
        e.kind !== CallKind.DirectEval && isUnboundEvalIdentifier(printer, e.target) && e.optionalChain === NoOptionalChain.None;
      if (isUnboundEval) {
        printer.writer.addText("(0,");
        printSpace(printer);
        printExpr(printer, e.target, Level.Postfix, exprFlagNone());
        printer.writer.push(ch(")"));
      } else {
        printCallee(printer, e.target, targetFlags);
      }
      if (e.optionalChain !== NoOptionalChain.None && e.optionalChain === OptionalChain.Start) printer.writer.addText("?.");
      printer.writer.push(ch("("));
      const args = e.args;
      if (args.length !== 0) {
        printExpr(printer, args[0], Level.Comma, exprFlagNone());
        for (let i = 1; i < args.length; i++) {
          const arg = args[i];
          printer.writer.push(ch(","));
          printSpace(printer);
          printExpr(printer, arg, Level.Comma, exprFlagNone());
        }
      }
      if (e.closeParenLoc > expr.loc) addSourceMapping(printer, e.closeParenLoc);
      printer.writer.push(ch(")"));
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.ERequireMain: {
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      const requireRef = printer.options.requireRef;
      if (requireRef !== null) {
        printSymbol(printer, requireRef);
        printer.writer.addText(".main");
        return;
      }
      if (printer.options.moduleType === Format.InternalBakeDev) {
        printer.writer.addText("false");
        return;
      }
      printer.writer.addText("require.main");
      return;
    }
    case ExprTag.ERequireCallTarget: {
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      const requireRef = printer.options.requireRef;
      if (requireRef !== null) {
        printSymbol(printer, requireRef);
        return;
      }
      if (printer.options.moduleType === Format.InternalBakeDev) {
        printSymbol(printer, printer.options.hmrRef);
        printer.writer.addText(".require");
        return;
      }
      printer.writer.addText("require");
      return;
    }
    case ExprTag.ERequireResolveCallTarget: {
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      const requireRef = printer.options.requireRef;
      if (requireRef !== null) {
        printSymbol(printer, requireRef);
        printer.writer.addText(".resolve");
        return;
      }
      if (printer.options.moduleType === Format.InternalBakeDev) {
        printSymbol(printer, printer.options.hmrRef);
        printer.writer.addText(".requireResolve");
        return;
      }
      printer.writer.addText("require.resolve");
      return;
    }
    case ExprTag.ERequireString: {
      const e = data.value;
      addSourceMapping(printer, expr.loc);
      printRequireOrImportExpr(printer, e.importRecordIndex, e.unwrappedId !== 0xffffffff, NO_COMMENTS, EXPR_EMPTY, level, flags);
      return;
    }
    case ExprTag.ERequireResolveString: {
      const e = data.value;
      const wrap = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
      if (wrap) printer.writer.push(ch("("));
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      const requireRef = printer.options.requireRef;
      if (requireRef !== null) {
        printSymbol(printer, requireRef);
        printer.writer.addText(".resolve");
      } else if (printer.options.moduleType === Format.InternalBakeDev) {
        printSymbol(printer, printer.options.hmrRef);
        printer.writer.addText(".requireResolve");
      } else {
        printer.writer.addText("require.resolve");
      }
      printer.writer.push(ch("("));
      printStringLiteralUtf8(printer, importRecord(printer, e).path.text, true);
      printer.writer.push(ch(")"));
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EImport: {
      const e = data.value;
      if (e.isImportRecordNull()) {
        const wrap = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
        if (wrap) printer.writer.push(ch("("));
        printSpaceBeforeIdentifier(printer);
        addSourceMapping(printer, expr.loc);
        if (printer.options.moduleType === Format.InternalBakeDev) {
          printSymbol(printer, printer.options.hmrRef);
          printer.writer.addText(".dynamicImport(");
        } else {
          printer.writer.addText("import(");
        }
        printExpr(printer, e.expr, Level.Comma, exprFlagNone());
        if (!e.options.isMissing()) {
          printer.writer.addText(printer.options.minifyWhitespace ? "," : ", ");
          printExpr(printer, e.options, Level.Comma, 0);
        }
        printer.writer.push(ch(")"));
        if (wrap) {
          printer.writer.push(ch(")"));
          return;
        }
        return;
      }
      addSourceMapping(printer, expr.loc);
      printRequireOrImportExpr(printer, e.importRecordIndex, false, NO_COMMENTS, e.options, level, flags);
      return;
    }
    case ExprTag.EDot: {
      const e = data.value;
      const isOptionalChain = e.optionalChain !== NoOptionalChain.None && e.optionalChain === OptionalChain.Start;
      let wrap: boolean = false;
      if (e.optionalChain === NoOptionalChain.None) {
        flags |= 1 << ExprFlag.HasNonOptionalChainParent;
        // Inline cross-module TypeScript enum references here
        const inlined = tryToGetImportedEnumValue(printer, e.target, e.name);
        if (inlined !== null) {
          printInlinedEnum(printer, inlined, e.name, level);
          return;
        }
        if (e.isImportPropertyUse) {
          const binding = importMemberBinding(printer, e.target, e.name);
          if (binding !== null) {
            printExpr(printer, binding, level, flags);
            return;
          }
        }
      } else {
        if ((flags & (1 << ExprFlag.HasNonOptionalChainParent)) !== 0) {
          wrap = true;
          printer.writer.push(ch("("));
        }
        flags &= ~(1 << ExprFlag.HasNonOptionalChainParent);
      }
      flags &= (1 << ExprFlag.HasNonOptionalChainParent) | (1 << ExprFlag.ForbidCall);
      printExpr(printer, e.target, Level.Postfix, flags);
      if (isIdentifier(e.name)) {
        if (isOptionalChain) {
          printer.writer.addText("?.");
        } else {
          if (printer.prevNumEnd === printer.writer.length) {
            // "1.toString" is a syntax error, so print "1 .toString" instead
            printer.writer.push(ch(" "));
          }
          printer.writer.push(ch("."));
        }
        addSourceMapping(printer, e.nameLoc);
        printIdentifier(printer, e.name);
      } else {
        if (isOptionalChain) {
          printer.writer.addText("?.[");
        } else {
          printer.writer.push(ch("["));
        }
        printStringLiteralUtf8(printer, e.name, false);
        printer.writer.push(ch("]"));
      }
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EIndex: {
      const e = data.value;
      let wrap: boolean = false;
      if (e.optionalChain === NoOptionalChain.None) {
        flags |= 1 << ExprFlag.HasNonOptionalChainParent;
        const str = exprDataAsEString(e.index.data);
        if (str !== null) {
          const str2: Flattened = str.flattened();
          if (flattenedDeref(str2).isUtf8()) {
            const value = tryToGetImportedEnumValue(printer, e.target, flattenedDeref(str2).slice8());
            if (value !== null) {
              printInlinedEnum(printer, value, flattenedDeref(str2).slice8(), level);
              return;
            }
          }
        }
        if (e.isImportPropertyUse) {
          const str2 = exprDataAsEString(e.index.unwrapInlined().data);
          if (str2 !== null) {
            const str3 = str2.flattened();
            if (flattenedDeref(str3).isUtf8()) {
              const binding = importMemberBinding(printer, e.target, flattenedDeref(str3).slice8());
              if (binding !== null) {
                printExpr(printer, binding, level, flags);
                return;
              }
            }
          }
        }
      } else {
        if ((flags & (1 << ExprFlag.HasNonOptionalChainParent)) !== 0) {
          wrap = true;
          printer.writer.push(ch("("));
        }
        flags &= ~(1 << ExprFlag.HasNonOptionalChainParent);
      }
      // The index target is not directly followed by `of`.
      flags &= ~(1 << ExprFlag.IsFollowedByOf);
      printExpr(printer, e.target, Level.Postfix, flags);
      const isOptionalChainStart = e.optionalChain !== NoOptionalChain.None && e.optionalChain === OptionalChain.Start;
      if (isOptionalChainStart) printer.writer.addText("?.");
      const data2 = e.index.data;
      if (data2.kind === ExprTag.EPrivateIdentifier) {
        const priv = data2.value;
        if (!isOptionalChainStart) printer.writer.push(ch("."));
        addSourceMapping(printer, e.index.loc);
        printSymbol(printer, priv);
      } else {
        printer.writer.push(ch("["));
        addSourceMapping(printer, e.index.loc);
        printExpr(printer, e.index, Level.Lowest, exprFlagNone());
        printer.writer.push(ch("]"));
      }
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EIf: {
      const e = data.value;
      const wrap = levelGte(level, Level.Conditional);
      if (wrap) {
        printer.writer.push(ch("("));
        flags &= ~(1 << ExprFlag.ForbidIn);
      }
      printExpr(printer, e.test, Level.Conditional, flags);
      printSpace(printer);
      printer.writer.push(ch("?"));
      printSpace(printer);
      printExpr(printer, e.yes, Level.Yield, exprFlagNone());
      printSpace(printer);
      printer.writer.push(ch(":"));
      printSpace(printer);
      flags |= 1 << ExprFlag.ForbidIn;
      printExpr(printer, e.no, Level.Yield, flags);
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EArrow: {
      const e = data.value;
      const wrap = levelGte(level, Level.Assign);
      if (wrap) printer.writer.push(ch("("));
      if (e.isAsync) {
        addSourceMapping(printer, expr.loc);
        printSpaceBeforeIdentifier(printer);
        printer.writer.addText("async");
        printSpace(printer);
      }
      printFnArgs(printer, e.isAsync ? null : expr.loc, e.args, e.hasRestArg, true);
      printer.writer.addText(printer.options.minifyWhitespace ? "=>" : " => ");
      let wasPrinted: boolean = false;
      if (e.body.stmts.length === 1 && e.preferExpr) {
        const data2 = sliceOfStmt(e.body.stmts)[0].data;
        if (data2.kind === StmtTag.SReturn) {
          const ret = data2.value;
          const val = ret.value;
          if (val !== null) {
            printer.arrowExprStart = printer.writer.length;
            printExpr(printer, val, Level.Comma, 1 << ExprFlag.ForbidIn);
            wasPrinted = true;
          }
        }
      }
      if (!wasPrinted) printBlock(printer, e.body.loc, sliceOfStmt(e.body.stmts), null);
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EFunction: {
      const e = data.value;
      const n = printer.writer.length;
      const wrap = printer.stmtStart === n || printer.exportDefaultStart === n;
      if (wrap) printer.writer.push(ch("("));
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      if ((e.func.flags & (1 << FnFlag.IsAsync)) !== 0) printer.writer.addText("async ");
      printer.writer.addText("function");
      if ((e.func.flags & (1 << FnFlag.IsGenerator)) !== 0) {
        printer.writer.push(ch("*"));
        printSpace(printer);
      }
      const sym = e.func.name;
      if (sym !== null) {
        printSpaceBeforeIdentifier(printer);
        addSourceMapping(printer, sym.loc);
        printSymbol(printer, sym.ref);
      }
      printFunc(printer, e.func);
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EClass: {
      const e = data.value;
      const n = printer.writer.length;
      const wrap = printer.stmtStart === n || printer.exportDefaultStart === n;
      if (wrap) printer.writer.push(ch("("));
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("class");
      const name = e.className;
      if (name !== null) {
        printer.writer.push(ch(" "));
        addSourceMapping(printer, name.loc);
        printSymbol(printer, name.ref);
      }
      printClass(printer, e);
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EArray: {
      const e = data.value;
      addSourceMapping(printer, expr.loc);
      printer.writer.push(ch("["));
      const items = e.items;
      if (items.length !== 0) {
        if (!e.isSingleLine) indent(printer);
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (i !== 0) {
            printer.writer.push(ch(","));
            if (e.isSingleLine) printSpace(printer);
          }
          if (!e.isSingleLine) {
            printNewline(printer);
            printIndent(printer);
          }
          printExpr(printer, item, Level.Comma, exprFlagNone());
          if (i === items.length - 1) {
            const data2 = item.data;
            if (data2.kind === ExprTag.EMissing) {
              // Make sure there's a comma after trailing missing items
              printer.writer.push(ch(","));
            }
          }
        }
        if (!e.isSingleLine) {
          unindent(printer);
          printNewline(printer);
          printIndent(printer);
        }
      }
      if (e.closeBracketLoc > expr.loc) addSourceMapping(printer, e.closeBracketLoc);
      printer.writer.push(ch("]"));
      return;
    }
    case ExprTag.EObject: {
      const e = data.value;
      const n = printer.writer.length;
      const wrap = printer.stmtStart === n || printer.arrowExprStart === n;
      const props = e.properties;
      const isDeferred = (it: Property): boolean => (it.flags & (1 << PropertyFlag.IsDeferredRequire)) !== 0;
      if (wrap) printer.writer.push(ch("("));
      addSourceMapping(printer, expr.loc);
      markObjectBrace(printer);
      printer.writer.push(ch("{"));
      if (props.length !== 0) {
        if (!e.isSingleLine) indent(printer);
        if (e.isSingleLine) {
          printSpace(printer);
        } else {
          printNewline(printer);
          printIndent(printer);
        }
        printProperty(printer, props[0]);
        if (props.length > 1) {
          for (let i = 1; i < props.length; i++) {
            const property = props[i];
            printer.writer.push(ch(","));
            if (e.isSingleLine) {
              printSpace(printer);
            } else {
              printNewline(printer);
              printIndent(printer);
            }
            printProperty(printer, property);
          }
        }
        if (e.isSingleLine) {
          printSpace(printer);
        } else {
          unindent(printer);
          printNewline(printer);
          printIndent(printer);
        }
      }
      if (e.closeBraceLoc > expr.loc) {
        addSourceMapping(printer, e.closeBraceLoc);
        markObjectBrace(printer);
      }
      printer.writer.push(ch("}"));
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean: {
      const e = data.value;
      addSourceMapping(printer, expr.loc);
      if (printer.options.minifySyntax) {
        if (levelGte(level, Level.Prefix)) {
          printer.writer.addText(e ? "(!0)" : "(!1)");
          return;
        }
        printer.writer.addText(e ? "!0" : "!1");
        return;
      }
      printSpaceBeforeIdentifier(printer);
      printer.writer.addText(e ? "true" : "false");
      return;
    }
    case ExprTag.EString: {
      const e = data.value;
      // The `--no-bundle` data-loader path prints the TOML AST
      // as-is; the bundler lowers these to a real call first.
      const kind = e.tomlDatetime;
      if (kind !== NoTomlDateTimeKind.None) {
        const wrap = levelGte(level, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
        if (wrap) printer.writer.push(ch("("));
        printSpaceBeforeIdentifier(printer);
        addSourceMapping(printer, expr.loc);
        printer.writer.addText("Temporal.");
        printer.writer.add(tomlDateTimeKindTemporalClass(kind));
        printer.writer.addText('.from("');
        // Always ASCII (validated by the TOML scanner); no escaping.
        printer.writer.add(e.slice8());
        printer.writer.addText('")');
        if (wrap) printer.writer.push(ch(")"));
        return;
      }
      const e2: Flattened = e.flattened();
      addSourceMapping(printer, expr.loc);
      // If this was originally a template literal, print it as one as long as we're not minifying.
      // One that is a whole statement stays a template literal: as a string it could be a directive.
      if (
        flattenedDeref(e2).preferTemplate &&
        (!printer.options.minifySyntax || (level === Level.Lowest && (flags & (1 << ExprFlag.ExprResultIsUnused)) !== 0))
      ) {
        printer.writer.push(ch("`"));
        printStringCharactersEString(printer, flattenedDeref(e2), ch("`"));
        printer.writer.push(ch("`"));
        return;
      }
      printStringLiteralEString(printer, flattenedDeref(e2), true);
      return;
    }
    case ExprTag.ETemplate: {
      const e = data.value;
      // Print from a thread-local shallow copy of the template
      // node. The fold below must NOT be persisted into the
      // shared AST: during bundling the same module's parts can
      // be printed concurrently into multiple chunks
      // (multi-entry, non-split builds), so writing the folded
      // template back through the arena pointer
      // would be a cross-thread data race. Re-prints recompute
      // the identical fold, so emitted output is unchanged.
      const head = e.head;
      let e2: ETemplate = new ETemplate(
        e.tag,
        e.parts,
        head.kind === TemplateContentsKind.Cooked
          ? { kind: TemplateContentsKind.Cooked, value: head.value.copy() }
          : { kind: TemplateContentsKind.Raw, value: head.value },
      );
      if (e2.tag === null && (printer.options.minifySyntax || printer.wasLazyExport)) {
        // Bump-allocated (printer arena) so the folded
        // template's parts outlive the inner block: the
        // thread-local `e` above keeps the parts slice alive
        // through the print loop at the end of this arm.
        const replaced: TemplatePart[] = [];
        const items = e2.getParts();
        for (let i = 0; i < items.length; i++) {
          const part = items[i];
          const part2 = partClone(part);
          const data2 = part2.value.data;
          const inlinedValue =
            data2.kind === ExprTag.ENameOfSymbol
              ? new Expr(part2.value.loc, { kind: ExprTag.EString, value: EString.init(mangledPropName(printer, data2.value.ref)) })
              : data2.kind === ExprTag.EDot
                ? null
                : null;
          if (inlinedValue !== null) {
            if (replaced.length === 0) {
              const items2 = e2.getParts();
              for (let i2 = 0; i2 < i; i2++) replaced.push(partClone(items2[i2]));
            }
            part2.value = inlinedValue;
            replaced.push(part2);
          } else if (replaced.length !== 0) {
            replaced.push(part2);
          }
        }
        if (replaced.length !== 0) {
          // Build a
          // local `Template` (not a StoreRef alias) so `fold`'s
          // `mem::take(self.head)` doesn't clobber the AST node.
          // `replaced` is leaked into the bump arena, so the
          // parts slice stays valid past this block.
          const partsSlice = fixedOf(replaced);
          const head2 = e2.head;
          const copy: ETemplate = new ETemplate(
            e2.tag,
            partsSlice,
            head2.kind === TemplateContentsKind.Cooked
              ? { kind: TemplateContentsKind.Cooked, value: head2.value.copy() }
              : { kind: TemplateContentsKind.Raw, value: head2.value },
          );
          const e22 = copy.fold(expr.loc);
          const data2 = e22.data;
          if (data2.kind === ExprTag.EString) {
            const s = data2.value;
            printer.writer.push(ch('"'));
            printStringCharactersUtf8(printer, s.slice8(), ch('"'));
            printer.writer.push(ch('"'));
            return;
          }
          if (data2.kind === ExprTag.ETemplate) {
            const t = data2.value;
            // Use the folded template for the print path
            // below — assigned to the thread-local `e`,
            // never written back into the shared AST node
            // (see the comment at the top of this arm).
            // Field values are arena/store-backed in both
            // fold paths (the bail-out path aliases the
            // stack `copy`, but its `parts`/`head` payloads
            // are bump-allocated above), so copying the
            // fields out is safe even though `t` itself may
            // point at `copy`.
            const head3 = t.head;
            e2 = new ETemplate(
              t.tag,
              t.parts,
              head3.kind === TemplateContentsKind.Cooked
                ? { kind: TemplateContentsKind.Cooked, value: head3.value.copy() }
                : { kind: TemplateContentsKind.Raw, value: head3.value },
            );
          }
        }
        // Convert no-substitution template literals into strings if it's smaller
        if (e2.getParts().length === 0) {
          addSourceMapping(printer, expr.loc);
          printStringCharactersEString(printer, templateContentsCooked(e2.head), ch("`"));
          return;
        }
      }
      const tag = e2.tag;
      if (tag !== null) {
        addSourceMapping(printer, expr.loc);
        printCallee(printer, tag.expr, exprFlagNone());
      } else {
        addSourceMapping(printer, expr.loc);
      }
      printer.writer.push(ch("`"));
      const head2 = e2.head;
      if (head2.kind === TemplateContentsKind.Raw) {
        const raw = head2.value;
        printRawTemplateLiteral(printer, raw);
      } else {
        const cooked = head2.value;
        if (cooked.isPresent()) {
          const cooked2: Flattened = cooked.flattened();
          printStringCharactersEString(printer, flattenedDeref(cooked2), ch("`"));
        }
      }
      const items = e2.getParts();
      for (const part of items) {
        printer.writer.addText("${");
        printExpr(printer, part.value, Level.Lowest, exprFlagNone());
        printer.writer.push(ch("}"));
        const tail = part.tail;
        if (tail.kind === TemplateContentsKind.Raw) {
          const raw2 = tail.value;
          printRawTemplateLiteral(printer, raw2);
        } else {
          const cooked = tail.value;
          if (cooked.isPresent()) {
            const local: Flattened = cooked.flattened();
            printStringCharactersEString(printer, flattenedDeref(local), ch("`"));
          }
        }
      }
      printer.writer.push(ch("`"));
      return;
    }
    case ExprTag.ERegExp: {
      const e = data.value;
      addSourceMapping(printer, expr.loc);
      printRegExpLiteral(printer, e);
      return;
    }
    case ExprTag.EBigInt: {
      const e = data.value;
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.add(e.value);
      printer.writer.push(ch("n"));
      return;
    }
    case ExprTag.ENumber: {
      const e = data.value;
      addSourceMapping(printer, expr.loc);
      printNumber(printer, e, level);
      return;
    }
    case ExprTag.EIdentifier: {
      const e = data.value;
      const name = nameForSymbol(printer, e);
      // A for-of loop initializer must not start with the token "let" and
      // must not be the exact token sequence "async of" (e.g. the escaped
      // identifier in "for (\u0061sync of []) ;"), so wrap in parentheses.
      const isCalled = isDeferredRequire(printer, e);
      const wrap =
        (printer.writer.length === printer.forOfInitStart &&
          (isText(name, "let") || (isText(name, "async") && (flags & (1 << ExprFlag.IsFollowedByOf)) !== 0))) ||
        isCalled;
      if (wrap) printer.writer.push(ch("("));
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printIdentifier(printer, name);
      if (isCalled) {
        // A `var` can be read before its declaration.
        printer.writer.addText("?.()");
      }
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EImportIdentifier: {
      const e = data.value;
      // Potentially use a property access instead of an identifier
      let didPrint: boolean = false;
      const ref = printer.options.moduleType !== Format.InternalBakeDev ? symbols(printer).follow(e) : e;
      const symbol = symbols(printer).getConst(ref)!;
      if (symbol.importItemStatus === ImportItemStatus.Missing) {
        printUndefined(printer, expr.loc, level);
        didPrint = true;
      } else {
        const namespace = symbol.namespaceAlias;
        if (namespace !== null) {
          if (namespace.importRecordIndex < printer.importRecords.length) {
            const importRecord2 = importRecord(printer, namespace.importRecordIndex);
            if (namespace.wasOriginallyPropertyAccess) {
              didPrint = true;
              printSpaceBeforeIdentifier(printer);
              addSourceMapping(printer, expr.loc);
              printNamespaceAlias(printer, importRecord2, namespace);
            } else if ((importRecord2.flags & IMPORT_RECORD_FLAGS_WAS_ORIGINALLY_REQUIRE) !== 0 && importRecord2.path.isDisabled) {
              addSourceMapping(printer, expr.loc);
              if (
                (importRecord2.flags & (IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS | IMPORT_RECORD_FLAGS_WAS_UNRESOLVED)) ===
                (IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS | IMPORT_RECORD_FLAGS_WAS_UNRESOLVED)
              ) {
                printRequireError(printer, importRecord2.path.text);
              } else {
                printDisabledImport(printer);
              }
              didPrint = true;
            }
          }
          if (!didPrint) {
            didPrint = true;
            printSpaceBeforeIdentifier(printer);
            addSourceMapping(printer, expr.loc);
            printSymbol(printer, namespace.namespaceRef);
            const alias = namespace.alias;
            if (isIdentifier(alias)) {
              printer.writer.push(ch("."));
              printIdentifier(printer, alias);
            } else {
              printer.writer.push(ch("["));
              printStringLiteralUtf8(printer, alias, false);
              printer.writer.push(ch("]"));
            }
          }
        }
      }
      if (!didPrint) {
        printSpaceBeforeIdentifier(printer);
        addSourceMapping(printer, expr.loc);
        printSymbol(printer, e);
        return;
      }
      return;
    }
    case ExprTag.EAwait: {
      const e = data.value;
      const wrap = levelGte(level, Level.Prefix);
      if (wrap) printer.writer.push(ch("("));
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("await");
      printSpace(printer);
      printExpr(printer, e.value, levelSub(Level.Prefix, 1), exprFlagNone());
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EYield: {
      const e = data.value;
      const wrap = levelGte(level, Level.Assign);
      if (wrap) printer.writer.push(ch("("));
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, expr.loc);
      printer.writer.addText("yield");
      const val = e.value;
      if (val !== null) {
        if (e.isStar) printer.writer.push(ch("*"));
        printSpace(printer);
        printExpr(printer, val, Level.Yield, exprFlagNone());
      }
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EUnary: {
      const e = data.value;
      const entry = opTableGetPtrConst(TABLE, e.op);
      const wrap = levelGte(level, entry.level);
      if (wrap) printer.writer.push(ch("("));
      if (!opCodeIsPrefix(e.op)) printExpr(printer, e.value, levelSub(Level.Postfix, 1), exprFlagNone());
      if (entry.isKeyword) {
        printSpaceBeforeIdentifier(printer);
        addSourceMapping(printer, expr.loc);
        printer.writer.add(entry.text);
        printSpace(printer);
      } else {
        printSpaceBeforeOperator(printer, e.op);
        if (opCodeIsPrefix(e.op)) addSourceMapping(printer, expr.loc);
        printer.writer.add(entry.text);
        printer.prevOp = e.op;
        printer.prevOpEnd = printer.writer.length;
      }
      if (opCodeIsPrefix(e.op)) {
        if (
          (e.op === OpCode.UnTypeof &&
            (e.flags & UNARY_FLAGS_WAS_ORIGINALLY_TYPEOF_IDENTIFIER) === 0 &&
            isUnboundIdentifier(printer, e.value)) ||
          (e.op === OpCode.UnDelete &&
            (e.flags & UNARY_FLAGS_WAS_ORIGINALLY_DELETE_OF_IDENTIFIER_OR_PROPERTY_ACCESS) === 0 &&
            isIdentifierOrNumericConstantOrPropertyAccess(e.value))
        ) {
          printer.writer.addText("(0,");
          printSpace(printer);
          printExpr(printer, e.value, levelSub(Level.Prefix, 1), exprFlagNone());
          printer.writer.push(ch(")"));
        } else {
          printExpr(printer, e.value, levelSub(Level.Prefix, 1), exprFlagNone());
        }
      }
      if (wrap) {
        printer.writer.push(ch(")"));
        return;
      }
      return;
    }
    case ExprTag.EBinary: {
      const e = data.value;
      // The handling of binary expressions is convoluted because we're using
      // iteration on the heap instead of recursion on the call stack to avoid
      // stack overflow for deeply-nested ASTs.
      let v: BinaryExpressionPrinter = new BinaryExpressionPrinter(
        e,
        level,
        flags,
        Level.Lowest,
        exprFlagNone(),
        opTableGetPtrConst(TABLE, e.op),
        false,
        Level.Lowest,
      );
      // Use a single stack to reduce allocation overhead
      const stackBottom = printer.binaryExpressionStack.length;
      for (;;) {
        if (!binaryCheckAndPrepare(printer, v)) break;
        const left = v.e.left;
        const data2 = left.data;
        const leftBinary = data2.kind === ExprTag.EBinary ? data2.value : null;
        // Stop iterating if iteration doesn't apply to the left node
        if (leftBinary === null) {
          printExpr(printer, left, v.leftLevel, v.leftFlags);
          binaryVisitRightAndFinish(printer, v);
          break;
        }
        // Only allocate heap memory on the stack for nested binary expressions
        const lb = leftBinary!;
        const next = new BinaryExpressionPrinter(
          lb,
          v.leftLevel,
          v.leftFlags,
          Level.Lowest,
          exprFlagNone(),
          opTableGetPtrConst(TABLE, lb.op),
          false,
          Level.Lowest,
        );
        printer.binaryExpressionStack.push(v);
        v = next;
      }
      // Process all binary operations from the deepest-visited node back toward
      // our original top-level binary operation
      while (printer.binaryExpressionStack.length > stackBottom) {
        const last = printer.binaryExpressionStack.pop()!;
        binaryVisitRightAndFinish(printer, last);
      }
      return;
    }
    case ExprTag.EInlinedEnum: {
      const e = data.value;
      printExpr(printer, e.value, level, flags);
      if (!printer.options.minifyWhitespace && !printer.options.minifyIdentifiers) {
        printer.writer.addText(" /* ");
        printer.writer.add(e.comment);
        printer.writer.addText(" */");
        return;
      }
      return;
    }
    case ExprTag.ENameOfSymbol: {
      const e = data.value;
      const name = mangledPropName(printer, e.ref);
      addSourceMappingForName(printer, expr.loc, name, e.ref);
      if (!printer.options.minifyWhitespace && e.hasPropertyKeyComment) printer.writer.addText(" /* @__KEY__ */");
      printer.writer.push(ch('"'));
      printStringCharactersUtf8(printer, name, ch('"'));
      printer.writer.push(ch('"'));
      return;
    }
    case ExprTag.EJsxElement:
    case ExprTag.EPrivateIdentifier:
      break;
  }
}
