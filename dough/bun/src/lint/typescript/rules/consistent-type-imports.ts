"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../../rust/bytes.ts";
import { orderOf } from "../../../../rust/core.ts";
import { orderOfOptions } from "../../../../rust/formatting.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, searchBy } from "../../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { trimJsWhitespace } from "../../../bun-core/string/immutable/whitespace.ts";
import { sortSliceUnstableByKey } from "../../../collections/index-sort.ts";
import { u32Cmp } from "../../../common/answers.ts";
import { type Class, type Import, ImportSpec, KeyKindTag, type Member, Modifier, type Param, Prop } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { type Iter, isDeclarationFile, slice } from "../../ast/index.ts";
import { type Ident, type Name, OfNameName } from "../../ast/name.ts";
import { nodeFromDeclClass } from "../../ast/node.ts";
import { type Stmt, StmtTag } from "../../ast/stmt.ts";
import { type TypeNode, TypeTag } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx, Report } from "../../context.ts";
import { type Fix, fixerInsertAfter, fixerInsertBefore, fixerRemove, fixerReplace2 } from "../../fix.ts";
import { objectBoolOr, objectStr, optionsObject } from "../../options.ts";
import { Fixable, Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type Scope, nodeScope, referenceList } from "../../semantic/index.ts";
import { Span } from "../../span.ts";
import { type TokensToken, tokensAfter, tokensBefore, tokensBefore2, tokensBetween, tokensBetween2 } from "../../tokens/index.ts";
import { types as typesTypes, typesCompilerOptions } from "../../types/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import { isClosingBraceToken, isCommaToken, isOpeningBraceToken } from "../../utils/eslint-utils/token-predicate.ts";
import { ambientAncestorsHasAmbientTypescriptAncestor, formatWordList as utilsOxlintFormatWordList } from "../../utils/oxlint.ts";
import { formatWordList as miscFormatWordList } from "../../utils/ts-utils/misc.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { Chain, FLAGS_ABSTRACT, FLAGS_AMBIENT, MemberKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforce consistent usage of type imports. */
export class ConsistentTypeImports implements Value {
  constructor(
    readonly disallowTypeAnnotations: boolean,
    /** True if `fixStyle` is `"inline-type-imports"`, not `"separate-type-imports"`. */
    readonly fixesInline: boolean,
    /** True if `prefer` is `"type-imports"`, not `"no-type-imports"`. */
    readonly prefersTypeImports: boolean,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("consistent-type-imports", Kind.Suggestion).withFixable(Fixable.Code).getUsesTypes();
  }

  static get ON(): Pinned<On> {
    return On.new().withStmts([StmtTag.Import]).withTypes([TypeTag.Import]).classes().getMembers().params().importSpecs().finish();
  }

