"use on demand";
"use among threads";
import { pinned } from "../../../../rust/vec.ts";
import type { ExportSpec } from "../../ast/decl.ts";
import { ExprKindTag } from "../../ast/expr.ts";
import { StmtTag } from "../../ast/stmt.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import {
  Config,
  Initializers,
  definitionNameEnd,
  endOfDefinition,
  firstUse,
  isClassRefInClassDecorator,
  isNamedExport,
  startsAfter,
} from "../../eslint/rules/no-use-before-define.ts";
import { global } from "../../linter/globals/index.ts";
import { Kind, Message, Meta, On } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationKind,
  DeclarationTag,
  Reference,
  ScopeKind,
  type SemanticSymbol,
  declarationKind_586,
  declarationNameSpan,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import type { Span } from "../../span.ts";
import { isNamespaceOfTypes } from "../../utils/oxlint.ts";
import { referenceContainsTypeQuery } from "../../utils/ts-scope/reference-contains-type-query.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { FLAGS_ABSTRACT, FLAGS_AMBIENT } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow the use of variables before they are defined. */
export class NoUseBeforeDefine implements Value {
  constructor(readonly config: Config) {}

  static get META(): Pinned<Meta> {
    return Meta.typescript("no-use-before-define", Kind.Problem).withExtendsBaseRule("no-use-before-define");
  }

  static get ON(): Pinned<On> {
    return On.new().symbols().exportSpecs().finish();
  }

  /** typescript-eslint's `isForbidden`. */
  isForbidden(variable: SemanticSymbol, kind: DeclarationKind, reference: Reference): boolean {
    const config = this.config;
    if (
      config.ignoreTypeReferences &&
      ((reference.isType() && !oxlintTreatsAsValue(variable, reference)) ||
        referenceContainsTypeQuery(reference) ||
        (variable.file.language.isOxlint && oxlintIsInTypeMemberKey(reference)))
    )
      return false;
    if (kind === DeclarationKind.FunctionName) return config.functions;
    // oxc has no scope for the initializer of a field.
    const isOxlint = variable.file.language.isOxlint;
    const scope = variable.scope();
    let found = scope.variableScope();
    while (isOxlint && found.kind() === ScopeKind.ClassFieldInitializer) {
      const parent = found.parent();
      if (parent === null) break;
      found = parent.variableScope();
    }
    const referenceScope = reference.scope();
    let variableScope = referenceScope.variableScope();
    while (isOxlint && variableScope.kind() === ScopeKind.ClassFieldInitializer) {
      const parent = variableScope.parent();
      if (parent === null) break;
      variableScope = parent.variableScope();
    }
    const isOuter = !found.eq2(variableScope);
    switch (kind) {
      case DeclarationKind.ClassName:
        if (isOuter) return config.classes;
        break;
      case DeclarationKind.Variable:
        if (isOuter) return config.variables;
        break;
      case DeclarationKind.TsEnumName:
        if (isOuter) return config.enums;
        break;
      case DeclarationKind.Type:
        return config.typedefs;
    }
    return true;
  }

  check(variable: SemanticSymbol, cx: Pinned<Cx<NoUseBeforeDefine, Pinned<State>>>): void {
    const first = firstUse(variable);
    const file = variable.file;
    const variable2 = variable.variable();
    const all: Lasting<Decl[]> = variable2 !== null ? variables(file).declarationsOf(variable2) : [];
    const variableFile = variable.file;
    const variable3 = variable.variable();
    const decls: Lasting<Decl[]> = variable3 !== null ? variables(variableFile).declarationsOf(variable3) : [];
    let definition: Declaration | null = null;
    for (const decl of decls) {
      definition = newDeclaration(variableFile, decl);
      break;
    }
    if (!(first !== null && definition !== null)) return;
    // Only a value reference is checked for being inside an initializer.
    let end: u32 | null;
    let isType: boolean;
    if (definition.kind === DeclarationTag.TypeParam) {
      end = definition.value.getName().start;
      isType = true;
    } else {
      end = endOfDefinition(definition);
      isType = false;
    }
    const end2 = end;
    const isType2 = isType;
    const isDefined = (it: Reference): boolean => (startsAfter(it, end2) && !(isType2 && it.isValue())) || it.isInit() || it.isJsxPragma();
    let holds: boolean = end2 === null || first <= end2;
    if (!holds) {
      holds = isType2;
      if (holds) {
        const ofVariable = referenceList(variable.file).ofVariable(variable.index);
        const list = referenceList(variable.file).all.all();
        holds = !ofVariable.every(x => isDefined(new Reference(variable.file, list[x])));
      }
    }
    if (holds) this.checkReferences(variable, definition, isDefined, cx);
  }

