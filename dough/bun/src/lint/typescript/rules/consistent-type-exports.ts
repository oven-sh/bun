"use on demand";
"use among threads";
import { Buf, concat } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, isSame } from "../../../../rust/bytes.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { Vec, mappedList, pinned, vecOf } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { type Export, ExportSpec } from "../../ast/decl.ts";
import { slice } from "../../ast/index.ts";
import type { Ident } from "../../ast/name.ts";
import { type Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import type { Cx, Details } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerInsertBefore2, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Span } from "../../span.ts";
import { type TokensToken, firstToken, tokensAfter, tokensIn } from "../../tokens/index.ts";
import { IdSet } from "../../types/id-set.ts";
import { typesGetAmbientModule, typesResolveModuleName } from "../../types/index.ts";
import { nameOfTsSymbol2 } from "../../types/locate.ts";
import { TsNode } from "../../types/node.ts";
import { TsSymbol } from "../../types/symbol.ts";
import { formatWordList } from "../../utils/ts-utils/misc.ts";
import { query } from "../../../model/lint/ast.ts";
import { SYMBOL_FLAGS_ALIAS, SYMBOL_FLAGS_VALUE, TYPE_FLAGS_ANY } from "../../../sema/check/services/vocabulary.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce consistent usage of type exports. */
export class ConsistentTypeExports implements Value {
  constructor(readonly fixMixedExportsWithInlineTypeSpecifier: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("consistent-type-exports", Kind.Suggestion).withFixable(Fixable.Code).getRequiresTypes().reportsAtTheEnd();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.ExportStar, StmtTag.ExportNamed]);
  }

  checkExportAll(node: Stmt, cx: Pinned<Cx<ConsistentTypeExports>>): void {
    const kind = node.kind();
    if (!(kind.kind === StmtKindTag.ExportStar && kind.spec !== null && !kind.typeOnly)) return;
    const source = kind.spec;
    const isOxlint = cx.base.file.language.isOxlint;
    const types = cx.base.file;
    // tsgolint queries the module specifier, where a `declare module "name"` with that name wins over a file.
    const ambientModule = isOxlint ? typesGetAmbientModule(types, source.bytes()) : null;
    let sourceFileSymbol: TsSymbol | null;
    if (ambientModule !== null) {
      sourceFileSymbol = ambientModule;
    } else {
      const moduleName = typesResolveModuleName(types, source.bytes());
      sourceFileSymbol = moduleName !== null ? moduleName.symbol() : null;
    }
    if (sourceFileSymbol === null) return;
    const sourceFileType = sourceFileSymbol.getType();
    // Every export that was originally a value is listed, but one that the module only has through `export type *`
    // can't be looked up.
    const self = sourceFileType.getProperties();
    const file = self.file;
    const isThereAnyExportedValue = self.ids.some(x => sourceFileType.getProperty(TsSymbol.new(file, x).escapedName()) !== null);
    if (isThereAnyExportedValue) return;
    const gone = pinned(
      cx.report(wholeExportReportSpan(node, cx), TYPE_OVER_VALUE).fix((fixer): Pinned<Fix> | null => {
        // tsgolint also fixes an export from a `declare module "name";`, which has no body to tell what it exports.
        if (isOxlint && (sourceFileType.flags() & TYPE_FLAGS_ANY) !== 0) return null;
        const iterator = pinned(tokensIn(fixer, node));
        let asteriskToken: TokensToken | null = null;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (next.isPunctuator("*")) {
            asteriskToken = next;
            break;
          }
        }
        if (asteriskToken === null) return null;
        return pinned(fixerInsertBefore(fixer, asteriskToken, "type "));
      }),
    );
    gone.drop();
  }

  checkExportNamed(node: Stmt, cx: Pinned<Cx<ConsistentTypeExports>>): void {
    const kind = node.kind();
    if (kind.kind !== StmtKindTag.ExportNamed) return;
    const export_ = kind.value;
    // Exporting values as types is valid.
    if (export_.isTypeOnly()) return;
    const isOxlint = cx.base.file.language.isOxlint;
    if (!export_.items().some(ExportSpec, specifier => !specifier.isTypeOnly() && isSpecifierTypeBased(specifier, isOxlint) === true))
      return;
    const report = new ReportValueExport(
      /* inlineTypeSpecifiers */ new Vec<ExportSpec>(),
      /* typeBasedSpecifiers */ new Vec<ExportSpec>(),
      /* valueSpecifiers */ new Vec<ExportSpec>(),
      /* typeSpecifiers */ new Vec<ExportSpec>(),
      /* valueOrUnresolvedSpecifiers */ new Vec<ExportSpec>(),
    );
    for (const specifier of export_.items().each(ExportSpec)) {
      if (specifier.isTypeOnly()) {
        report.inlineTypeSpecifiers.push(specifier);
        if (isOxlint) report.typeSpecifiers.push(specifier);
        continue;
      }
      const isTypeBased = isSpecifierTypeBased(specifier, isOxlint);
      if (isTypeBased !== null && isTypeBased) report.typeBasedSpecifiers.push(specifier);
      else if (isTypeBased !== null && !isTypeBased) report.valueSpecifiers.push(specifier);
      if (isOxlint) {
        if (isTypeBased !== null && isTypeBased) report.typeSpecifiers.push(specifier);
        else report.valueOrUnresolvedSpecifiers.push(specifier);
      }
    }
    if (report.valueSpecifiers.length === 0) {
      const gone = pinned(
        cx.report(wholeExportReportSpan(node, cx), TYPE_OVER_VALUE).fix((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
          if (isOxlint) return fixReplaceNamedExports(fixer, export_, report);
          return fixExportInsertType(fixer, export_);
        }),
      );
      gone.drop();
      return;
    }
    const all = report.typeBasedSpecifiers.all();
    const allExportNames = pinned(new Vec<Pinned<Buf>>());
    allExportNames.reserve(all.length);
    for (const item of all) {
      // tsgolint prints them as written, `a as b`, and puts a comma before the `and`.
      const name = pinned(new Buf());
      if (isOxlint) pushSpecifierText(name, cx.base.file, item);
      else name.add(item.local().bytes());
      allExportNames.push(name);
    }
    let exportNames: Pinned<Buf>;
    done: {
      if (allExportNames.length > 0) {
        const last = allExportNames.room[allExportNames.length - 1];
        const others = subarray(allExportNames.room, 0, allExportNames.length - 1);
        if (isOxlint && others.length > 1) {
          const buf = pinned(new Buf());
          let isFirst = true;
          for (const other of others) {
            if (!isFirst) buf.addShort(0x202cn, 2);
            isFirst = false;
            buf.add(other.bytes());
          }
          exportNames = concat(buf.bytes(), letters(", and "), last.bytes());
          break done;
        }
      }
      exportNames = formatWordList(allExportNames.all());
    }
    const message = allExportNames.length === 1 ? SINGLE_EXPORT_IS_TYPE : MULTIPLE_EXPORTS_ARE_TYPES;
    // oxlint points at the first of them.
    const reportSpan =
      report.typeBasedSpecifiers.length > 0 && cx.base.file.language.isOxlint
        ? report.typeBasedSpecifiers.room[0].spannedSpan()
        : node.span();
    const labels = (labels2: Pinned<Details>): void => {
      if (allExportNames.length < 2) return;
      const exportSpecs = report.typeBasedSpecifiers.all();
      const bufs = allExportNames.all();
      const count = Math.min(exportSpecs.length, bufs.length);
      for (let i = 0; i < count; i++) {
        const specifier = exportSpecs[i];
        const name = bufs[i];
        const name2 = name.bytes();
        const text = `${asUtf8(name2)} is a type export, try \`type ${asUtf8(name2)}\``;
        if (i === 0) labels2.first_2(text);
        else labels2.push_2(specifier.spannedSpan(), text);
      }
    };
    const gone = pinned(
      cx
        .report(reportSpan, message)
        .data("exportNames", exportNames)
        .labelsWith(labels)
        .fix((fixer: File): Pinned<Vec<Pinned<Fix>>> | null => {
          if (this.fixMixedExportsWithInlineTypeSpecifier) return fixAddTypeSpecifierToNamedExports(fixer, report);
          if (isOxlint) return fixReplaceNamedExports(fixer, export_, report);
          return fixSeparateNamedExports(fixer, export_, report);
        }),
    );
    gone.drop();
  }

  static new(options: Lasting<Json[]>): ConsistentTypeExports {
    "use inline";
    return new ConsistentTypeExports(objectBoolOr(optionsObject(options, 0), "fixMixedExportsWithInlineTypeSpecifier", false));
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<ConsistentTypeExports>>): void {
    const tag = stmt.tag();
    if (tag === StmtTag.ExportStar) {
      this.checkExportAll(stmt, cx);
      return;
    }
    if (tag === StmtTag.ExportNamed) this.checkExportNamed(stmt, cx);
  }

  start(given: File): true | null {
    return true;
  }
}