  fixToTypeImportDeclaration(
    fixer: File,
    report: ReportValueImport,
    sourceImports: Pinned<SourceImports>,
  ): Pinned<Vec<Pinned<Fix>>> | null {
    const import_ = report.import_;
    const statement = import_.stmt();
    const named = import_.named();
    const hasNamespace = import_.namespace() !== null;
    const isDefaultType = report.isType({ kind: SpecifierKind.Default, value: import_ });
    const fixes = pinned(new Vec<Pinned<Fix>>());
    if (hasNamespace && import_.default() === null) {
      // `import * as types from 'foo'`
      if (!hasAttributes(import_)) {
        if (fixInsertTypeSpecifierForImportDeclaration(fixer, import_, false, fixes) === null) return null;
      }
      return fixes;
    }
    if (import_.default() !== null) {
      if (isDefaultType && named.isEmpty(ImportSpec) && !hasNamespace) {
        // `import Type from 'foo'`
        if (fixInsertTypeSpecifierForImportDeclaration(fixer, import_, true, fixes) === null) return null;
        return fixes;
      }
      if (this.fixesInline && !isDefaultType && !named.isEmpty(ImportSpec) && !hasNamespace) {
        // `import AValue, { BValue, Type1, Type2 } from 'foo'`
        fixInlineTypeImportDeclaration(fixer, report, sourceImports, fixes);
        return fixes;
      }
    } else if (!hasNamespace) {
      if (this.fixesInline && named.some(ImportSpec, importSpec => report.isType({ kind: SpecifierKind.Named, value: importSpec }))) {
        // `import { AValue, Type1, Type2 } from 'foo'`
        fixInlineTypeImportDeclaration(fixer, report, sourceImports, fixes);
        return fixes;
      }
      if (named.every(ImportSpec, importSpec => !!report.isType({ kind: SpecifierKind.Named, value: importSpec }))) {
        // `import { Type1, Type2 } from 'foo'`
        if (fixInsertTypeSpecifierForImportDeclaration(fixer, import_, false, fixes) === null) return null;
        return fixes;
      }
    }
    const span = statement.moduleSpecifierSpan();
    if (span === null) return null;
    const sourceText = slice(fixer, span);
    const typeNamed = pinned(new Vec<ImportSpec>());
    for (const importSpec of named.each(ImportSpec)) {
      if (!report.isType({ kind: SpecifierKind.Named, value: importSpec })) continue;
      typeNamed.push(importSpec);
    }
    const fixesNamedSpecifiers = getFixesNamedSpecifiers(fixer, import_, typeNamed.all());
    if (fixesNamedSpecifiers === null) return null;
    const [removeTypeNamed, typeNamedText] = fixesNamedSpecifiers;
    const afterFixes = pinned(new Vec<Pinned<Fix>>());
    if (typeNamed.length !== 0) {
      const target = sourceImports.typeOnlyNamedImport;
      if (target !== null) {
        const insert = fixInsertNamedSpecifiersInNamedSpecifierList(fixer, target, typeNamedText.bytes());
        if (insert === null) return null;
        if (target.span().end <= statement.span().start) fixes.push(insert);
        else afterFixes.push(insert);
      } else if (this.fixesInline) {
        // A default type import and named type imports can't share a declaration.
        const text = pinned(Buf.ofText("import {"));
        const importSpecs = typeNamed.all();
        for (let i = 0; i < importSpecs.length; i++) {
          const spec = importSpecs[i];
          if (i > 0) text.addShort(0x202cn, 2);
          text.addShort(0x2065707974n, 5);
          text.add(spec.text());
        }
        text.add(consistentTypeImportsConcat([letters("} from "), sourceText, letters(";\n")]).bytes());
        fixes.push(fixerInsertBefore(fixer, statement, text));
      } else {
        const text = pinned(
          consistentTypeImportsConcat([letters("import type {"), typeNamedText.bytes(), letters("} from "), sourceText, letters(";\n")]),
        );
        fixes.push(fixerInsertBefore(fixer, statement, text));
      }
    }
    let removeTypeNamespace: Pinned<Fix> | null = null;
    if (hasNamespace && report.isType({ kind: SpecifierKind.Namespace, value: import_ })) {
      // `import Foo, * as Type from 'foo'`
      const namespace = import_.namespaceSpan();
      if (namespace === null) return null;
      const iterator = pinned(tokensBefore(fixer, namespace));
      let comma: TokensToken | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (isCommaToken(next)) {
          comma = next;
          break;
        }
      }
      if (comma === null) return null;
      removeTypeNamespace = pinned(fixerRemove(fixer, Span.new(comma.raw.start, namespace.end)));
      const text = pinned(
        consistentTypeImportsConcat([letters("import type "), slice(fixer, namespace), letters(" from "), sourceText, letters(";\n")]),
      );
      fixes.push(fixerInsertBefore(fixer, statement, text));
    }
    if (isDefaultType) {
      const ident = import_.default();
      if (ident === null) return null;
      const default_ = ident.span();
      const x = report.typeSpecifiers.length;
      const default2: Specifier | null = import_.default() !== null ? { kind: SpecifierKind.Default, value: import_ } : null;
      const namespace: Specifier | null = import_.namespace() !== null ? { kind: SpecifierKind.Namespace, value: import_ } : null;
      const specifiers: Lasting<Specifier[]> = default2 !== null ? [default2] : [];
      const specifiers2: Lasting<Specifier[]> = namespace !== null ? [namespace] : [];
      const iterator: Pinned<Iter<ImportSpec>> = import_.named().iter();
      let count = 0;
      for (const specifier of specifiers) count++;
      for (const item of specifiers2) count++;
      while (iterator.next(ImportSpec) !== null) count++;
      if (x === count) {
        fixes.push(pinned(fixerInsertAfter(fixer, importKeyword(import_), " type")));
      } else {
        // `import Type , { .. } from 'foo'`
        const iterator = pinned(tokensAfter(fixer, default_));
        let comma: TokensToken | null = null;
        for (let next = iterator.next(); next !== null; next = iterator.next()) {
          if (isCommaToken(next)) {
            comma = next;
            break;
          }
        }
        if (comma === null) return null;
        const defaultText = trimJsWhitespace(slice(fixer, Span.new(default_.start, comma.raw.start)));
        const text = pinned(
          consistentTypeImportsConcat([letters("import type "), defaultText, letters(" from "), sourceText, letters(";\n")]),
        );
        fixes.push(fixerInsertBefore(fixer, statement, text));
        const after = tokensAfter(fixer, comma).withComments().next();
        if (after === null) return null;
        fixes.push(pinned(fixerRemove(fixer, Span.new(default_.start, after.raw.start))));
      }
    }
    fixes.add(removeTypeNamed.all());
    if (removeTypeNamespace !== null) fixes.push(removeTypeNamespace);
    fixes.add(afterFixes.all());
    return fixes;
  }

  checkImports(cx: Pinned<Cx<ConsistentTypeImports, Pinned<State>>>): void {
    if (cx.state.hasDecoratorMetadata) return;
    const imports = pinned(cx.state.imports.taken());
    sortSliceUnstableByKey(imports.all(), import_ => import_.span().start, u32Cmp);
    const reports = pinned(new Vec<ReportValueImport>());
    let topLevelScope: Scope | null = null;
    for (const import_ of imports.all()) {
      if (import_.isTypeOnly()) continue;
      const statement = import_.stmt();
      const parent = statement.parent();
      let scope: Scope;
      if (parent.kind === NodeKind.File) {
        if (topLevelScope === null) topLevelScope = nodeScope({ kind: NodeKind.Stmt, value: statement });
        scope = topLevelScope!;
      } else {
        scope = nodeScope({ kind: NodeKind.Stmt, value: statement });
      }
      const typeSpecifiers = pinned(new Vec<Specifier>());
      let hasValueOrUnusedSpecifiers: boolean = false;
      const default_: Specifier | null = import_.default() !== null ? { kind: SpecifierKind.Default, value: import_ } : null;
      const namespace: Specifier | null = import_.namespace() !== null ? { kind: SpecifierKind.Namespace, value: import_ } : null;
      const specifiers: Lasting<Specifier[]> = default_ !== null ? [default_] : [];
      const specifiers2: Lasting<Specifier[]> = namespace !== null ? [namespace] : [];
      const iterator: Pinned<Iter<ImportSpec>> = import_.named().iter();
      const vec = pinned(new Vec<Specifier>());
      vec.add(specifiers);
      vec.add(specifiers2);
      for (let next: ImportSpec | null = iterator.next(ImportSpec); next !== null; next = iterator.next(ImportSpec)) {
        vec.push({ kind: SpecifierKind.Named, value: next });
      }
      for (const specifier of vec.all()) {
        if (specifier.kind === SpecifierKind.Named && specifier.value.isTypeOnly()) continue;
        const ident = specifierLocal(specifier);
        const variable = ident !== null ? scope.getName(ident.name) : null;
        let hasOnlyTypeReferences = !oxlintTreatsAsJsxFactory(cx.base.file, specifier);
        if (hasOnlyTypeReferences) {
          if (variable !== null) {
            const ofVariable = referenceList(variable.file).ofVariable(variable.index);
            const list = referenceList(variable.file).all.all();
            let references = mappedList<u32, Reference>(ofVariable, item => new Reference(variable.file, list[item])).all();
            let holds: boolean = references.length > 0;
            if (holds) {
              let found: boolean = true;
              for (;;) {
                const left = references;
                if (left.length === 0) break;
                references = subarray(left, 1);
                if (!isTypeOnlyUse(left[0])) {
                  found = false;
                  break;
                }
              }
              holds = found;
            }
            hasOnlyTypeReferences = holds;
          } else {
            hasOnlyTypeReferences = false;
          }
        }
        if (hasOnlyTypeReferences) typeSpecifiers.push(specifier);
        else hasValueOrUnusedSpecifiers = true;
      }
      if (typeSpecifiers.length !== 0) reports.push(new ReportValueImport(import_, typeSpecifiers, hasValueOrUnusedSpecifiers));
    }
    // Only needed by a fix.
    let sources: Pinned<HashMap<Name, Pinned<SourceImports>, typeof OfNameName, Records<SourceImports>>> | null = null as Pinned<
      HashMap<Name, Pinned<SourceImports>, typeof OfNameName, Records<SourceImports>>
    > | null;
    for (const report of reports.all()) {
      const statement = report.import_.stmt();
      if (report.hasValueOrUnusedSpecifiers) {
        const specifiers = report.typeSpecifiers.all();
        let typeImports: Pinned<Buf>;
        if (cx.base.file.language.isOxlint) {
          const vec = pinned(new Vec<Bytes>());
          for (const specifier of specifiers) {
            const ident = specifierLocal(specifier);
            if (ident === null) continue;
            vec.push(ident.bytes());
          }
          typeImports = utilsOxlintFormatWordList(vec.all());
        } else {
          const vec = pinned(new Vec<Pinned<Buf>>());
          for (const specifier of specifiers) {
            const ident = specifierLocal(specifier);
            if (ident === null) continue;
            vec.push(consistentTypeImportsConcat([letters('"'), ident.bytes(), letters('"')]));
          }
          typeImports = miscFormatWordList(vec.all());
        }
        // oxlint's description of its fix.
        const named = report.import_.named();
        const import_ = report.import_;
        let addsToEach: boolean = this.fixesInline && import_.namespace() === null;
        if (addsToEach) {
          const ident = import_.default();
          const it =
            ident !== null
              ? !report.isType({ kind: SpecifierKind.Default, value: import_ }) && !named.isEmpty(ImportSpec)
              : named.some(ImportSpec, importSpec => report.isType({ kind: SpecifierKind.Named, value: importSpec }));
          addsToEach = it;
        }
        const problem = pinned(cx.report(statement, SOME_IMPORTS_ARE_ONLY_TYPES).atTheEnd().data("typeImports", typeImports));
        let problemLives = true;
        try {
          let problem2: Pinned<Report>;
          if (!(cx.base.file.language.isOxlint as boolean)) {
            problemLives = false;
            problem2 = problem;
          } else if ((cx.base.file.language.isOxlint as boolean) && addsToEach) {
            problemLives = false;
            problem2 = problem.helpString("Add type specifier to imported types");
          } else {
            problemLives = false;
            problem2 = problem.helpString("Mark all type-only imports with the type specifier");
          }
          const gone = pinned(
            problem2.fix(fixer => {
              const f = (fixer: File, report: ReportValueImport): Pinned<Vec<Pinned<Fix>>> | null => {
                if (sources === null) {
                  sources = null;
                  sources = sourceImports(imports.all());
                }
                const result = report.import_.spec();
                const sourceImports2 = sources!.lookUp(result);
                if (sourceImports2 === undefined) return null;
                return this.fixToTypeImportDeclaration(fixer, report, sourceImports2);
              };
              return f(fixer, report);
            }),
          );
          gone.drop();
        } finally {
          if (problemLives) problem.drop();
        }
      } else if (!hasAttributes(report.import_)) {
        const gone = pinned(
          cx
            .report(statement, TYPE_OVER_VALUE)
            .atTheEnd()
            .fix(fixer => {
              const f = (fixer: File, report: ReportValueImport): Pinned<Vec<Pinned<Fix>>> | null => {
                if (sources === null) {
                  sources = null;
                  sources = sourceImports(imports.all());
                }
                const result = report.import_.spec();
                const sourceImports2 = sources!.lookUp(result);
                if (sourceImports2 === undefined) return null;
                return this.fixToTypeImportDeclaration(fixer, report, sourceImports2);
              };
              return f(fixer, report);
            }),
        );
        gone.drop();
      }
    }
  }

  static new(options: Lasting<Json[]>): ConsistentTypeImports {
    "use inline";
    const option = optionsObject(options, 0);
    return new ConsistentTypeImports(
      objectBoolOr(option, "disallowTypeAnnotations", true),
      objectStr(option, "fixStyle") === "inline-type-imports",
      objectStr(option, "prefer") !== "no-type-imports",
    );
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new().withStmts([StmtTag.Import]);
    if (this.disallowTypeAnnotations) on = on.withTypes([TypeTag.Import]);
    if (!this.prefersTypeImports) return on.importSpecs();
    // `parserOptions` only matter if there's no program to get the options from.
    let experimentalDecorators: boolean;
    const types = typesTypes(file);
    let emitDecoratorMetadata: boolean;
    if (types !== null) {
      const options = typesCompilerOptions(types);
      experimentalDecorators = options.experimentalDecorators;
      emitDecoratorMetadata = options.emitDecoratorMetadata;
    } else if (types === null && file.language.hasNoForeignConfig) {
      // There's no config file to set these in, and the fix would remove imports that decorator metadata needs.
      experimentalDecorators = true;
      emitDecoratorMetadata = true;
    } else {
      experimentalDecorators = file.language.experimentalDecorators;
      emitDecoratorMetadata = file.language.emitDecoratorMetadata;
    }
    if (experimentalDecorators && emitDecoratorMetadata) on = on.classes().getMembers().params();
    return on.finish();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onStmt(statement: Stmt, cx: Pinned<Cx<ConsistentTypeImports, Pinned<State>>>): void {
    if (!this.prefersTypeImports) {
      const import_ = statement.asImport();
      if (import_ !== null && import_.isTypeOnly()) {
        cx.report(statement, AVOID_IMPORT_TYPE)
          .fix(fixer => fixRemoveTypeSpecifierFromImportDeclaration(fixer, import_))
          .drop();
      }
      return;
    }
    const import_ = statement.asImport();
    if (import_ !== null) cx.state.imports.push(import_);
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<ConsistentTypeImports, Pinned<State>>>): void {
    const span = ty.importSpan();
    if (span !== null) cx.report(span, NO_IMPORT_TYPE_ANNOTATIONS).calledWith(ty).drop();
  }

  onClass(class_: Class, cx: Pinned<Cx<ConsistentTypeImports, Pinned<State>>>): void {
    const iterator = class_.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of class_.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    cx.state.hasDecoratorMetadata ||= found !== null;
  }

  onMember(member: Member, cx: Pinned<Cx<ConsistentTypeImports, Pinned<State>>>): void {
    const iterator = member.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of member.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    cx.state.hasDecoratorMetadata ||= found !== null;
  }

  onParam(param: Param, cx: Pinned<Cx<ConsistentTypeImports, Pinned<State>>>): void {
    const iterator = param.modifiers().iter();
    let found: Expr | null = null;
    for (const modifier of param.modifiers().each(Modifier)) {
      const decorator = modifier.decorator();
      if (decorator === null) continue;
      found = decorator;
      break;
    }
    cx.state.hasDecoratorMetadata ||= found !== null;
  }

  onImportSpec(spec: ImportSpec, cx: Pinned<Cx<ConsistentTypeImports, Pinned<State>>>): void {
    if (spec.isTypeOnly()) {
      cx.report(spec, AVOID_IMPORT_TYPE)
        .fix(fixer => fixRemoveTypeSpecifierFromImportSpecifier(fixer, spec))
        .drop();
    }
  }

  finish(cx: Pinned<Cx<ConsistentTypeImports, Pinned<State>>>): void {
    this.checkImports(cx);
  }
}