  /** `isDefined` returns true if a reference is obviously after the definition. */
  checkReferences(
    variable: SemanticSymbol,
    definition: Declaration,
    isDefined: (a: Reference) => boolean,
    cx: Pinned<Cx<NoUseBeforeDefine, Pinned<State>>>,
  ): void {
    "use noinline";
    const all = referenceList(variable.file).ofVariable(variable.index);
    const list = referenceList(variable.file).all.all();
    const kind = declarationKind_586(definition);
    const definitionEnd = definitionNameEnd(definition);
    if (!(kind !== null && definitionEnd !== null)) return;
    const declared = cx.state.initializers.declared(definition);
    for (const item of all) {
      const reference = new Reference(variable.file, list[item]);
      // The `React` reference that JSX implies has the declaration as its identifier.
      if (isDefined(reference)) continue;
      const identifier = reference.span();
      const isDefinedBeforeUse =
        definitionEnd <= identifier.end &&
        !(
          reference.isValue() &&
          variable.scope().eq2(reference.scope()) &&
          declared !== null &&
          cx.state.initializers.has(declared, reference)
        );
      if (isDefinedBeforeUse) continue;
      // oxlint makes no further checks on an allowed `export { a }`.
      if (cx.base.file.language.isOxlint && this.config.allowNamedExports && isNamedExport(reference)) continue;
      if (
        (!this.config.allowNamedExports && isNamedExport(reference)) ||
        (this.isForbidden(variable, kind, reference) &&
          !isClassRefInClassDecorator(definition, identifier) &&
          reference.scope().kind() !== ScopeKind.FunctionType)
      ) {
        noUseBeforeDefineReport(reference, reference.span(), cx);
        // For oxlint the closing tag's name is a reference too.
        if (cx.base.file.language.isOxlint) {
          const closing = nameInClosingTag(reference);
          if (closing !== null && closing.end < definitionEnd) noUseBeforeDefineReport(reference, closing, cx);
        }
      }
    }
  }

  /** Checks `export { a }` where nothing declares `a`. */
  checkUnresolvedExports(cx: Pinned<Cx<NoUseBeforeDefine, Pinned<State>>>): void {
    if (!cx.state.hasExportSpecs) return;
    const all = referenceList(cx.base.file).unresolved();
    const list = referenceList(cx.base.file).all.all();
    for (const item of all) {
      const reference = new Reference(cx.base.file, list[item]);
      if (isNamedExport(reference) && global(cx.base.file, reference.getName().bytes()) === null)
        noUseBeforeDefineReport(reference, reference.span(), cx);
    }
  }

  static new(options: Lasting<Json[]>): NoUseBeforeDefine {
    return new NoUseBeforeDefine(Config.new(options));
  }

  narrow(given: File): On {
    let on: Pinned<On> = On.new().symbols();
    if (!this.config.allowNamedExports) on = on.exportSpecs().finish();
    return on.copy();
  }

  start(given: File): Pinned<State> | null {
    return State.default();
  }

  onExportSpec(given: ExportSpec, cx: Pinned<Cx<NoUseBeforeDefine, Pinned<State>>>): void {
    cx.state.hasExportSpecs = true;
  }

  onSymbol(variable: SemanticSymbol, cx: Pinned<Cx<NoUseBeforeDefine, Pinned<State>>>): void {
    this.check(variable, cx);
  }

  finish(cx: Pinned<Cx<NoUseBeforeDefine, Pinned<State>>>): void {
    this.checkUnresolvedExports(cx);
  }
}

const NO_USE_BEFORE_DEFINE: Message = Message.new("noUseBeforeDefine", "'{{name}}' was used before it was defined.");

export class State implements Value {
  constructor(
    /** True if the file has an `export { a }`. */
    public hasExportSpecs: boolean,
    readonly initializers: Inline<Pinned<Initializers>>,
  ) {}

  moved(): State {
    return new State(this.hasExportSpecs, this.initializers.moved());
  }