const MULTIPLE_EXPORTS_ARE_TYPES: Message = Message.new(
  "multipleExportsAreTypes",
  "Type exports {{exportNames}} are not values and should be exported using `export type`.",
);

const SINGLE_EXPORT_IS_TYPE: Message = Message.new(
  "singleExportIsType",
  "Type export {{exportNames}} is not a value and should be exported using `export type`.",
);

const TYPE_OVER_VALUE: Message = Message.new("typeOverValue", "All exports in the declaration are only used as types. Use `export type`.");

/**
 * The specifiers of an `export { .. }` that isn't an `export type { .. }`. Unresolvable ones aren't in any of the
 * lists.
 */
class ReportValueExport implements Value {
  constructor(
    readonly inlineTypeSpecifiers: Pinned<Vec<ExportSpec>>,
    readonly typeBasedSpecifiers: Pinned<Vec<ExportSpec>>,
    readonly valueSpecifiers: Pinned<Vec<ExportSpec>>,
    /** tsgolint's `typeTexts`: the inline and the type-based specifiers in source order. Only filled for oxlint. */
    readonly typeSpecifiers: Pinned<Vec<ExportSpec>>,
    /** All the others in source order. Only filled for oxlint. */
    readonly valueOrUnresolvedSpecifiers: Pinned<Vec<ExportSpec>>,
  ) {}
}