const AVOID_IMPORT_TYPE: Message = Message.new("avoidImportType", "Use an `import` instead of an `import type`.");

const NO_IMPORT_TYPE_ANNOTATIONS: Message = Message.new("noImportTypeAnnotations", "`import()` type annotations are forbidden.");

const SOME_IMPORTS_ARE_ONLY_TYPES: Message = Message.new("someImportsAreOnlyTypes", "Imports {{typeImports}} are only used as type.");

const TYPE_OVER_VALUE: Message = Message.new("typeOverValue", "All imports in the declaration are only used as types. Use `import type`.");

export class State implements Value {
  constructor(
    readonly imports: Inline<Pinned<Vec<Import>>>,
    /**
     * True if there's a decorator in a file that has `experimentalDecorators` and `emitDecoratorMetadata` on. A type
     * next to it may then be needed as a value.
     */
    public hasDecoratorMetadata: boolean,
  ) {}

  moved(): State {
    return new State(this.imports.moved(), this.hasDecoratorMetadata);
  }

  static default(): State {
    return new State(new Vec<Import>(), false);
  }
}

/** An `ImportDefaultSpecifier`, an `ImportNamespaceSpecifier` or an `ImportSpecifier`. */
const enum SpecifierKind {
  Default,
  Namespace,
  Named,
}
type Specifier =
  | { readonly kind: SpecifierKind.Default; readonly value: Import }
  | { readonly kind: SpecifierKind.Namespace; readonly value: Import }
  | { readonly kind: SpecifierKind.Named; readonly value: ImportSpec };

