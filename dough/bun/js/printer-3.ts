import { ch } from "dough";
import { Cursor, isSame } from "../rust/bytes.ts";
import { indexOfNeedsEscape } from "../rust/search.ts";
import { Failure, ThrownFailure } from "./base/failure.ts";
import { NO_REF, isEmptyRef, isValidRef } from "./base/ref.ts";
import { bmpEscape, isIdentifierUtf16 } from "./base/text.ts";
import { isLatin1IdentifierU16 } from "./ast-lexer-tables.ts";
import { Level, levelGte } from "./ast-op.ts";
import { ImportRecordTag } from "./ast-import-record.ts";
import { sourceIndexGet, sourceIndexIsValid } from "./ast-base.ts";
import { Format, ModuleType } from "./options-types-bundle-enums.ts";
import { Comment } from "./ast-g.ts";
import { ImportKind } from "./ast.ts";
import { EString } from "./ast-e-2.ts";
import { Expr } from "./ast-expr.ts";
import { ClauseItem } from "./ast-nodes.ts";
import { ASCII_ONLY_ALWAYS_ON_UNLESS_MINIFYING, ClauseItemAs, ExprFlag, Printer, bestQuoteCharForStringU8, printSpace } from "./printer.ts";
import {
  addSourceMapping,
  bestQuoteCharForEString,
  importRecord,
  nameForSymbol,
  printClauseAlias,
  printDotThenPrefix,
  printRequireError,
  printSpaceBeforeIdentifier,
  printStringCharactersUtf8,
  printSymbol,
} from "./printer-2.ts";
import { printExpr } from "./printer-4.ts";
import { printDotThenSuffix, printStringCharactersEString } from "./printer-5.ts";
import { printDisabledImport, printIdentifier, printImportRecordPath } from "./printer-8.ts";
import {
  IMPORT_RECORD_FLAGS_CROSS_CHUNK_REQUIRE,
  IMPORT_RECORD_FLAGS_CROSS_CHUNK_REQUIRE_DEFAULT,
  IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS,
  IMPORT_RECORD_FLAGS_IMPORTS_CHUNK,
  IMPORT_RECORD_FLAGS_NAMESPACE_UNUSED,
  IMPORT_RECORD_FLAGS_WAS_UNRESOLVED,
  IMPORT_RECORD_FLAGS_WRAP_WITH_TO_COMMONJS,
  IMPORT_RECORD_FLAGS_WRAP_WITH_TO_ESM,
} from "./tables.ts";