  static default(): State {
    return new State(false, Initializers.default());
  }
}

function noUseBeforeDefineReport(reference: Reference, at: Span, cx: Pinned<Cx<NoUseBeforeDefine, Pinned<State>>>): void {
  const identifier = reference.expr();
  const report =
    identifier !== null ? pinned(cx.report(at, NO_USE_BEFORE_DEFINE).calledWith(identifier)) : pinned(cx.report(at, NO_USE_BEFORE_DEFINE));
  const gone = pinned(
    report.data("name", reference.getName()).labelsWith(labels => {
      const referenceSymbol = reference.symbol();
      let span: Span | null;
      if (referenceSymbol !== null) {
        const f = (it: SemanticSymbol): Span | null => {
          const file = it.file;
          const variable = it.variable();
          const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
          const file2 = it.file;
          const variable2 = it.variable();
          const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
          let semanticDeclaration: Declaration | null = null;
          for (const decl of decls) {
            semanticDeclaration = newDeclaration(file2, decl);
            break;
          }
          if (semanticDeclaration === null) return null;
          return declarationNameSpan(semanticDeclaration);
        };
        span = f(referenceSymbol);
      } else {
        span = null;
      }
      if (span !== null) {
        labels.push(span, "defined here");
        return;
      }
    }),
  );
  gone.drop();
}

/**
 * For oxlint the computed key of a type-only member is a type reference: `{ [a]: 1 }` as a type or in an interface,
 * `declare [a]: 1` and `abstract [a]: 1` in a class.
 */
function oxlintIsInTypeMemberKey(reference: Reference): boolean {
  const e = reference.expr();
  if (e === null) return false;
  let e2 = e;
  for (;;) {
    const parent = e2.parent();
    if (parent.kind === NodeKind.Expr) {
      const parent2 = parent.value;
      const kind = parent2.kind();
      if (kind.kind === ExprKindTag.Dot && kind.obj.eq2(e2)) {
        e2 = parent2;
        continue;
      }
    }
    if (parent.kind === NodeKind.Member) {
      const member = parent.value;
      return member.isSignature() || (member.flags() & (FLAGS_ABSTRACT | FLAGS_AMBIENT)) !== 0;
    }
    return false;
  }
}

/**
 * For a reference that's the name in a JSX opening tag, or the first part of it, returns the same name in the closing
 * tag.
 */
function nameInClosingTag(reference: Reference): Span | null {
  const expr = reference.expr();
  if (expr === null) return null;
  let tag = expr;
  for (;;) {
    const tagParent = tag.parent();
    if (tagParent.kind !== NodeKind.Expr) break;
    const parent = tagParent.value;
    const kind = parent.kind();
    if (!(kind.kind === ExprKindTag.Dot && kind.obj.eq2(tag))) break;
    tag = parent;
  }
  const parent = tag.parent();
  if (parent.kind !== NodeKind.Expr) return null;
  const element = parent.value;
  const kind = element.kind();
  if (kind.kind !== ExprKindTag.Jsx) return null;
  const jsx = kind.value;
  const closeTag = jsx.closeTag();
  const expr2 = closeTag !== null ? (jsx.tag()?.eq2(tag) === true ? closeTag : null) : null;
  if (expr2 === null) return null;
  let first = expr2;
  for (;;) {
    const kind = first.kind();
    if (kind.kind !== ExprKindTag.Dot) break;
    first = kind.obj;
  }
  // With typescript-eslint's parser it's already a separate reference.
  return first.reference() === null ? first.span() : null;
}

/**
 * True for the `a` in `export default a` and `export = a`, which can be a type. oxc treats it as a value, along with
 * whatever the name resolves to.
 */
function oxlintTreatsAsValue(variable: SemanticSymbol, reference: Reference): boolean {
  let isOxlint = variable.file.language.isOxlint;
  if (isOxlint) {
    const expr = reference.expr();
    const node = expr !== null ? expr.parent() : null;
    done: {
      if (node !== null && node.kind === NodeKind.Stmt) {
        const tag = node.value.tag();
        if (tag === StmtTag.ExportDefault || tag === StmtTag.ExportAssign) {
          isOxlint = true;
          break done;
        }
      }
      isOxlint = false;
    }
  }
  return isOxlint && variable.isValueVariable() && !isNamespaceOfTypes(variable);
}