function specifierLocal(self: Specifier): Ident | null {
  switch (self.kind) {
    case SpecifierKind.Default:
      return self.value.default();
    case SpecifierKind.Namespace:
      return self.value.namespace();
    case SpecifierKind.Named:
      return self.value.local();
  }
}

/**
 * oxlint doesn't know what JSX compiles to, so it treats `import React` and `import * as React` as values JSX needs,
 * in any kind of file.
 */
function oxlintTreatsAsJsxFactory(file: File, specifier: Specifier): boolean {
  return file.language.isOxlint && specifier.kind !== SpecifierKind.Named && specifierLocal(specifier)?.name.is("React") === true;
}

/** What's known about all the imports from one module. */
class SourceImports implements Value {
  constructor(
    /** The first `import type` with only named imports. */
    public typeOnlyNamedImport: Import | null,
    /** The first value import with only named imports, or else with a default import. */
    public valueImport: Import | null,
    /** The first value import with only named imports. */
    public valueOnlyNamedImport: Import | null,
  ) {}

  moved(): SourceImports {
    return new SourceImports(this.typeOnlyNamedImport, this.valueImport, this.valueOnlyNamedImport);
  }

  become(this: Pinned<SourceImports>, other: SourceImports): void {
    this.typeOnlyNamedImport = other.typeOnlyNamedImport;
    this.valueImport = other.valueImport;
    this.valueOnlyNamedImport = other.valueOnlyNamedImport;
  }

