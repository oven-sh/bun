import { ch } from "dough";
import { Cursor, bytesOf, isSame } from "../rust/bytes.ts";
import { unreachable } from "../rust/core.ts";
import { hasStack } from "./base/failure.ts";
import { isSameRef, isValidRef } from "./base/ref.ts";
import { writePreQuoted16 } from "./base/quoting.ts";
import { bmpEscape, isIdentifier, isNegative, isSameAsUtf8, pairEscape } from "./base/text.ts";
import { Sym } from "./ast-symbol.ts";
import { Level, OpCode } from "./ast-op.ts";
import { ImportRecord } from "./ast-import-record.ts";
import { Binding, BindingTag } from "./ast-binding.ts";
import { NamespaceAlias, Property, PropertyKind } from "./ast-g.ts";
import { FnFlag, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CommonJSExportIdentifierBase, eCommonJSExportIdentifierBase } from "./ast-e.ts";
import type { ECommonJSExportIdentifier } from "./ast-e.ts";
import { ERegExp, EString, TemplateContentsKind, TemplatePart, flattenedDeref } from "./ast-e-2.ts";
import type { Flattened } from "./ast-e-2.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { BProperty } from "./ast-b.ts";
import { InlinedEnumValueDecodedKind } from "./ast-nodes.ts";
import {
  Printer,
  TopLevelAndIsExport,
  exprFlagNone,
  indent,
  printIndent,
  printNewline,
  printSpace,
  setFlagPropertyFlag,
  sliceOfArrayBinding,
  sliceOfBProperty,
  unindent,
} from "./printer.ts";
import {
  addSourceMapping,
  bestQuoteCharForEString,
  isDeferredRequire,
  nameForSymbol,
  printFunc,
  printSpaceBeforeIdentifier,
  printStringCharactersUtf8,
  printSymbol,
  symbols,
} from "./printer-2.ts";
import { canPrintIdentifierUtf16, printStringLiteralEString, printStringLiteralUtf8 } from "./printer-3.ts";
import { printExpr } from "./printer-4.ts";
import { maybePrintDefaultBindingValueArrayBinding, maybePrintDefaultBindingValueBProperty } from "./printer-6.ts";
import { printIdentifier, printIdentifierUtf16, tryToGetImportedEnumValue } from "./printer-8.ts";

const BYTES___PROTO__ = bytesOf("__proto__");
const BYTES_CONSTRUCTOR = bytesOf("constructor");
const BYTES_PROTOTYPE = bytesOf("prototype");

export function partClone(p: TemplatePart): TemplatePart {
  "use inline";
  const tail = p.tail;
  return new TemplatePart(
    p.value,
    p.tailLoc,
    tail.kind === TemplateContentsKind.Cooked
      ? { kind: TemplateContentsKind.Cooked, value: tail.value.copy() }
      : { kind: TemplateContentsKind.Raw, value: tail.value },
  );
}

export function printSpaceBeforeOperator(printer: Printer, next: OpCode): void {
  if (printer.prevOpEnd === printer.writer.length) {
    const prev: OpCode = printer.prevOp;
    // "+ + y" => "+ +y"
    // "+ ++ y" => "+ ++y"
    // "x + + y" => "x+ +y"
    // "x ++ + y" => "x+++y"
    // "x + ++ y" => "x+ ++y"
    // "-- >" => "-- >"
    // "< ! --" => "<! --"
    if (
      ((prev === OpCode.BinAdd || prev === OpCode.UnPos) &&
        (next === OpCode.BinAdd || next === OpCode.UnPos || next === OpCode.UnPreInc)) ||
      ((prev === OpCode.BinSub || prev === OpCode.UnNeg) &&
        (next === OpCode.BinSub || next === OpCode.UnNeg || next === OpCode.UnPreDec)) ||
      (prev === OpCode.UnPostDec && next === OpCode.BinGt) ||
      (prev === OpCode.UnNot && next === OpCode.UnPreDec && printer.writer.length > 1 && printer.writer.beforeLast() === ch("<"))
    ) {
      printer.writer.push(ch(" "));
      return;
    }
    return;
  }
}