/** True if a symbol resolves to a TypeScript type and not to a JavaScript value. `null` if it can't be resolved. */
function isSymbolTypeBased(symbol: TsSymbol | null): boolean | null {
  if (symbol === null) return null;
  let symbol2 = symbol;
  // Aliases can form a cycle through other modules.
  const seen = pinned(IdSet.new<TsSymbol>());
  while (seen.insert(symbol2)) {
    if (symbol2.isUnknown()) return null;
    const self = symbol2;
    const file = self.file;
    const declarations = query(file, q => q.declarations(self.id));
    if (declarations.some(x => TsNode.of(file, x).isTypeOnlyImportOrExportDeclaration())) return true;
    if (symbol2.hasFlags(SYMBOL_FLAGS_VALUE)) return false;
    if (!symbol2.hasFlags(SYMBOL_FLAGS_ALIAS)) return true;
    const immediateAliasedSymbol = symbol2.getImmediateAliasedSymbol();
    if (immediateAliasedSymbol === null) return null;
    symbol2 = immediateAliasedSymbol;
  }
  return null;
}

function isSpecifierTypeBased(specifier: ExportSpec, isOxlint: boolean): boolean | null {
  // tsgolint queries the `propertyName` of `a as b`, which gives the specifier's immediate alias.
  const propertyName = isOxlint ? specifier.tsNode().propertyName() : null;
  return isSymbolTypeBased(propertyName !== null ? propertyName.getSymbolAtLocation() : nameOfTsSymbol2(specifier));
}

/** `raw` of a `Literal`, `name` of an `Identifier`. */
function getNameText(file: File, name: Ident): Bytes {
  if (name.isString()) return slice(file, name.span());
  return name.bytes();
}

/** Appends `local as exported`, or just `local` if both are the same. */
function pushSpecifierText(out: Pinned<Buf>, file: File, specifier: ExportSpec): void {
  const exportedName = getNameText(file, specifier.exported());
  const localName = getNameText(file, specifier.local());
  out.add(localName);
  if (!isSame(exportedName, localName)) {
    out.addShort(0x20736120n, 4);
    out.add(exportedName);
  }
}

/** `export type { Foo } from 'foo';`: inserts the `type` and removes it from the specifiers. */
function fixExportInsertType(fixer: File, export_: Export): Pinned<Vec<Pinned<Fix>>> | null {
  const exportToken = firstToken(fixer, export_.stmt());
  if (exportToken === null) return null;
  const fixes = pinned(vecOf([pinned(fixerInsertAfter(fixer, exportToken, " type"))]));
  for (const specifier of export_.items().each(ExportSpec)) {
    if (specifier.isTypeOnly()) {
      const kindToken = firstToken(fixer, specifier);
      if (kindToken === null) return null;
      const firstTokenAfter = tokensAfter(fixer, kindToken).withComments().next();
      if (firstTokenAfter === null) return null;
      fixes.push(pinned(fixerRemove(fixer, Span.new(kindToken.raw.start, firstTokenAfter.raw.start))));
    }
  }
  return fixes;
}