export function printRequireOrImportExpr(
  printer: Printer,
  importRecordIndex: u32,
  wasUnwrappedRequire: boolean,
  leadingInteriorComments: Fixed<Comment>,
  importOptions: Expr,
  level: Level,
  flags: u8,
): void {
  let level2: Level = level;
  const wrap = levelGte(level2, Level.New) || (flags & (1 << ExprFlag.ForbidCall)) !== 0;
  if (wrap) printer.writer.push(ch("("));
  const record = importRecord(printer, importRecordIndex);
  const moduleType: Format = printer.options.moduleType;
  if (printer.isBunPlatform) {
    if (record.tag === ImportRecordTag.Bun) {
      if (record.kind === ImportKind.Dynamic) {
        printSpaceBeforeIdentifier(printer);
        printer.writer.addText("Promise.resolve(globalThis.Bun)");
        if (wrap) printer.writer.push(ch(")"));
        return;
      }
      if (record.kind === ImportKind.Require || record.kind === ImportKind.Stmt) {
        printSpaceBeforeIdentifier(printer);
        printer.writer.addText("globalThis.Bun");
        if (wrap) printer.writer.push(ch(")"));
        return;
      }
    }
  }
  if (sourceIndexIsValid(record.sourceIndex)) {
    const meta = printer.options.requireOrImportMetaForSource(sourceIndexGet(record.sourceIndex), wasUnwrappedRequire);
    // Don't need the namespace object if the result is unused anyway
    if ((flags & (1 << ExprFlag.ExprResultIsUnused)) !== 0) meta.exportsRef = NO_REF;
    // Wrap this with a call to "__toESM()" if this is a CommonJS file
    const wrapWithToEsm = (record.flags & IMPORT_RECORD_FLAGS_WRAP_WITH_TO_ESM) !== 0;
    // The linker bound every name read off the result, so the
    // namespace object may not exist: the result is `{}`.
    const namespaceUnused = (record.flags & IMPORT_RECORD_FLAGS_NAMESPACE_UNUSED) !== 0;
    // Internal "import()" of async ESM
    if (record.kind === ImportKind.Dynamic && meta.isWrapperAsync) {
      printSpaceBeforeIdentifier(printer);
      printSymbol(printer, meta.wrapperRef);
      printer.writer.addText("()");
      if (isValidRef(meta.exportsRef)) {
        printDotThenPrefix(printer);
        printSpaceBeforeIdentifier(printer);
        if (namespaceUnused) {
          printer.writer.addText("({})");
        } else {
          if (wrapWithToEsm) {
            printSymbol(printer, printer.options.toEsmRef);
            printer.writer.push(ch("("));
          }
          printSymbol(printer, meta.exportsRef);
          if (wrapWithToEsm) printToEsmSuffix(printer);
        }
        printDotThenSuffix(printer);
      }
      if (wrap) printer.writer.push(ch(")"));
      return;
    }
    // Internal "require()" or "import()"
    const hasSideEffects = isValidRef(meta.wrapperRef) || isValidRef(meta.exportsRef) || meta.wasUnwrappedRequire || null !== null;
    if (record.kind === ImportKind.Dynamic) {
      printSpaceBeforeIdentifier(printer);
      printer.writer.addText("Promise.resolve()");
      if (hasSideEffects) level2 = printDotThenPrefix(printer);
    }
    if (wrapWithToEsm) {
      printSpaceBeforeIdentifier(printer);
      printSymbol(printer, printer.options.toEsmRef);
      printer.writer.push(ch("("));
    }
    // Make sure the comma operator is properly wrapped, always as a
    // call argument: `__toESM((init_foo(), exports_foo), 1)`.
    const wrapCommaOperator =
      isValidRef(meta.exportsRef) && isValidRef(meta.wrapperRef) && (levelGte(level2, Level.Comma) || wrapWithToEsm);
    if (wrapCommaOperator) printer.writer.push(ch("("));
    if (!meta.wasUnwrappedRequire) {
      // Call the wrapper
      if (isValidRef(meta.wrapperRef)) {
        printSpaceBeforeIdentifier(printer);
        printSymbol(printer, meta.wrapperRef);
        printer.writer.addText("()");
        if (isValidRef(meta.exportsRef)) {
          printer.writer.push(ch(","));
          printSpace(printer);
        }
      }
      // Return the namespace object if this is an ESM file
      if (isValidRef(meta.exportsRef) && namespaceUnused) {
        // Without `init_x(), ` before it, `{}` could start an
        // arrow body or a statement.
        printer.writer.addText(isValidRef(meta.wrapperRef) ? "{}" : "({})");
      } else if (isValidRef(meta.exportsRef)) {
        // Wrap this with a call to "__toCommonJS()" if this is an ESM file
        const wrapWithToCjs = (record.flags & IMPORT_RECORD_FLAGS_WRAP_WITH_TO_COMMONJS) !== 0;
        // With no `init_x(), ` before it, this is the first token.
        printSpaceBeforeIdentifier(printer);
        if (wrapWithToCjs) {
          printSymbol(printer, printer.options.toCommonjsRef);
          printer.writer.push(ch("("));
        }
        printSymbol(printer, meta.exportsRef);
        if (wrapWithToCjs) printer.writer.push(ch(")"));
      }
    } else if (!isEmptyRef(meta.exportsRef)) {
      printSymbol(printer, meta.exportsRef);
    }
    if (wrapCommaOperator) printer.writer.push(ch(")"));
    if (wrapWithToEsm) printToEsmSuffix(printer);
    if (record.kind === ImportKind.Dynamic && hasSideEffects) printDotThenSuffix(printer);
    if (wrap) printer.writer.push(ch(")"));
    return;
  }
  // External "require()"
  if (record.kind !== ImportKind.Dynamic) {
    printSpaceBeforeIdentifier(printer);
    if (printer.options.inlineRequireAndImportErrors) {
      if (
        record.path.isDisabled &&
        (record.flags & (IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS | IMPORT_RECORD_FLAGS_WAS_UNRESOLVED)) ===
          (IMPORT_RECORD_FLAGS_HANDLES_IMPORT_ERRORS | IMPORT_RECORD_FLAGS_WAS_UNRESOLVED)
      ) {
        printRequireError(printer, record.path.text);
        if (wrap) printer.writer.push(ch(")"));
        return;
      }
      if (record.path.isDisabled) {
        printDisabledImport(printer);
        if (wrap) printer.writer.push(ch(")"));
        return;
      }
    }
    const wrapWithToEsm = (record.flags & IMPORT_RECORD_FLAGS_WRAP_WITH_TO_ESM) !== 0;
    if (moduleType === Format.InternalBakeDev) {
      printSpaceBeforeIdentifier(printer);
      printSymbol(printer, printer.options.hmrRef);
      if (record.tag === ImportRecordTag.Builtin) {
        printer.writer.addText(".requireBuiltin(");
      } else {
        printer.writer.addText(".require(");
      }
      const path = record.path;
      printStringLiteralUtf8(printer, path.pretty, false);
      printer.writer.push(ch(")"));
      if (wrap) printer.writer.push(ch(")"));
      return;
    }
    if (wrapWithToEsm) {
      printSpaceBeforeIdentifier(printer);
      printSymbol(printer, printer.options.toEsmRef);
      printer.writer.push(ch("("));
    }
    if ((record.flags & IMPORT_RECORD_FLAGS_CROSS_CHUNK_REQUIRE) !== 0) {
      // A split `require()`: the path is a sibling chunk, resolved
      // relative to this chunk — not through the runtime's
      // `__require`, which would resolve it relative to the
      // runtime's chunk.
      printer.writer.addText("import.meta.require");
    } else {
      const ref = printer.options.requireRef;
      if (ref !== null) {
        printSymbol(printer, ref);
      } else {
        printer.writer.addText("require");
      }
    }
    printer.writer.push(ch("("));
    printImportRecordPath(printer, record);
    printer.writer.push(ch(")"));
    // A split `require()` of a module that is CommonJS at link
    // time: the chunk's only export is `default: module.exports`.
    if ((record.flags & IMPORT_RECORD_FLAGS_CROSS_CHUNK_REQUIRE_DEFAULT) !== 0) printer.writer.addText(".default");
    if (wrapWithToEsm) printToEsmSuffix(printer);
    if (wrap) printer.writer.push(ch(")"));
    return;
  }
  // External import()
  printSpaceBeforeIdentifier(printer);
  const preload = (record.flags & IMPORT_RECORD_FLAGS_IMPORTS_CHUNK) !== 0 && isValidRef(printer.options.modulePreloadRef);
  const wrapPreload = preload && !wrap && levelGte(level2, Level.Comma);
  if (preload) {
    if (wrapPreload) printer.writer.push(ch("("));
    printSymbol(printer, printer.options.modulePreloadRef);
    printer.writer.push(ch("("));
    printStringLiteralUtf8(printer, record.path.pretty, false);
    printer.writer.addText("),");
    printSpace(printer);
  }
  // Wrap with __toESM if importing a CommonJS module
  const wrapWithToEsm = (record.flags & IMPORT_RECORD_FLAGS_WRAP_WITH_TO_ESM) !== 0;
  // Allow it to fail at runtime, if it should
  if (moduleType !== Format.InternalBakeDev) {
    printer.writer.addText("import(");
    printImportRecordPath(printer, record);
  } else {
    printSymbol(printer, printer.options.hmrRef);
    printer.writer.addText(".dynamicImport(");
    const path = record.path;
    printStringLiteralUtf8(printer, path.pretty, false);
  }
  // A bundled target is now a JavaScript chunk: attributes such as
  // `with { type: "json" }` described the source file, not the chunk.
  if (!importOptions.isMissing() && (record.flags & IMPORT_RECORD_FLAGS_IMPORTS_CHUNK) === 0) {
    printer.writer.addText(printer.options.minifyWhitespace ? "," : ", ");
    printExpr(printer, importOptions, Level.Comma, 0);
  }
  printer.writer.push(ch(")"));
  // For CJS modules, unwrap the default export and convert to ESM
  if (wrapWithToEsm) {
    printer.writer.addText(".then((m)=>");
    printSymbol(printer, printer.options.toEsmRef);
    printer.writer.addText("(m.default");
    if (printer.options.inputModuleType === ModuleType.Esm) printer.writer.addText(",1");
    printer.writer.addText("))");
  }
  if (wrap || wrapPreload) {
    printer.writer.push(ch(")"));
    return;
  }
}