export function printDotThenSuffix(printer: Printer): void {
  "use inline";
  printer.writer.push(ch(")"));
}

export function printStringCharactersEString(printer: Printer, str: EString, c: u8): void {
  if (!str.isUtf8()) {
    writePreQuoted16(printer.writer, str.units(), c, printer.asciiOnly);
    return;
  }
  printStringCharactersUtf8(printer, str.slice8(), c);
}

export function printNamespaceAlias(printer: Printer, importRecord: ImportRecord, namespace: NamespaceAlias): void {
  printSymbol(printer, namespace.namespaceRef);
  // In the case of code like this:
  // module.exports = require("foo")
  // if "foo" is bundled
  // then we access it as the namespace symbol itself
  // that means the namespace alias is empty
  if (namespace.alias.length === 0) return;
  if (isIdentifier(namespace.alias)) {
    printer.writer.push(ch("."));
    printIdentifier(printer, namespace.alias);
    return;
  }
  printer.writer.push(ch("["));
  printStringLiteralUtf8(printer, namespace.alias, false);
  printer.writer.push(ch("]"));
}

/** The target of a call, or the tag of a template. */
export function printCallee(printer: Printer, callee: Expr, flags: u8): void {
  const data = callee.data;
  if (data.kind === ExprTag.ECommonjsExportIdentifier) {
    const id = data.value;
    printCommonjsExportIdentifier(printer, id, callee.loc, true);
    return;
  }
  printExpr(printer, callee, Level.Postfix, flags);
}

/** `exports.name`: the binding `$name`, or a property for a call that reads `this`. */
export function printCommonjsExportIdentifier(printer: Printer, id: ECommonJSExportIdentifier, loc: Loc, isCallTarget: boolean): void {
  printSpaceBeforeIdentifier(printer);
  addSourceMapping(printer, loc);
  const exports = printer.options.commonjsNamedExports;
  if (exports === null) return;
  const idx = exports.values.findIndex(value => isSameRef(value.locRef.ref, id));
  if (idx < 0) return;
  const key = exports.keys[idx];
  const value = exports.values[idx];
  const binding = value.locRef.ref;
  const needsDecl = value.needsDecl;
  let it: Sym | null;
  const callNeedsThis = isCallTarget && (it = symbols(printer).getConst(id)) !== null && it.calledAsMethod() && !it.callIgnoresThis();
  if (!printer.options.commonjsNamedExportsDeoptimized && !needsDecl && !callNeedsThis) {
    printSymbol(printer, binding);
    return;
  }
  if (
    printer.options.commonjsModuleExportsAssignedDeoptimized &&
    eCommonJSExportIdentifierBase(id) === CommonJSExportIdentifierBase.ModuleDotExports &&
    isValidRef(printer.options.commonjsModuleRef)
  ) {
    printSymbol(printer, printer.options.commonjsModuleRef);
    printer.writer.addText(".exports");
  } else {
    printSymbol(printer, printer.options.commonjsNamedExportsRef);
  }
  if (isIdentifier(key)) {
    printer.writer.push(ch("."));
    printer.writer.add(key);
    return;
  }
  printer.writer.push(ch("["));
  printStringLiteralUtf8(printer, key, false);
  printer.writer.push(ch("]"));
}

export function printRegExpLiteral(printer: Printer, e: ERegExp): void {
  const n = printer.writer.length;
  // Avoid forming a single-line comment
  if (n > 0 && printer.writer.last() === ch("/")) printer.writer.push(ch(" "));
  if (printer.isBunPlatform) {
    // Translate any non-ASCII to unicode escape sequences
    let asciiStart: usize = 0;
    let isAscii: boolean = false;
    const iter = e.value;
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
          printer.writer.add(e.value.subarray(asciiStart, cursor.i));
          isAscii = false;
        }
        const c2 = cursor.c >>> 0;
        if (c2 <= 0xffff) {
          printer.writer.addText(bmpEscape(c2));
        } else {
          printer.writer.addText(pairEscape(c2));
        }
      }
    }
    if (isAscii) printer.writer.add(e.value.subarray(asciiStart));
  } else {
    // UTF8 sequence is fine
    printer.writer.add(e.value);
  }
  // Need a space before the next identifier to avoid it turning into flags
  printer.prevRegExpEnd = printer.writer.length;
}

