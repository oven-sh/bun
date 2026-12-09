"use on demand";
"use among threads";
import { Buf, charInBytes, stripPrefix, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiHexDigit, isSame, isText, storeWtf8 } from "../../../../rust/bytes.ts";
import { unreachable } from "../../../../rust/core.ts";
import { fromU32, parseU32 } from "../../../../rust/integers.ts";
import { either } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { ch, latin1, letters } from "dough";
import { containsChar, split } from "../../../bun-core/string/immutable.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Export, ExportSpec, type Import, ImportSpec, Prop } from "../../ast/decl.ts";
import { type Iter, body, slice } from "../../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { nodeAsStmt, nodeParent } from "../../ast/node.ts";
import { Stmt, StmtKindTag, StmtTag, VarDecl } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerRemove, fixerReplace } from "../../fix.ts";
import { objectBoolOr, optionsObject } from "../../options.ts";
import { findNextTokenWithin } from "../../oxlint/text.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  newDeclaration,
  nodeScope,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { unicornConcat } from "../unicorn.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, VarKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Prefer direct re-exports using `export ... from` syntax instead of separate import and export statements. */
export class PreferExportFrom implements Value {
  constructor(readonly checkUsedVariables: boolean) {}

  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "prefer-export-from", Kind.Suggestion).getHasSuggestions();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]);
  }

  static new(options: Lasting<Json[]>): PreferExportFrom {
    "use inline";
    return new PreferExportFrom(objectBoolOr(optionsObject(options, 0), "checkUsedVariables", true));
  }

  start(file: File): State | null {
    "use inline";
    return hasCandidates(file) ? State.default() : null;
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<PreferExportFrom, State>>): void {
    const importDecl = statement.asImport();
    if (importDecl !== null && !importDecl.isSideEffect()) this.checkReExport(importDecl, cx);
  }

  checkReExport(importDecl: Import, cx: Pinned<Cx<PreferExportFrom, State>>): void {
    const self = this;
    const statement = importDecl.stmt();
    const scope = nodeScope({ kind: NodeKind.Stmt, value: statement });
    const it = importDecl.default();
    const default_: [Specifier, Ident] | null = it !== null ? [{ kind: SpecifierKind.Default, value: it }, it] : null;
    const importDeclNamespace = importDecl.namespace();
    const namespaceSpan = importDecl.namespaceSpan();
    const namespace: [Specifier, Ident] | null =
      importDeclNamespace !== null && namespaceSpan !== null
        ? [{ kind: SpecifierKind.Namespace, value: namespaceSpan }, importDeclNamespace]
        : null;
    const iterator: Pinned<Iter<ImportSpec>> = importDecl.named().iter();
    const all: Lasting<[Specifier, Ident][]> = default_ !== null ? [default_] : [];
    const specifiers: Lasting<[Specifier, Ident][]> = namespace !== null ? [namespace] : [];
    const specifiers2 = pinned(new Vec<SpecifierSpec>(384));
    for (const item of all) {
      const f = ([specifier, local]: [Specifier, Ident]): SpecifierSpec | null => {
        const name = scope.getName(local.name);
        if (name === null) return null;
        return new SpecifierSpec(specifier, /* symbol */ name, local.name, /* isLocallyUsed */ false);
      };
      const specifierSpec = f(item);
      if (specifierSpec === null) continue;
      specifiers2.push(specifierSpec);
    }
    for (const specifier of specifiers) {
      const f = ([specifier, local]: [Specifier, Ident]): SpecifierSpec | null => {
        const name = scope.getName(local.name);
        if (name === null) return null;
        return new SpecifierSpec(specifier, /* symbol */ name, local.name, /* isLocallyUsed */ false);
      };
      const specifierSpec = f(specifier);
      if (specifierSpec === null) continue;
      specifiers2.push(specifierSpec);
    }
    for (let it: ImportSpec | null = iterator.next(ImportSpec); it !== null; it = iterator.next(ImportSpec)) {
      const f = ([specifier, local]: [Specifier, Ident]): SpecifierSpec | null => {
        const name = scope.getName(local.name);
        if (name === null) return null;
        return new SpecifierSpec(specifier, /* symbol */ name, local.name, /* isLocallyUsed */ false);
      };
      const specifierSpec = f([{ kind: SpecifierKind.Named, value: it }, it.local()]);
      if (specifierSpec === null) continue;
      specifiers2.push(specifierSpec);
    }
    // `import { A } from ..; type A = ..`
    let isTypeOnly: boolean = !importDecl.isTypeOnly();
    if (isTypeOnly) {
      isTypeOnly = specifiers2.all().some(x => {
        const self = x.symbol;
        const file = self.file;
        const variable = self.variable();
        const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
        return decls.some(x => {
          const it = newDeclaration(file, x);
          return it.kind === DeclarationTag.TypeAlias;
        });
      });
    }
    if (isTypeOnly) return;
    if (!self.checkUsedVariables && specifiers2.all().some(x => hasIgnoredUsage(x))) return;
    const violations = pinned(analyzeImportUsage(specifiers2.all(), importDecl));
    if (violations.length === 0) return;
    const reExportDecl = findCorrespondingExport(importDecl, cx);
    const violations2 = violations.all();
    const yes = pinned(new Records<Violation>());
    const no = pinned(new Records<Violation>());
    for (const item of violations2) {
      if (item.isNamespaceExport) yes.push(item);
      else no.push(item);
    }
    const violations3: Lasting<[Pinned<Records<Violation>>, boolean][]> = [
      [yes, true],
      [no, false],
    ];
    for (const [violations, isNamespace] of violations3) {
      const group = pinned(new Group(importDecl, specifiers2.all(), violations.all(), reExportDecl, isNamespace));
      for (const violation of violations.all()) {
        const gone = pinned(
          cx
            .report(statement, PREFER_EXPORT_FROM)
            .firstLabel_2("Imported here.")
            .label(violation.reference, "Re-exported here.")
            .suggest(USE_EXPORT_FROM, fixer => group.fix(fixer, violation)),
        );
        gone.drop();
      }
    }
  }
}