  static default(): SourceImports {
    return new SourceImports(null, null, null);
  }
}

/** `imports` holds all of the file's imports, in source order. */
function sourceImports(imports: Lasting<Import[]>): HashMap<Name, Pinned<SourceImports>, typeof OfNameName, Records<SourceImports>> {
  const sources = pinned(HashMap.default2_2<Name, Pinned<SourceImports>, typeof OfNameName>(OfNameName));
  for (const import_ of imports) {
    const entrySourceImports = sources.getOrInsertWith(import_.spec(), () => SourceImports.default());
    const hasOnlyNamed = import_.default() === null && import_.namespace() === null;
    if (import_.isTypeOnly()) {
      if (hasOnlyNamed) {
        if (entrySourceImports.typeOnlyNamedImport === null) entrySourceImports.typeOnlyNamedImport = import_;
      }
    } else if (entrySourceImports.valueOnlyNamedImport === null && hasOnlyNamed && !import_.named().isEmpty(ImportSpec)) {
      entrySourceImports.valueOnlyNamedImport = import_;
      entrySourceImports.valueImport = import_;
    } else if (import_.default() !== null) {
      if (entrySourceImports.valueImport === null) entrySourceImports.valueImport = import_;
    }
  }
  return sources.moved();
}

/** A value import with some specifiers that are only used as types. */
class ReportValueImport implements Value {
  constructor(
    readonly import_: Import,
    /** At least one, in source order. */
    readonly typeSpecifiers: Pinned<Vec<Specifier>>,
    readonly hasValueOrUnusedSpecifiers: boolean,
  ) {}