/**
 * Whether a number used as a non-computed property name must be printed as a
 * computed property instead, because `print_number` would render it as
 * something that is not a valid property name (e.g. "-1", "1/0", "1 / 0").
 */
function numberPropertyKeyMustBeComputed(printer: Printer, value: number): boolean {
  return isNegative(value) || (value === Infinity && (printer.options.minifySyntax || !printer.options.hasRunSymbolRenamer));
}

/**
 * Returns true if `key` must be printed as `[key]`. YAML and JSON5 keys can be any value.
 * A bare array or object key is a syntax error, and `minify_syntax` prints a boolean as `!0`.
 */
function propertyKeyMustBeComputed(printer: Printer, key: Expr): boolean {
  const data = key.data;
  switch (data.kind) {
    case ExprTag.ENumber: {
      const e = data.value;
      return numberPropertyKeyMustBeComputed(printer, e);
    }
    case ExprTag.EBoolean:
    case ExprTag.EBranchBoolean:
      return printer.options.minifySyntax;
    case ExprTag.EArray:
    case ExprTag.EObject:
      return true;
    default:
      return false;
  }
}

export function printProperty(printer: Printer, itemIn: Property): void {
  const item = itemIn;
  if (item.kind === PropertyKind.Spread) {
    printer.writer.addText("...");
    printExpr(printer, item.value!, Level.Comma, exprFlagNone());
    return;
  }
  // Handle key syntax compression for cross-module constant inlining of enums
  if (printer.options.minifySyntax && (item.flags & (1 << PropertyFlag.IsComputed)) !== 0) {
    const data = item.key!.data;
    if (data.kind === ExprTag.EDot) {
      const dot = data.value;
      const value = tryToGetImportedEnumValue(printer, dot.target, dot.name);
      if (value !== null) {
        if (value.kind === InlinedEnumValueDecodedKind.String) {
          const str = value.value;
          // Arena-owned `*const EString` (encoded non-null at NaN-box time);
          // wrap via the safe `From<NonNull>` ctor — printer only reads it.
          const sref = str!;
          let it2: Expr | null = item.key;
          if (it2 === null) unreachable();
          it2 = it2.withData({ kind: ExprTag.EString, value: sref });
          item.key = it2;
          // Problematic key names must stay computed for correctness
          if (!sref.eqlComptime(BYTES___PROTO__) && !sref.eqlComptime(BYTES_CONSTRUCTOR) && !sref.eqlComptime(BYTES_PROTOTYPE))
            item.flags = setFlagPropertyFlag(item.flags, PropertyFlag.IsComputed, false);
        } else {
          const num = value.value;
          let it2: Expr | null = item.key;
          if (it2 === null) unreachable();
          it2 = it2.withData({ kind: ExprTag.ENumber, value: num });
          item.key = it2;
          item.flags = setFlagPropertyFlag(item.flags, PropertyFlag.IsComputed, false);
        }
      }
    }
  }
  if ((item.flags & (1 << PropertyFlag.IsStatic)) !== 0) {
    printer.writer.addText("static");
    printSpace(printer);
  }
  switch (item.kind) {
    case PropertyKind.Get:
      printSpaceBeforeIdentifier(printer);
      printer.writer.addText("get");
      printSpace(printer);
      break;
    case PropertyKind.Set:
      printSpaceBeforeIdentifier(printer);
      printer.writer.addText("set");
      printSpace(printer);
      break;
    case PropertyKind.AutoAccessor:
      printSpaceBeforeIdentifier(printer);
      printer.writer.addText("accessor");
      printSpace(printer);
      break;
  }
  const val = item.value;
  if (val !== null) {
    const data = val.data;
    if (data.kind === ExprTag.EFunction) {
      const func = data.value;
      if ((item.flags & (1 << PropertyFlag.IsMethod)) !== 0) {
        if ((func.func.flags & (1 << FnFlag.IsAsync)) !== 0) {
          printSpaceBeforeIdentifier(printer);
          printer.writer.addText("async");
        }
        if ((func.func.flags & (1 << FnFlag.IsGenerator)) !== 0) printer.writer.push(ch("*"));
        if ((func.func.flags & (1 << FnFlag.IsGenerator)) !== 0 && (func.func.flags & (1 << FnFlag.IsAsync)) !== 0) printSpace(printer);
      }
    }
    // If var is declared in a parent scope and var is then written via destructuring pattern, key is null
    if (item.key === null) {
      printExpr(printer, val, Level.Comma, exprFlagNone());
      return;
    }
  }
  const key = item.key!;
  // Automatically print keys that would cause a syntax error as computed properties
  if ((item.flags & (1 << PropertyFlag.IsComputed)) === 0 && propertyKeyMustBeComputed(printer, key)) {
    // "{ -1: 0 }" must be printed as "{ [-1]: 0 }"
    // "{ 1/0: 0 }" must be printed as "{ [1/0]: 0 }"
    // "{ {x: 1}: 0 }" must be printed as "{ [{x: 1}]: 0 }"
    item.flags = setFlagPropertyFlag(item.flags, PropertyFlag.IsComputed, true);
  }
  if ((item.flags & (1 << PropertyFlag.IsComputed)) !== 0) {
    printer.writer.push(ch("["));
    printExpr(printer, key, Level.Comma, exprFlagNone());
    printer.writer.push(ch("]"));
    const val2 = item.value;
    if (val2 !== null) {
      const data = val2.data;
      if (data.kind === ExprTag.EFunction) {
        const func = data.value;
        if ((item.flags & (1 << PropertyFlag.IsMethod)) !== 0) {
          printFunc(printer, func.func);
          return;
        }
      }
      printer.writer.push(ch(":"));
      printSpace(printer);
      printExpr(printer, val2, Level.Comma, exprFlagNone());
    }
    const initial = item.initializer;
    if (initial !== null) printInitializer(printer, initial);
    return;
  }
  const data = key.data;
  if (data.kind === ExprTag.EPrivateIdentifier) {
    const priv = data.value;
    addSourceMapping(printer, key.loc);
    printSymbol(printer, priv);
  } else if (data.kind === ExprTag.EString) {
    const keyStr = data.value;
    const keyStr2: Flattened = keyStr.flattened();
    if (flattenedDeref(keyStr2).isUtf8()) {
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, key.loc);
      let allowShorthand: boolean = true;
      if (isIdentifier(flattenedDeref(keyStr2).slice8())) {
        printIdentifier(printer, flattenedDeref(keyStr2).slice8());
      } else {
        allowShorthand = false;
        printStringLiteralEString(printer, flattenedDeref(keyStr2), false);
      }
      // Use a shorthand property if the names are the same
      const val2 = item.value;
      if (val2 !== null) {
        const data2 = val2.data;
        if (data2.kind === ExprTag.EIdentifier && !isDeferredRequire(printer, data2.value)) {
          const e = data2.value;
          if (isSame(flattenedDeref(keyStr2).slice8(), nameForSymbol(printer, e))) {
            const initial = item.initializer;
            if (initial !== null) printInitializer(printer, initial);
            if (allowShorthand) return;
          }
        } else if (data2.kind === ExprTag.EImportIdentifier) {
          const e2 = data2.value;
          inner: {
            const ref = symbols(printer).follow(e2);
            if (null !== null) break inner;
            const symbol = symbols(printer).getConst(ref);
            if (symbol !== null) {
              if (symbol.namespaceAlias === null && isSame(flattenedDeref(keyStr2).slice8(), nameForSymbol(printer, e2))) {
                const initial = item.initializer;
                if (initial !== null) printInitializer(printer, initial);
                if (allowShorthand) return;
              }
            }
          }
        }
      }
    } else if (canPrintIdentifierUtf16(printer, flattenedDeref(keyStr2).units())) {
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, key.loc);
      printIdentifierUtf16(printer, flattenedDeref(keyStr2).units());
      // Use a shorthand property if the names are the same
      const val2 = item.value;
      if (val2 !== null) {
        const data2 = val2.data;
        if (data2.kind === ExprTag.EIdentifier && !isDeferredRequire(printer, data2.value)) {
          const e = data2.value;
          if (
            (item.flags & (1 << PropertyFlag.WasShorthand)) !== 0 ||
            isSameAsUtf8(flattenedDeref(keyStr2).units(), nameForSymbol(printer, e))
          ) {
            const initial = item.initializer;
            if (initial !== null) printInitializer(printer, initial);
            return;
          }
        } else if (data2.kind === ExprTag.EImportIdentifier) {
          const e2 = data2.value;
          const ref = symbols(printer).follow(e2);
          const symbol = symbols(printer).getConst(ref);
          if (symbol !== null) {
            if (symbol.namespaceAlias === null && isSameAsUtf8(flattenedDeref(keyStr2).units(), nameForSymbol(printer, e2))) {
              const initial = item.initializer;
              if (initial !== null) printInitializer(printer, initial);
              return;
            }
          }
        }
      }
    } else {
      addSourceMapping(printer, key.loc);
      const c = bestQuoteCharForEString(flattenedDeref(keyStr2), false);
      printer.writer.push(c);
      writePreQuoted16(printer.writer, flattenedDeref(keyStr2).units(), c, printer.asciiOnly);
      printer.writer.push(c);
    }
  } else {
    printExpr(printer, key, Level.Lowest, 0);
  }
  if (item.kind !== PropertyKind.Normal && item.kind !== PropertyKind.AutoAccessor) {
    const data2 = item.value!.data;
    if (data2.kind === ExprTag.EFunction) {
      const func = data2.value;
      printFunc(printer, func.func);
      return;
    }
  }
  const val2 = item.value;
  if (val2 !== null) {
    const data2 = val2.data;
    if (data2.kind === ExprTag.EFunction) {
      const f = data2.value;
      if ((item.flags & (1 << PropertyFlag.IsMethod)) !== 0) {
        printFunc(printer, f.func);
        return;
      }
    }
    printer.writer.push(ch(":"));
    printSpace(printer);
    printExpr(printer, val2, Level.Comma, 0);
  }
  const initial = item.initializer;
  if (initial !== null) {
    printInitializer(printer, initial);
    return;
  }
}