/** Moves the type specifiers to an `export type { .. }` before the export. */
function fixSeparateNamedExports(fixer: File, export_: Export, report: ReportValueExport): Pinned<Vec<Pinned<Fix>>> | null {
  const node = export_.stmt();
  const all = report.typeBasedSpecifiers.all();
  const exportSpecs = report.inlineTypeSpecifiers.all();
  const out = pinned(new Buf());
  let count = 0;
  for (const item of all) {
    const i = count++;
    if (i > 0) out.addShort(0x202cn, 2);
    pushSpecifierText(out, fixer, item);
  }
  for (const exportSpec of exportSpecs) {
    const i = count++;
    if (i > 0) out.addShort(0x202cn, 2);
    pushSpecifierText(out, fixer, exportSpec);
  }
  const exportToken = firstToken(fixer, node);
  if (exportToken === null) return null;
  const reportExportSpecs = report.valueSpecifiers.all();
  const out2 = pinned(new Buf());
  for (let i = 0; i < reportExportSpecs.length; i++) {
    const specifier = reportExportSpecs[i];
    if (i > 0) out2.addShort(0x202cn, 2);
    pushSpecifierText(out2, fixer, specifier);
  }
  const iterator = pinned(tokensIn(fixer, node));
  let openToken: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (next.isPunctuator("{")) {
      openToken = next;
      break;
    }
  }
  if (openToken === null) return null;
  const iterator2 = pinned(tokensIn(fixer, node));
  let token: TokensToken | null = null;
  for (let next = iterator2.nextBack(); next !== null; next = iterator2.nextBack()) {
    if (next.isPunctuator("}")) {
      token = next;
      break;
    }
  }
  if (token === null) return null;
  const typeExport = pinned(concat(letters("export type { "), out.bytes(), letters(" }")));
  const source = export_.spec();
  if (source !== null && source.bytes().length !== 0) {
    typeExport.addShort(0x27206d6f726620n, 7);
    typeExport.add(source.bytes());
    typeExport.push(ch("'"));
  }
  typeExport.addShort(0xa3bn, 2);
  return vecOf<Pinned<Fix>>([
    fixerReplace<Span, Pinned<Buf>>(fixer, Span.new(openToken.raw.end, token.raw.start), concat(letters(" "), out2.bytes(), letters(" "))),
    fixerInsertBefore<TokensToken, Pinned<Buf>>(fixer, exportToken, typeExport),
  ]);
}

/** tsgolint's `buildNamedExportStatement`, without the `;`. */
function pushNamedExportStatement(
  out: Pinned<Buf>,
  file: File,
  keywords: Bytes,
  specifiers: Lasting<ExportSpec[]>,
  moduleSource: Bytes,
): void {
  out.add(keywords);
  out.addShort(0x207b20n, 3);
  const out2 = pinned(new Buf());
  for (let i = 0; i < specifiers.length; i++) {
    const specifier = specifiers[i];
    if (i > 0) out2.addShort(0x202cn, 2);
    pushSpecifierText(out2, file, specifier);
  }
  out.add(out2.bytes());
  out.addShort(0x7d20n, 2);
  if (moduleSource.length !== 0) {
    out.addShort(0x206d6f726620n, 6);
    out.add(moduleSource);
  }
}

/**
 * tsgolint replaces the declaration with an `export type { .. }` and an `export { .. }` of the values, one per line.
 * It drops the unresolvable specifiers and the import attributes. Here the second statement keeps both, so that
 * everything that was exported at run time still is.
 */
function fixReplaceNamedExports(fixer: File, export_: Export, report: ReportValueExport): Pinned<Vec<Pinned<Fix>>> | null {
  const span = export_.specSpan();
  const moduleSource = span !== null ? slice(fixer, span) : NOTHING;
  const text = pinned(new Buf());
  pushNamedExportStatement(text, fixer, letters("export type"), report.typeSpecifiers.all(), moduleSource);
  text.push(ch(";"));
  if (report.valueOrUnresolvedSpecifiers.length !== 0) {
    text.push(10);
    pushNamedExportStatement(text, fixer, letters("export"), report.valueOrUnresolvedSpecifiers.all(), moduleSource);
    const attributes = export_.attributes();
    if (attributes !== null) {
      text.push(ch(" "));
      text.add(slice(fixer, Span.new(attributes.keywordSpan().start, attributes.bracesSpan().end)));
    }
    text.push(ch(";"));
  }
  return vecOf<Pinned<Fix>>([fixerReplace(fixer, export_.stmt().span(), text)]);
}

function fixAddTypeSpecifierToNamedExports(fixer: File, report: ReportValueExport): Vec<Pinned<Fix>> {
  return mappedList<ExportSpec, Pinned<Fix>>(report.typeBasedSpecifiers.all(), item =>
    pinned(fixerInsertBefore2(fixer, item, "type ")),
  ).moved();
}

/** The location for "everything exported is a type". oxlint points at the `export`. */
function wholeExportReportSpan(node: Stmt, cx: Pinned<Cx<ConsistentTypeExports>>): Span {
  "use inline";
  const span = node.span();
  const { start, end } = span;
  return Span.new(start, cx.base.file.language.isOxlint ? (start + ("export".length >>> 0)) >>> 0 : end);
}