  /** `specifier` must belong to this import. */
  isType(specifier: Specifier): boolean {
    const ident = specifierLocal(specifier);
    const key = ident !== null ? ident.span().start : null;
    return !(
      searchBy(this.typeSpecifiers.all(), x => {
        const ident = specifierLocal(x);
        return orderOfOptions(ident !== null ? ident.span().start : null, key, (x, y) => orderOf(x, y));
      }) instanceof ThrownUsize
    );
  }
}

function consistentTypeImportsConcat(parts: Lasting<Bytes[]>): Buf {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  return all.moved();
}

function importKeyword(import_: Import): Span {
  const start = import_.span().start;
  return Span.new(start, (start + ("import".length >>> 0)) >>> 0);
}

/** `node.attributes.length > 0` */
function hasAttributes(import_: Import): boolean {
  const importAttributes = import_.stmt().importAttributes();
  return importAttributes !== null && !importAttributes.entries().isEmpty(Prop);
}

/** oxc's `inAmbientContext`, inside `class`. */
function oxlintIsAmbient(class_: Class): boolean {
  const holds =
    isDeclarationFile(class_.file) ||
    (class_.flags() & FLAGS_AMBIENT) !== 0 ||
    ambientAncestorsHasAmbientTypescriptAncestor(pinned(AncestorMemo.default<true>()), nodeFromDeclClass(class_));
  return holds;
}

/** True if an `import type` would be enough for `reference`. */
function isTypeOnlyUse(reference: Reference): boolean {
  if (!reference.isValue()) return reference.isType();
  // `export { Type }`, `export default Type` and `export = Type` keep the kind of the import.
  if (reference.isType()) return false;
  const child = reference.expr();
  if (child === null) return false;
  let child2 = child;
  const isOxlint = child2.file.language.isOxlint;
  for (;;) {
    const parent = child2.parent();
    switch (parent.kind) {
      case NodeKind.Type:
        // `typeof foo.bar`
        return parent.value.tag() === TypeTag.Typeof;
      case NodeKind.Member: {
        const member = parent.value;
        // `{ [foo.bar]: string }`. For oxlint also `{ [foo.bar](): string }`, and a class member whose key is never
        // evaluated.
        const key = member.key();
        const keyKind = key !== null ? key.kind : null;
        if (!(keyKind !== null && keyKind.kind === KeyKindTag.Computed && keyKind.value.eq2(child2))) return false;
        const memberParent = member.parent();
        const x =
          memberParent.kind === NodeKind.Class
            ? isOxlint && ((member.flags() & (FLAGS_ABSTRACT | FLAGS_AMBIENT)) !== 0 || oxlintIsAmbient(memberParent.value))
            : isOxlint || member.kind() === MemberKind.Property;
        return x;
      }
      case NodeKind.Class: {
        const class_ = parent.value;
        // `declare class A extends foo.bar {}`
        return isOxlint && class_.extends()?.eq2(child2) === true && oxlintIsAmbient(class_);
      }
      case NodeKind.Expr: {
        const parent2 = parent.value;
        const kind = parent2.kind();
        switch (kind.kind) {
          case ExprKindTag.Call: {
            const call = kind.value;
            if (isOxlint && call.callee().eq2(child2)) {
              child2 = parent2;
              break;
            }
            return false;
          }
          case ExprKindTag.Dot:
            if (kind.chain === Chain.No) {
              if (kind.obj.eq2(child2)) {
                child2 = parent2;
                break;
              }
            }
            return false;
          case ExprKindTag.Index:
            if (kind.chain === Chain.No) {
              if (kind.obj.eq2(child2)) {
                child2 = parent2;
                break;
              }
            }
            return false;
          default:
            return false;
        }
        break;
      }
      default:
        return false;
    }
  }
}