const PREFER_EXPORT_FROM: Message = Message.new("", "Prefer re-exporting directly from the source module.");

const USE_EXPORT_FROM: Message = Message.new("", "use `export ... from ...;`");

export class State implements Value {
  constructor(
    /** The file's `export { .. } from` statements, by module. */
    readonly exportsFrom: Pinned<HashMap<Name, Pinned<Vec<Export>>, typeof OfNameName>> | null,
  ) {}

  withExportsFrom(value: Pinned<HashMap<Name, Pinned<Vec<Export>>, typeof OfNameName>> | null): State {
    "use inline";
    return new State(value);
  }

  static default(): State {
    return new State(null);
  }
}

/** True if the file has an export of a kind that the rule checks. Without one, the rule doesn't look at any variable. */
function hasCandidates(file: File): boolean {
  // A namespace's exports aren't searched, so assume it has one.
  if (file.hasStmts([StmtTag.Module])) return true;
  let found: boolean = false;
  for (const it of body(file).each(Stmt)) {
    if (it.tag() === StmtTag.Import) continue;
    const kind = it.kind();
    let holds: boolean;
    switch (kind.kind) {
      case StmtKindTag.ExportDefault:
        holds = kind.value.tag() === ExprTag.Ident;
        break;
      case StmtKindTag.ExportNamed: {
        const export_ = kind.value;
        holds = !export_.hasFrom() && !export_.items().isEmpty(ExportSpec);
        break;
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        let isExported = it.isExported();
        if (isExported) {
          const found = declarations.some(VarDecl, declaration => {
            const init = declaration.init();
            if (init === null) return false;
            return init.tag() === ExprTag.Ident;
          });
          isExported = found;
        }
        holds = isExported;
        break;
      }
      default:
        holds = false;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

const enum SpecifierKind {
  Default,
  /** With the span of `* as a`. */
  Namespace,
  Named,
}
type Specifier =
  | { readonly kind: SpecifierKind.Default; readonly value: Ident }
  | { readonly kind: SpecifierKind.Namespace; readonly value: Span }
  | { readonly kind: SpecifierKind.Named; readonly value: ImportSpec };

class SpecifierSpec implements Value {
  constructor(
    readonly specifier: Specifier,
    readonly symbol: SemanticSymbol,
    /** The local name. */
    readonly name: Name,
    /** It's used for something other than exporting it. */
    readonly isLocallyUsed: boolean,
  ) {}

  withIsLocallyUsed(value: boolean): SpecifierSpec {
    "use inline";
    return new SpecifierSpec(this.specifier, this.symbol, this.name, /* isLocallyUsed */ value);
  }
}

class Violation implements Value {
  constructor(
    readonly exportName: Inline<Pinned<Buf>>,
    /** The statement that exports it. */
    public exportNode: Stmt,
    public isNamespaceExport: boolean,
    public isTypescriptType: boolean,
    public needsSource: boolean,
    /** Its index among the import's specifiers. */
    public specifierIndex: usize,
    /** The name in the export. */
    public reference: Span,
  ) {}

  moved(): Violation {
    return new Violation(
      this.exportName.moved(),
      this.exportNode,
      this.isNamespaceExport,
      this.isTypescriptType,
      this.needsSource,
      this.specifierIndex,
      this.reference,
    );
  }

  become(this: Pinned<Violation>, other: Violation): void {
    this.exportName.become(other.exportName);
    this.exportNode = other.exportNode;
    this.isNamespaceExport = other.isNamespaceExport;
    this.isTypescriptType = other.isTypescriptType;
    this.needsSource = other.needsSource;
    this.specifierIndex = other.specifierIndex;
    this.reference = other.reference;
  }
}

/** The node that directly contains a reference to an import. */
const enum UsageKind {
  /** `export default a` */
  ExportDefaultDeclaration,
  /** `export { a }` */
  ExportSpecifier,
  /** `b = a`, without a type */
  VariableDeclarator,
  Other,
}
type Usage =
  | { readonly kind: UsageKind.ExportDefaultDeclaration; readonly value: Stmt }
  | { readonly kind: UsageKind.ExportSpecifier; readonly value: ExportSpec }
  | { readonly kind: UsageKind.VariableDeclarator; readonly value: VarDecl }
  | { readonly kind: UsageKind.Other };

function usageOf(reference: Reference): Usage {
  const node = reference.node();
  if (node.kind === NodeKind.ExportSpec) {
    const exportSpecifier = node.value;
    return { kind: UsageKind.ExportSpecifier, value: exportSpecifier };
  }
  if (node.kind === NodeKind.Expr) {
    const e = node.value;
    if (!e.isParenthesized()) {
      const parent = e.parent();
      if (parent.kind === NodeKind.Stmt) {
        const statement = parent.value;
        if (statement.tag() === StmtTag.ExportDefault) return { kind: UsageKind.ExportDefaultDeclaration, value: statement };
      }
      if (parent.kind === NodeKind.VarDecl) {
        const varDecl = parent.value;
        if (varDecl.init()?.eq2(e) === true && varDecl.ty() === null) return { kind: UsageKind.VariableDeclarator, value: varDecl };
      }
      return { kind: UsageKind.Other };
    }
  }
  return { kind: UsageKind.Other };
}

/** The `export const ..` that contains `varDecl`. */
function exportedConstStatement(varDecl: VarDecl): Stmt | null {
  const statement = nodeAsStmt(nodeParent({ kind: NodeKind.VarDecl, value: varDecl }));
  if (statement === null) return null;
  return varDecl.varKind() === VarKind.Const && statement.isExported() ? statement : null;
}

/** A string name's source text, including its quotes. */
function rawName(file: File, name: Ident): Bytes {
  if (name.isString()) return slice(file, name.span());
  return name.bytes();
}

/** `ModuleExportName::toString` */
function displayName(name: Ident): Buf {
  if (name.isString()) return unicornConcat([letters('"'), name.bytes(), letters('"')]);
  return Buf.of(name.bytes());
}

/** With `checkUsedVariables: false`: true if it has a use that the rule doesn't report. */
function hasIgnoredUsage(specifierSpec: SpecifierSpec): boolean {
  const isNamespace = specifierSpec.specifier.kind === SpecifierKind.Namespace;
  const all = referenceList(specifierSpec.symbol.file).ofVariable(specifierSpec.symbol.index);
  const list = referenceList(specifierSpec.symbol.file).all.all();
  let found: boolean = false;
  for (const item of all) {
    const it = new Reference(specifierSpec.symbol.file, list[item]);
    if (!(!it.isJsxPragma() && it.node().kind !== NodeKind.Pat)) continue;
    const usage = usageOf(it);
    let holds: boolean;
    switch (usage.kind) {
      case UsageKind.ExportSpecifier: {
        const exportSpecifier = usage.value;
        holds = isNamespace && exportSpecifier.exported().name.is("default");
        break;
      }
      case UsageKind.ExportDefaultDeclaration:
        holds = isNamespace;
        break;
      case UsageKind.VariableDeclarator: {
        const varDecl = usage.value;
        holds = exportedConstStatement(varDecl) === null;
        break;
      }
      case UsageKind.Other:
        holds = true;
        break;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

function analyzeImportUsage(specifiers: Lasting<SpecifierSpec[]>, importDecl: Import): Records<Violation> {
  const violations = pinned(new Records<Violation>());
  // Caches whether the last `export { .. }` that was checked has a `default`.
  let exportAsDefault: [Export, boolean] | null = null as [Export, boolean] | null;
  for (let specifierIndex = 0; specifierIndex < specifiers.length; specifierIndex++) {
    const isNamespace = specifiers[specifierIndex].specifier.kind === SpecifierKind.Namespace;
    const self = specifiers[specifierIndex].symbol;
    const all = referenceList(self.file).ofVariable(self.index);
    const list = referenceList(self.file).all.all();
    for (const item of all) {
      const it = new Reference(self.file, list[item]);
      if (!(!it.isJsxPragma() && it.node().kind !== NodeKind.Pat)) continue;
      const usage = usageOf(it);
      let violation: Pinned<Violation> | null;
      switch (usage.kind) {
        case UsageKind.ExportDefaultDeclaration: {
          const exportNode = usage.value;
          if (!isNamespace) {
            const isType = importDecl.isTypeOnly() && specifiers[specifierIndex].specifier.kind === SpecifierKind.Default;
            const targetName = pinned(getTargetNameForDefaultExport(specifiers[specifierIndex]));
            violation = new Violation(
              /* exportName */ isType ? unicornConcat([letters("type "), targetName.bytes()]) : targetName.moved(),
              exportNode,
              /* isNamespaceExport */ false,
              /* isTypescriptType */ false,
              /* needsSource */ false,
              specifierIndex,
              /* reference */ it.span(),
            );
            break;
          }
          violation = null;
          break;
        }
        case UsageKind.ExportSpecifier: {
          const exportSpecifier = usage.value;
          const exportDecl = exportSpecifier.export();
          let isExportDefault = isNamespace;
          if (isExportDefault) {
            done: {
              if (exportAsDefault !== null) {
                const [known, isExportDefault2] = exportAsDefault;
                if (known.eq(exportDecl)) {
                  isExportDefault = isExportDefault2;
                  break done;
                }
              }
              const found = exportDecl.items().some(ExportSpec, it => !it.exported().isString() && it.exported().name.is("default"));
              exportAsDefault = [exportDecl, found];
              isExportDefault = found;
            }
          }
          const exportName = pinned(getExportName(specifiers[specifierIndex], exportSpecifier));
          let isTypeImport2 = importDecl.isTypeOnly();
          if (!isTypeImport2) {
            const specifier = specifiers[specifierIndex].specifier;
            isTypeImport2 = specifier.kind === SpecifierKind.Named && specifier.value.isTypeOnly();
          }
          violation = !isExportDefault
            ? new Violation(
                isNamespace ? unicornConcat([letters("* as "), exportName.bytes()]) : exportName.moved(),
                /* exportNode */ exportDecl.stmt(),
                isNamespace,
                /* isTypescriptType */ isTypeImport2 || (isNamespace && exportDecl.isTypeOnly()),
                /* needsSource */ !isTypeImport2 && exportDecl.isTypeOnly(),
                specifierIndex,
                /* reference */ it.span(),
              )
            : null;
          break;
        }
        case UsageKind.VariableDeclarator: {
          const varDecl = usage.value;
          const constStatement = exportedConstStatement(varDecl);
          if (constStatement !== null) {
            const f = (exportNode: Stmt): Pinned<Violation> | null => {
              const target = varDecl.pat();
              const targetName = target.asIdent();
              if (targetName === null) return null;
              const targetSymbol = target.symbol();
              if (targetSymbol === null) return null;
              referenceList(targetSymbol.file).ofVariable(targetSymbol.index);
              referenceList(targetSymbol.file).all.all();
              const symbol2 = target.symbol();
              if (symbol2 === null) return null;
              const ofVariable2 = referenceList(symbol2.file).ofVariable(symbol2.index);
              const rawReferences = referenceList(symbol2.file).all.all();
              let found: Reference | null = null;
              for (const item of ofVariable2) {
                const it = new Reference(symbol2.file, rawReferences[item]);
                if (!(!it.isJsxPragma() && it.node().kind !== NodeKind.Pat)) continue;
                found = it;
                break;
              }
              if (found !== null) return null;
              return new Violation(
                unicornConcat([getExportNameForExportDecl(specifiers[specifierIndex]), letters(" as "), targetName.bytes()]),
                exportNode,
                isNamespace,
                /* isTypescriptType */ false,
                /* needsSource */ false,
                specifierIndex,
                /* reference */ it.span(),
              );
            };
            violation = f(constStatement);
          } else {
            violation = null;
          }
          break;
        }
        default:
          violation = null;
      }
      specifiers[specifierIndex] = specifiers[specifierIndex].withIsLocallyUsed(
        either(specifiers[specifierIndex].isLocallyUsed, violation === null),
      );
      if (violation !== null) violations.push(violation);
    }
  }
  return violations.moved();
}

function getTargetNameForDefaultExport(specifierSpec: SpecifierSpec): Buf {
  const specifier = specifierSpec.specifier;
  if (specifier.kind === SpecifierKind.Named) {
    const importSpecifier = specifier.value;
    const importedName = rawName(importSpecifier.file, importSpecifier.imported());
    if (isText(importedName, "default")) return Buf.ofText("default");
    if (containsChar(importedName, ch("'"))) return unicornConcat([importedName, letters(" as default")]);
    return unicornConcat([specifierSpec.name.bytes(), letters(" as default")]);
  }
  return Buf.ofText("default");
}

function getExportNameForExportDecl(specifierSpec: SpecifierSpec): Bytes {
  const specifier = specifierSpec.specifier;
  switch (specifier.kind) {
    case SpecifierKind.Default:
      return letters("default");
    case SpecifierKind.Named: {
      const importSpecifier = specifier.value;
      return rawName(importSpecifier.file, importSpecifier.imported());
    }
    case SpecifierKind.Namespace:
      return letters("*");
  }
}

function getExportName(specifierSpec: SpecifierSpec, exportSpecifier: ExportSpec): Buf {
  const exported = exportSpecifier.exported();
  const specifier = specifierSpec.specifier;
  switch (specifier.kind) {
    case SpecifierKind.Default: {
      const tempExport = pinned(displayName(exported));
      if (isText(tempExport.bytes(), "default")) return tempExport.moved();
      return unicornConcat([letters("default as "), tempExport.bytes()]);
    }
    case SpecifierKind.Named: {
      const importSpecifier = specifier.value;
      const file = importSpecifier.file;
      const importedName = rawName(file, importSpecifier.imported());
      const tempExport = rawName(file, exported);
      if (isText(importedName, "default")) return unicornConcat([letters("default as "), tempExport]);
      if (isText(tempExport, "default")) return unicornConcat([importedName, letters(" as default")]);
      if (isSame(importedName, tempExport)) return Buf.of(tempExport);
      if (!isStringsEqualStd(importedName, tempExport)) return unicornConcat([importedName, letters(" as "), tempExport]);
      if (containsChar(tempExport, ch('"'))) return Buf.of(tempExport);
      return Buf.of(importedName);
    }
    case SpecifierKind.Namespace:
      return displayName(exported);
  }
}

/** True if both are quoted strings that have the same value when parsed as JSON strings. */
function isStringsEqualStd(s: Bytes, s2: Bytes): boolean {
  const buf = clean(s);
  if (buf === null) return false;
  const clean2 = clean(s2);
  return clean2 !== null && isSame(clean2.bytes(), buf.bytes());
}

function clean(s: Bytes): Pinned<Buf> | null {
  if (!(s.length >= 2 && (s[0] === ch("'") || s[0] === ch('"')) && (s[s.length - 1] === ch("'") || s[s.length - 1] === ch('"'))))
    return null;
  const inner = cut(s, 1, s.length - 1);
  const decoded = pinned(new Buf(inner.length));
  let rest = inner;
  while (rest.length > 0) {
    const byte = rest[0];
    const after = cut(rest, 1);
    rest = after;
    if (byte === ch('"') || byte <= 31) return null;
    if (byte === ch("\\")) {
      if (rest.length === 0) return null;
      const after = cut(rest, 1);
      const escaped = rest[0];
      rest = after;
      let codePoint: u32;
      switch (escaped) {
        case ch('"'):
        case ch("\\"):
        case ch("/"):
          codePoint = escaped;
          break;
        case ch("b"):
          codePoint = 8;
          break;
        case ch("f"):
          codePoint = 12;
          break;
        case ch("n"):
          codePoint = 10;
          break;
        case ch("r"):
          codePoint = 13;
          break;
        case ch("t"):
          codePoint = 9;
          break;
        case ch("u"): {
          const f = (digits: Bytes): u32 | null => {
            const digits2 = 4 <= digits.length ? (cut(digits, 0, 4).every(x => isAsciiHexDigit(x)) ? cut(digits, 0, 4) : null) : null;
            if (digits2 === null) return null;
            if (!isUtf8(digits2)) return null;
            return parseU32(latin1(digits2), 16);
          };
          const high = f(rest);
          if (high === null) return null;
          if (4 > rest.length) return null;
          rest = cut(rest, 4);
          if (high >= 55296 && high < 56320) {
            const prefix = stripPrefix(rest, "\\u");
            if (prefix === null) return null;
            const f2 = (digits: Bytes): u32 | null => {
              const digits2 = 4 <= digits.length ? (cut(digits, 0, 4).every(x => isAsciiHexDigit(x)) ? cut(digits, 0, 4) : null) : null;
              if (digits2 === null) return null;
              if (!isUtf8(digits2)) return null;
              return parseU32(latin1(digits2), 16);
            };
            const low = f2(prefix);
            if (!(low !== null && low >= 56320 && low < 57344)) return null;
            if (6 > rest.length) return null;
            rest = cut(rest, 6);
            codePoint = (((0x10000 + (((high - 55296) << 10) >>> 0)) >>> 0) + ((low - 56320) >>> 0)) >>> 0;
          } else {
            codePoint = high;
          }
          break;
        }
        default:
          return null;
      }
      const fromU322 = fromU32(codePoint);
      if (fromU322 === null) return null;
      const room = zeros(4);
      const length = storeWtf8(room, fromU322);
      decoded.addText(latin1(room.subarray(0, length)));
    } else {
      decoded.push(byte);
    }
  }
  return decoded;
}

/** The first `export { .. } from` with the same module, kind and attributes. */
function findCorrespondingExport(importDecl: Import, cx: Pinned<Cx<PreferExportFrom, State>>): Export | null {
  const file = cx.base.file;
  if (cx.state.exportsFrom === null) {
    const exportsFrom = pinned(HashMap.default2<Name, Pinned<Vec<Export>>, typeof OfNameName>(OfNameName));
    for (const statement of body(file).each(Stmt)) {
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.ExportNamed) {
        const exportDecl = kind.value;
        const source = exportDecl.spec();
        if (source !== null) {
          const exports = exportsFrom.getOrInsertWith(source, () => new Vec<Export>(64));
          exports.push(exportDecl);
        }
      }
    }
    cx.state = cx.state.withExportsFrom(exportsFrom);
  }
  const exportsFrom = cx.state.exportsFrom!;
  const result = importDecl.spec();
  const eq2 = exportsFrom.lookUp(result);
  if (eq2 === undefined) return null;
  const all = eq2.all();
  let found: Export | null = null;
  for (const item of all) {
    if (
      importDecl.isTypeOnly() === item.isTypeOnly() ||
      (importDecl.isTypeOnly() && item.items().every(ExportSpec, item => !!item.isTypeOnly()))
    ) {
      const it = importDecl.attributes();
      const bytes = it !== null ? slice(file, it.bracesSpan()) : null;
      const attributes = item.attributes();
      const bytes2 = attributes !== null ? slice(file, attributes.bracesSpan()) : null;
      if (bytes === null || bytes2 === null ? bytes === null && bytes2 === null : isSame(bytes, bytes2)) {
        found = item;
        break;
      }
    }
  }
  return found;
}

/** From the end of `statement` to the file's next statement. */
function getReplaceSpan(statement: Stmt): Span {
  const span = statement.span();
  const parent = statement.parent();
  const next = parent.kind === NodeKind.File ? body(parent.value).after(span.start, Stmt) : null;
  return next !== null ? span.between(next.span()) : Span.empty(span.end);
}

function formatExportNames(violations: Lasting<Violation[]>): Buf {
  const names = pinned(new Buf());
  for (let i = 0; i < violations.length; i++) {
    const violation = violations[i];
    names.addText(i === 0 ? "" : ", ");
    names.addText(violation.isTypescriptType ? "type " : "");
    names.add(violation.exportName.bytes());
  }
  return names.moved();
}

/** An import's violations that are fixed together: either those that export the namespace, or the others. */
class Group implements Value {
  constructor(
    readonly importDecl: Import,
    public specifiers: Lasting<SpecifierSpec[]>,
    readonly violations: Lasting<Violation[]>,
    readonly reExportDecl: Export | null,
    readonly isNamespace: boolean,
  ) {}

  /** `with { type: "json" }`, preceded by a space. */
  withClause(this: Pinned<Group>): Buf {
    const withClause = this.importDecl.attributes();
    if (withClause === null) return new Buf();
    const file = this.importDecl.stmt().file;
    const clause = pinned(unicornConcat([letters(" "), slice(file, withClause.keywordSpan()), letters(" { ")]));
    let count = 0;
    for (const attribute of withClause.entries().each(Prop)) {
      const i = count++;
      const attributeKey = attribute.key();
      const name = attributeKey !== null ? attributeKey.getName() : null;
      const key = name !== null ? name.bytes() : NOTHING;
      const expr = attribute.value();
      const value = expr !== null ? expr.text() : NOTHING;
      const separator = i === 0 ? NOTHING : letters(", ");
      clause.add(unicornConcat([separator, key, letters(": "), value]).bytes());
    }
    clause.addShort(0x7d20n, 2);
    return clause.moved();
  }

  /** The statements that export the same names directly from the module. */
  generateExportFormat(this: Pinned<Group>): Buf {
    const after = pinned(
      unicornConcat([letters(" from '"), this.importDecl.spec().bytes(), letters("'"), this.withClause().bytes(), letters(";\n")]),
    );
    if (!this.isNamespace)
      return unicornConcat([letters("export { "), formatExportNames(this.violations).bytes(), letters(" }"), after.bytes()]);
    const format = pinned(new Buf());
    for (const violation of this.violations) {
      const keyword = violation.isTypescriptType ? letters("export type ") : letters("export ");
      format.add(unicornConcat([keyword, violation.exportName.bytes(), after.bytes()]).bytes());
    }
    return format.moved();
  }

  fix(this: Pinned<Group>, fixer: File, violation: Pinned<Violation>): Pinned<Vec<Pinned<Fix>>> | null {
    const replacementStr = pinned(this.generateExportFormat());
    if (violation.needsSource) return vecOf<Pinned<Fix>>([fixerReplace<Stmt, Pinned<Buf>>(fixer, violation.exportNode, replacementStr)]);
    const importSpan = this.importDecl.stmt().span();
    const replaceSpan = getReplaceSpan(this.importDecl.stmt());
    const parentNodes = pinned(new Vec<Stmt>());
    parentNodes.reserve(this.violations.length);
    for (const violation of this.violations) parentNodes.push(violation.exportNode);
    sortSliceUnstableByKey(parentNodes.all(), it => it.spannedSpan().start, u32Cmp);
    if (parentNodes.length === 0) return null;
    const spannedSpan = parentNodes.room[0].spannedSpan();
    if (parentNodes.length === 0) return null;
    const deleteSpan = spannedSpan.to(parentNodes.room[parentNodes.length - 1].spannedSpan());
    const exportsStr = this.isNamespace ? pinned(violation.exportName.clone()) : pinned(formatExportNames(this.violations));
    const isExported = pinned(vecOf<boolean>(filled<boolean>(this.specifiers.length, false)));
    for (const violation of this.violations) {
      const at = violation.specifierIndex;
      if (at >= isExported.length) return null;
      isExported.room[at] = true;
    }
    const specifiers = this.specifiers;
    const all = isExported.all();
    const count = Math.min(specifiers.length, all.length);
    const retainedSpecifiers = pinned(new Vec<SpecifierSpec>());
    for (let i = 0; i < count; i++) {
      const it = specifiers[i];
      const isExported = all[i];
      if (!(!isExported || it.isLocallyUsed)) continue;
      retainedSpecifiers.push(it);
    }
    // After the last specifier of the `export { .. } from`, or after its `{`.
    const reExportDecl = this.reExportDecl;
    let lastExport: [Export, ExportSpec | null, Span] | null;
    if (reExportDecl !== null) {
      const f = (reExport: Export): [Export, ExportSpec | null, Span] | null => {
        const lastSpecifier = reExport.items().last(ExportSpec);
        const span = reExport.stmt().span();
        let end: u32;
        if (lastSpecifier !== null) {
          end = lastSpecifier.span().end;
        } else {
          const nextTokenWithin = findNextTokenWithin(fixer, span, letters("{"));
          if (nextTokenWithin === null) return null;
          end = (nextTokenWithin + 1) >>> 0;
        }
        return [reExport, lastSpecifier, Span.empty(end)];
      };
      lastExport = f(reExportDecl);
    } else {
      lastExport = null;
    }
    if (this.reExportDecl !== null && lastExport === null) return null;
    const ruleFixes = pinned(new Vec<Pinned<Fix>>());
    const x = retainedSpecifiers.length === 0;
    if (lastExport === null && x) {
      ruleFixes.push(pinned(fixerRemove(fixer, replaceSpan)));
      ruleFixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, importSpan, replacementStr));
    } else if (lastExport !== null && x) {
      const [reExport, lastSpecifier, lastExportSpan] = lastExport;
      const isTypeOnly = reExport.isTypeOnly();
      let processedExportsStr: Pinned<Buf>;
      if (isTypeOnly) {
        const iterator = split(exportsStr.bytes(), letters("type "));
        const vec = pinned(new Vec<Bytes>());
        for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) vec.push(next);
        const buf = pinned(new Buf());
        for (const item of vec.all()) buf.add(item);
        processedExportsStr = buf;
      } else {
        processedExportsStr = exportsStr;
      }
      if (this.isNamespace) {
        const span = reExport.specSpan();
        if (span === null) return null;
        const source = slice(fixer, span);
        ruleFixes.push(
          fixerReplace<Span, Pinned<Buf>>(
            fixer,
            importSpan,
            unicornConcat([letters("export "), processedExportsStr.bytes(), letters(" from "), source]),
          ),
        );
      } else {
        // Like oxlint, this checks the second character after the specifier, not the first.
        let hasComma: boolean;
        if (lastSpecifier !== null) {
          const dotIndex = Math.max(((lastSpecifier.span().end + 1) >>> 0) - reExport.stmt().span().start, 0);
          const text = reExport.stmt().text();
          const reExportText = reExport.stmt().text();
          let found: u32 | null = null;
          let count = 0;
          for (let next: usize = 0; next < reExportText.length;) {
            const char = charInBytes(reExportText, next);
            next = next + char[1];
            if (!(count++ >= dotIndex)) continue;
            found = char[0];
            break;
          }
          hasComma = found === ch(",");
        } else {
          hasComma = true;
        }
        const separator = hasComma ? NOTHING : letters(", ");
        ruleFixes.push(fixerInsertAfter<Span, Pinned<Buf>>(fixer, lastExportSpan, unicornConcat([separator, processedExportsStr.bytes()])));
        ruleFixes.push(pinned(fixerRemove(fixer, importSpan)));
        ruleFixes.push(pinned(fixerRemove(fixer, replaceSpan)));
        for (const parentNode of parentNodes.all()) ruleFixes.push(pinned(fixerRemove(fixer, getReplaceSpan(parentNode))));
      }
    } else {
      if (x) unreachable();
      ruleFixes.push(pinned(fixerRemove(fixer, replaceSpan)));
      const newImportStr = pinned(this.buildNewImportDeclaration(retainedSpecifiers.all()));
      if (lastExport !== null) {
        const [, lastSpecifier, lastExportSpan] = lastExport;
        const comma = lastSpecifier !== null ? letters(", ") : NOTHING;
        ruleFixes.push(fixerInsertAfter<Span, Pinned<Buf>>(fixer, lastExportSpan, unicornConcat([comma, exportsStr.bytes()])));
        ruleFixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, importSpan, newImportStr));
      } else {
        ruleFixes.push(fixerReplace<Span, Pinned<Buf>>(fixer, importSpan, unicornConcat([newImportStr.bytes(), replacementStr.bytes()])));
      }
    }
    ruleFixes.push(pinned(fixerRemove(fixer, deleteSpan)));
    return ruleFixes;
  }

  /** The import with its remaining specifiers. */
  buildNewImportDeclaration(this: Pinned<Group>, retainedSpecifiers: Lasting<SpecifierSpec[]>): Buf {
    const file = this.importDecl.stmt().file;
    const namedImports = pinned(new Vec<Bytes>());
    let defaultImport: Bytes | null = null;
    let namespaceImport: Bytes | null = null;
    for (const spec of retainedSpecifiers) {
      const specifier = spec.specifier;
      switch (specifier.kind) {
        case SpecifierKind.Default: {
          const local = specifier.value;
          defaultImport = slice(file, local.span());
          break;
        }
        case SpecifierKind.Namespace: {
          const span = specifier.value;
          namespaceImport = slice(file, span);
          break;
        }
        case SpecifierKind.Named: {
          const importSpecifier = specifier.value;
          namedImports.push(importSpecifier.text());
          break;
        }
      }
    }
    let namedImports2: Pinned<Buf> | null;
    if (namedImports.length !== 0) {
      const all = pinned(new Buf());
      let isFirst = true;
      for (const namedImport of namedImports.all()) {
        if (!isFirst) all.addShort(0x202cn, 2);
        isFirst = false;
        all.add(namedImport);
      }
      namedImports2 = unicornConcat([letters("{"), all.bytes(), letters("}")]);
    } else {
      namedImports2 = null;
    }
    const all: Lasting<Bytes[]> = defaultImport !== null ? [defaultImport] : [];
    const bytess: Lasting<Bytes[]> = namespaceImport !== null ? [namespaceImport] : [];
    const bytess2: Lasting<Bytes[]> = namedImports2 !== null ? [namedImports2.bytes()] : [];
    const resultParts = pinned(new Vec<Bytes>());
    for (const item of all) resultParts.push(item);
    for (const item of bytess) resultParts.push(item);
    for (const item of bytess2) resultParts.push(item);
    // oxlint only keeps the braces of the attributes.
    const attributes = this.importDecl.attributes();
    const withClause =
      attributes !== null ? pinned(unicornConcat([letters(" "), slice(file, attributes.bracesSpan())])) : pinned(new Buf());
    const keyword = this.importDecl.isTypeOnly() ? letters("import type ") : letters("import ");
    const buf = pinned(new Buf());
    let isFirst = true;
    for (const resultPart of resultParts.all()) {
      if (!isFirst) buf.addShort(0x202cn, 2);
      isFirst = false;
      buf.add(resultPart);
    }
    const span = this.importDecl.specSpan();
    return unicornConcat([
      keyword,
      buf.bytes(),
      letters(" from "),
      span !== null ? slice(file, span) : NOTHING,
      withClause.bytes(),
      letters(";\n"),
    ]);
  }
}