function printInitializer(printer: Printer, initial: Expr): void {
  printSpace(printer);
  printer.writer.push(ch("="));
  printSpace(printer);
  printExpr(printer, initial, Level.Comma, exprFlagNone());
}

export function printBinding(printer: Printer, binding: Binding, tlm: TopLevelAndIsExport): void {
  if (!hasStack()) {
    printer.stackOverflowed = true;
    return;
  }
  const data = binding.data;
  switch (data.kind) {
    case BindingTag.BMissing:
      return;
    case BindingTag.BIdentifier: {
      const b = data.value;
      const b2 = b;
      printSpaceBeforeIdentifier(printer);
      addSourceMapping(printer, binding.loc);
      printSymbol(printer, b2.ref);
      return;
    }
    case BindingTag.BArray: {
      const b = data.value;
      const b2 = b;
      const items = sliceOfArrayBinding(b2.items);
      printer.writer.push(ch("["));
      if (items.length !== 0) {
        if (!b2.isSingleLine) indent(printer);
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (i !== 0) {
            printer.writer.push(ch(","));
            if (b2.isSingleLine) printSpace(printer);
          }
          if (!b2.isSingleLine) {
            printNewline(printer);
            printIndent(printer);
          }
          const isLast = i + 1 === items.length;
          if (b2.hasSpread && isLast) printer.writer.addText("...");
          printBinding(printer, item.binding, tlm);
          maybePrintDefaultBindingValueArrayBinding(printer, item);
          // Make sure there's a comma after trailing missing items
          if (isLast) {
            const data2 = item.binding.data;
            if (data2.kind === BindingTag.BMissing) printer.writer.push(ch(","));
          }
        }
        if (!b2.isSingleLine) {
          unindent(printer);
          printNewline(printer);
          printIndent(printer);
        }
      }
      printer.writer.push(ch("]"));
      return;
    }
    case BindingTag.BObject: {
      const b = data.value;
      const b2 = b;
      const properties = sliceOfBProperty(b2.properties);
      // A local the linker bound to an export (`const { a } =
      // await import(…)`) is that export, so it is not declared.
      const isBound = (printer2: Printer, property: BProperty): boolean => {
        let holds = false;
        let it: Sym | null;
        if (printer2.options.hasDynamicImportItems) {
          const data2 = property.value.data;
          if (
            data2.kind === BindingTag.BIdentifier &&
            (it = symbols(printer2).getConst(data2.value.ref)) !== null &&
            it.isBoundImportItem()
          )
            holds = true;
        }
        return holds;
      };
      printer.writer.push(ch("{"));
      if (properties.length !== 0 && (!printer.options.hasDynamicImportItems || properties.some(property => !isBound(printer, property)))) {
        if (!b2.isSingleLine) indent(printer);
        let printed: usize = 0;
        for (const property of properties) {
          if (isBound(printer, property)) continue;
          if (printed !== 0) printer.writer.push(ch(","));
          printed++;
          if (b2.isSingleLine) {
            printSpace(printer);
          } else {
            printNewline(printer);
            printIndent(printer);
          }
          if ((property.flags & (1 << PropertyFlag.IsSpread)) !== 0) {
            printer.writer.addText("...");
          } else {
            // Automatically print numbers that would cause a syntax error as computed properties
            const data2 = property.key.data;
            const keyMustBeComputed = data2.kind === ExprTag.ENumber && numberPropertyKeyMustBeComputed(printer, data2.value);
            if ((property.flags & (1 << PropertyFlag.IsComputed)) !== 0 || keyMustBeComputed) {
              printer.writer.push(ch("["));
              printExpr(printer, property.key, Level.Comma, exprFlagNone());
              printer.writer.addText("]:");
              printSpace(printer);
              printBinding(printer, property.value, tlm);
              maybePrintDefaultBindingValueBProperty(printer, property);
              continue;
            }
            const data3 = property.key.data;
            if (data3.kind === ExprTag.EString) {
              const str = data3.value;
              const str2: Flattened = str.flattened();
              addSourceMapping(printer, property.key.loc);
              if (flattenedDeref(str2).isUtf8()) {
                printSpaceBeforeIdentifier(printer);
                if (isIdentifier(flattenedDeref(str2).slice8())) {
                  printIdentifier(printer, flattenedDeref(str2).slice8());
                  // Use a shorthand property if the names are the same
                  const data4 = property.value.data;
                  if (data4.kind === BindingTag.BIdentifier) {
                    const id = data4.value;
                    const id2 = id;
                    if (isSame(flattenedDeref(str2).slice8(), nameForSymbol(printer, id2.ref))) {
                      maybePrintDefaultBindingValueBProperty(printer, property);
                      continue;
                    }
                  }
                } else {
                  printStringLiteralUtf8(printer, flattenedDeref(str2).slice8(), false);
                }
              } else if (canPrintIdentifierUtf16(printer, flattenedDeref(str2).units())) {
                printSpaceBeforeIdentifier(printer);
                printIdentifierUtf16(printer, flattenedDeref(str2).units());
                // Use a shorthand property if the names are the same
                const data4 = property.value.data;
                if (data4.kind === BindingTag.BIdentifier) {
                  const id = data4.value;
                  const id2 = id;
                  if (isSameAsUtf8(flattenedDeref(str2).units(), nameForSymbol(printer, id2.ref))) {
                    maybePrintDefaultBindingValueBProperty(printer, property);
                    continue;
                  }
                }
              } else {
                printExpr(printer, property.key, Level.Lowest, exprFlagNone());
              }
            } else {
              printExpr(printer, property.key, Level.Lowest, exprFlagNone());
            }
            printer.writer.push(ch(":"));
            printSpace(printer);
          }
          printBinding(printer, property.value, tlm);
          maybePrintDefaultBindingValueBProperty(printer, property);
        }
        if (!b2.isSingleLine) {
          unindent(printer);
          printNewline(printer);
          printIndent(printer);
        } else {
          printSpace(printer);
        }
      }
      printer.writer.push(ch("}"));
      return;
    }
  }
}