/** `import { type Foo }`: removes the `type`. */
function fixRemoveTypeSpecifierFromImportSpecifier(fixer: File, spec: ImportSpec): Pinned<Fix> | null {
  const start = spec.span().start;
  const typeToken = Span.new(start, (start + ("type".length >>> 0)) >>> 0);
  const after = tokensAfter(fixer, typeToken).withComments().next();
  if (after === null) return null;
  return pinned(fixerRemove(fixer, Span.new(start, after.raw.start)));
}

/** `import type Foo`: removes the `type`. */
function fixRemoveTypeSpecifierFromImportDeclaration(fixer: File, import_: Import): Pinned<Fix> | null {
  const typeToken = tokensAfter(fixer, importKeyword(import_)).next();
  if (!(typeToken !== null && typeToken.is("type"))) return null;
  const after = tokensAfter(fixer, typeToken).withComments().next();
  if (after === null) return null;
  return pinned(fixerRemove(fixer, Span.new(typeToken.raw.start, after.raw.start)));
}

/** Turns `import Foo` into `import type Foo`. */
function fixInsertTypeSpecifierForImportDeclaration(
  fixer: File,
  import_: Import,
  isDefaultImport: boolean,
  fixes: Pinned<Vec<Pinned<Fix>>>,
): true | null {
  const importToken = importKeyword(import_);
  fixes.push(pinned(fixerInsertAfter(fixer, importToken, " type")));
  if (isDefaultImport) {
    const source = import_.stmt().moduleSpecifierSpan();
    if (source === null) return null;
    // `import Foo, {} from 'foo'`
    const iterator = pinned(tokensBetween2(fixer, importToken, source));
    let opening: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isOpeningBraceToken(next)) {
        opening = next;
        break;
      }
    }
    if (opening !== null) {
      const iterator = pinned(tokensBefore(fixer, opening));
      let token: TokensToken | null = null;
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        if (isCommaToken(next)) {
          token = next;
          break;
        }
      }
      if (token === null) return null;
      const iterator2 = pinned(tokensBetween(fixer, opening, source));
      let closing: TokensToken | null = null;
      for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
        if (isClosingBraceToken(next)) {
          closing = next;
          break;
        }
      }
      if (closing === null) return null;
      fixes.push(pinned(fixerRemove(fixer, Span.new(token.raw.start, closing.raw.end))));
      const default_: Specifier | null = import_.default() !== null ? { kind: SpecifierKind.Default, value: import_ } : null;
      const namespace: Specifier | null = import_.namespace() !== null ? { kind: SpecifierKind.Namespace, value: import_ } : null;
      const all: Lasting<Specifier[]> = default_ !== null ? [default_] : [];
      const specifiers: Lasting<Specifier[]> = namespace !== null ? [namespace] : [];
      const named: Pinned<Iter<ImportSpec>> = import_.named().iter();
      let count = 0;
      for (const item of all) count++;
      for (const specifier of specifiers) count++;
      while (named.next(ImportSpec) !== null) count++;
      if (count > 1) {
        const specifiersText = slice(fixer, Span.new(token.raw.end, closing.raw.end));
        const text = pinned(
          consistentTypeImportsConcat([letters("\nimport type"), specifiersText, letters(" from "), slice(fixer, source), letters(";")]),
        );
        fixes.push(fixerInsertAfter(fixer, import_.stmt(), text));
      }
    }
  }
  // Not `import type { type T }`.
  for (const spec of import_.named().each(ImportSpec)) {
    if (spec.isTypeOnly()) {
      const fixRemoveTypeSpecifier = fixRemoveTypeSpecifierFromImportSpecifier(fixer, spec);
      if (fixRemoveTypeSpecifier === null) return null;
      fixes.push(fixRemoveTypeSpecifier);
    }
  }
  return true;
}

/**
 * Returns the range to remove in order to remove the specifiers from `first` to `last`, and the range of the text to
 * put between braces to import them.
 */
function getNamedSpecifierRanges(file: File, first: ImportSpec, last: ImportSpec): [Span, Span] | null {
  const all = first.import().named();
  const before = tokensBefore2(file, first).next();
  if (before === null) return null;
  const after = tokensAfter(file, last).next();
  if (after === null) return null;
  const removeStart = isCommaToken(before) ? before.raw.start : before.raw.end;
  const isFirstOrLast = all.first(ImportSpec)?.eq(first) === true || all.last(ImportSpec)?.eq(last) === true;
  const removeEnd = isFirstOrLast && isCommaToken(after) ? after.raw.end : last.span().end;
  return [Span.new(removeStart, removeEnd), Span.new(before.raw.end, after.raw.start)];
}

/**
 * Returns the fixes that remove `subset`, which is in source order, from `import`'s named specifiers, and the text to
 * put between braces to import them.
 */