/**
 * Closes a `__toESM(` call: `, 1` (`isNodeMode`) for an ES module by
 * type, then `)`.
 */
function printToEsmSuffix(printer: Printer): void {
  if (printer.options.inputModuleType === ModuleType.Esm) {
    printer.writer.push(ch(","));
    printSpace(printer);
    printer.writer.push(ch("1"));
  }
  printer.writer.push(ch(")"));
}

export function printPure(printer: Printer): void {
  "use inline";
  if (printer.options.printDceAnnotations) {
    printer.writer.addText(printer.options.minifyWhitespace ? "/*@__PURE__*/" : "/* @__PURE__ */ ");
    return;
  }
}

export function printStringLiteralEString(printer: Printer, str: EString, allowBacktick: boolean): void {
  if (str.isUtf8()) return printStringLiteralUtf8(printer, str.slice8(), allowBacktick);
  const quote = bestQuoteCharForEString(str, allowBacktick);
  printer.writer.push(quote);
  printStringCharactersEString(printer, str, quote);
  printer.writer.push(quote);
}

export function printStringLiteralUtf8(printer: Printer, str: Uint8Array, allowBacktick: boolean): void {
  if (indexOfNeedsEscape(str, ch('"')) < 0) {
    printer.writer.push(ch('"'));
    printer.writer.addPartOf(printer.contents, str);
    printer.writer.push(ch('"'));
    return;
  }
  const quote = bestQuoteCharForStringU8(str, allowBacktick);
  printer.writer.push(quote);
  printStringCharactersUtf8(printer, str, quote);
  printer.writer.push(quote);
}