function getFixesNamedSpecifiers(
  fixer: File,
  import_: Import,
  subset: Lasting<ImportSpec[]>,
): [Pinned<Vec<Pinned<Fix>>>, Pinned<Buf>] | null {
  const all = import_.named();
  const removals = pinned(new Vec<Pinned<Fix>>());
  const texts = pinned(new Vec<Bytes>());
  if (all.isEmpty(ImportSpec)) return [removals, new Buf()];
  if (subset.length === all.getLen(ImportSpec)) {
    // `import Foo, { Type1, Type2 } from 'foo'`: from the comma to the closing brace.
    const source = import_.stmt().moduleSpecifierSpan();
    if (source === null) return null;
    if (subset.length === 0) return null;
    const iterator = pinned(tokensBefore2(fixer, subset[0]));
    let opening: TokensToken | null = null;
    for (let next = iterator.next(); next !== null; next = iterator.next()) {
      if (isOpeningBraceToken(next)) {
        opening = next;
        break;
      }
    }
    if (opening === null) return null;
    const iterator2 = pinned(tokensBefore(fixer, opening));
    let token: TokensToken | null = null;
    for (let next = iterator2.next(); next !== null; next = iterator2.next()) {
      if (isCommaToken(next)) {
        token = next;
        break;
      }
    }
    if (token === null) return null;
    const iterator3 = pinned(tokensBetween(fixer, opening, source));
    let closing: TokensToken | null = null;
    for (let next = iterator3.next(); next !== null; next = iterator3.next()) {
      if (isClosingBraceToken(next)) {
        closing = next;
        break;
      }
    }
    if (closing === null) return null;
    removals.push(pinned(fixerRemove(fixer, Span.new(token.raw.start, closing.raw.end))));
    texts.push(slice(fixer, Span.new(opening.raw.end, closing.raw.start)));
  } else {
    // Each run of adjacent specifiers.
    const groups = pinned(new Vec<[ImportSpec, ImportSpec]>());
    let group: [ImportSpec, ImportSpec] | null = null;
    let subset2 = subset;
    for (const spec of all.each(ImportSpec)) {
      const left = subset2;
      let importSpec: ImportSpec | null;
      if (left.length > 0 && left[0].eq(spec)) {
        subset2 = subarray(left, 1);
        importSpec = left[0];
      } else {
        importSpec = null;
      }
      if (importSpec !== null) {
        group = [group !== null ? group[0] : spec, spec];
      } else {
        const old = group;
        group = null;
        if (old !== null) groups.push(old);
      }
    }
    if (group !== null) groups.push(group);
    const importSpecs = groups.all();
    for (const [first, last] of importSpecs) {
      const namedSpecifierRanges = getNamedSpecifierRanges(fixer, first, last);
      if (namedSpecifierRanges === null) return null;
      const [remove, text] = namedSpecifierRanges;
      removals.push(pinned(fixerRemove(fixer, remove)));
      texts.push(slice(fixer, text));
    }
  }
  const buf = pinned(new Buf());
  let isFirst = true;
  for (const text of texts.all()) {
    if (!isFirst) buf.push(ch(","));
    isFirst = false;
    buf.add(text);
  }
  return [removals, buf];
}

/** Turns `import type { Already } from 'foo'` into `import type { Already, Type1, Type2 } from 'foo'`. */
function fixInsertNamedSpecifiersInNamedSpecifierList(fixer: File, target: Import, insertText: Bytes): Pinned<Fix> | null {
  const source = target.stmt().moduleSpecifierSpan();
  if (source === null) return null;
  const iterator = pinned(tokensBetween2(fixer, importKeyword(target), source));
  let closing: TokensToken | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    if (isClosingBraceToken(next)) {
      closing = next;
      break;
    }
  }
  if (closing === null) return null;
  const before = tokensBefore(fixer, closing).next();
  if (before === null) return null;
  const separator = isCommaToken(before) || isOpeningBraceToken(before) ? NOTHING : letters(",");
  return fixerInsertBefore<TokensToken, Pinned<Buf>>(fixer, closing, consistentTypeImportsConcat([separator, insertText]));
}

/** Turns `import A, { B }` into `import A, { type B }`. */
function fixInlineTypeImportDeclaration(
  fixer: File,
  report: ReportValueImport,
  sourceImports: Pinned<SourceImports>,
  fixes: Pinned<Vec<Pinned<Fix>>>,
): void {
  const valueImport = sourceImports.valueImport;
  if (valueImport === null) return;
  if (sourceImports.valueOnlyNamedImport === null && valueImport.named().isEmpty(ImportSpec)) return;
  for (const spec of report.import_.named().each(ImportSpec)) {
    if (report.isType({ kind: SpecifierKind.Named, value: spec }))
      fixes.push(fixerReplace2<ImportSpec, Pinned<Buf>>(fixer, spec, consistentTypeImportsConcat([letters("type "), spec.text()])));
  }
}