export function printClauseItem(printer: Printer, item: ClauseItem): void {
  printClauseItemAs(printer, item, ClauseItemAs.Import);
}

export function printExportClauseItem(printer: Printer, item: ClauseItem): void {
  printClauseItemAs(printer, item, ClauseItemAs.Export);
}

export function printExportFromClauseItem(printer: Printer, item: ClauseItem): void {
  printClauseItemAs(printer, item, ClauseItemAs.ExportFrom);
}

export function printClauseItemAs(printer: Printer, item: ClauseItem, as: ClauseItemAs): void {
  const name = nameForSymbol(printer, item.name.ref);
  switch (as) {
    case ClauseItemAs.Import:
      if (isSame(name, item.alias)) {
        printIdentifier(printer, name);
        return;
      }
      printClauseAlias(printer, item.alias);
      printer.writer.addText(" as ");
      addSourceMapping(printer, item.aliasLoc);
      printIdentifier(printer, name);
      return;
    case ClauseItemAs.Var:
      printClauseAlias(printer, item.alias);
      if (!isSame(name, item.alias)) {
        printer.writer.push(ch(":"));
        printSpace(printer);
        printIdentifier(printer, name);
        return;
      }
      return;
    case ClauseItemAs.Export:
      printIdentifier(printer, name);
      if (!isSame(name, item.alias)) {
        printer.writer.addText(" as ");
        addSourceMapping(printer, item.aliasLoc);
        printClauseAlias(printer, item.alias);
        return;
      }
      return;
    case ClauseItemAs.ExportFrom: {
      // In `export { x } from 'mod'`, the "name" on the left of `as`
      // refers to an export of the other module, not a local binding.
      // It's stored as the raw source text on `item.original_name`
      // (ECMAScript allows this to be a string literal like `"a b c"`)
      // and the item's ref points to a synthesized intermediate symbol
      // whose display name may be mangled by a minifier. We must print
      // `original_name` via `printClauseAlias` so string literals stay
      // quoted and mangling can't corrupt the foreign-module name.
      const original = item.originalName;
      const fromName = original.length !== 0 ? original : name;
      printClauseAlias(printer, fromName);
      if (!isSame(fromName, item.alias)) {
        printer.writer.addText(" as ");
        addSourceMapping(printer, item.aliasLoc);
        printClauseAlias(printer, item.alias);
        return;
      }
      return;
    }
  }
}

export function canPrintIdentifierUtf16(printer: Printer, name: Uint16Array): boolean {
  "use inline";
  if (printer.asciiOnly || ASCII_ONLY_ALWAYS_ON_UNLESS_MINIFYING) return isLatin1IdentifierU16(name);
  return isIdentifierUtf16(name);
}

export function printRawTemplateLiteral(printer: Printer, bytes: Uint8Array): void {
  if (!printer.asciiOnly) {
    printer.writer.add(bytes);
    return;
  }
  // Translate any non-ASCII to unicode escape sequences
  // Note that this does not correctly handle malformed template literal strings
  // template literal strings can contain invalid unicode code points
  // and pretty much anything else
  //
  // we use WTF-8 here, but that's still not good enough.
  //
  let asciiStart: usize = 0;
  let isAscii: boolean = false;
  const iter = bytes;
  const cursor = new Cursor();
  while (cursor.advance(iter)) {
    const c = cursor.c >>> 0;
    if (c <= ch("~")) {
      if (!isAscii) {
        asciiStart = cursor.i;
        isAscii = true;
      }
    } else {
      if (isAscii) {
        printer.writer.add(bytes.subarray(asciiStart, cursor.i));
        isAscii = false;
      }
      const c2 = cursor.c >>> 0;
      if (c2 <= 0xffff) {
        printer.writer.addText(bmpEscape(c2));
      } else {
        printer.writer.addText("\\u{");
        printer.writer.addUtf8(`${cursor.c.toString(16)}`);
        printer.writer.push(ch("}"));
      }
    }
  }
  if (isAscii) {
    printer.writer.add(bytes.subarray(asciiStart));
    return;
  }
}

export function checkStackOverflow(printer: Printer): void {
  if (printer.stackOverflowed) throw new ThrownFailure(Failure.StackOverflow);
}
