"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import type { Bytes } from "../../../../rust/bytes.ts";
import { Pulled, Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { OfSemanticScopeAndNameName } from "../../../common/manuals.ts";
import {
  type Class,
  type EnumMember,
  type ExportSpec,
  type Func,
  type Import,
  ImportEqualsTargetKind,
  ImportSpec,
  type Key,
  KeyKindTag,
  type Member,
  type Module,
  ModuleNameKind,
  Prop,
  type TypeParam,
} from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { body, ident } from "../../ast/index.ts";
import { type Ident, type Name as AstNameName, OfNameName } from "../../ast/name.ts";
import {
  nodeFile,
  nodeFromDeclClass,
  nodeFromDeclEnumMember,
  nodeFromDeclExportSpec,
  nodeFromDeclFunc,
  nodeFromDeclMember,
  nodeFromDeclProp,
  nodeFromDeclTypeParam,
  nodeFromPatPat,
} from "../../ast/node.ts";
import { type Pat, PatTag } from "../../ast/pat.ts";
import { Stmt, StmtKindTag, StmtTag } from "../../ast/stmt.ts";
import { type ImportAttributes, TypeKindTag, type TypeNode, TypeTag } from "../../ast/ty.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { type ExportMap, ExportMaps, GotKind, PARSE_ERRORS } from "../import-export-map.ts";
import { Kind, Message, Meta, NODE_TAGS_PAT_PROP, NODE_TAGS_TUPLE_ELEM, On, Plugin, nodeTagsUnion } from "../../rule.ts";
import type { File } from "../../runner.ts";
import { Reference, type Scope, ScopeKind, nodeScope, referenceList } from "../../semantic/index.ts";
import { fileNameOf } from "../../source.ts";
import type { Span } from "../../span.ts";
import { estreeSpan, estreeTypeName } from "../../utils/estree-compat.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import "../../../model/rustc-hash.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { ExprTag, type Name as SemaHirName } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Forbid imported names marked with `@deprecated` documentation tag. */
export class NoDeprecated implements Value {
  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Import, "no-deprecated", Kind.Suggestion).getNeedsModules();
  }

  static get ON(): Pinned<On> {
    return NO_DEPRECATED_ON;
  }

  static new(given: Lasting<Json[]>): NoDeprecated {
    return new NoDeprecated();
  }

  start(file: File): Pinned<State> | null {
    if (!file.hasStmts([StmtTag.Import])) return null;
    const exportMaps = ExportMaps.of(file);
    if (exportMaps === null) return null;
    const state = pinned(
      new State(
        exportMaps.moved(),
        /* deprecated */ HashMap.default2(OfNameName),
        /* namespaces */ HashMap.default2(OfNameName),
        new Vec<[Span, Found]>(),
        /* firstReferences */ null,
      ),
    );
    for (const stmt of body(file).each(Stmt)) {
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Import) {
        const import_ = kind.value;
        state.checkSpecifiers(import_);
      }
    }
    return state.found.length !== 0 || state.namespaces.rows.keys.length !== 0 ? state : null;
  }

  onExpr(e: Expr, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const node: Node = { kind: NodeKind.Expr, value: e };
    const kind = e.kind();
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        if (cx.state.deprecated.has(name) && !e.isJsxTagName()) {
          const parent = e.parent();
          let holds: boolean;
          if (parent.kind === NodeKind.Expr) {
            const parent2 = parent.value;
            // The `b` in `a[b]` is a property, and the one in `import(b)` is inside an import.
            const kind = parent2.kind();
            if (kind.kind === ExprKindTag.Index) holds = kind.index.eq2(e);
            else if (kind.kind === ExprKindTag.ImportCall) holds = true;
            else holds = false;
          } else {
            holds = false;
          }
          if (!holds) {
            checkIdentifier(name, e.span(), node, cx);
            return;
          }
        }
        return;
      }
      case ExprKindTag.Dot: {
        const name = kind.name;
        if (e.isInTypeQuery()) {
          // The right side of a `TSQualifiedName`.
          checkIdent(name, node, cx);
          return;
        }
        const object = kind.obj.asIdent();
        if (object !== null) {
          if (cx.state.namespaces.has(object) && !e.isJsxTagName()) {
            const iterator: Pinned<Successors<Expr>> = new Successors<Expr>(e, it => {
              const parent = it.parent();
              if (parent.kind === NodeKind.Expr) {
                const parent2 = parent.value;
                if (!it.isChainRoot()) return parent2;
              }
              return null;
            });
            checkMemberExpression(
              object,
              node,
              new Pulled<Ident>(
                [],
                (function* (): Generator<Ident> {
                  for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
                    const kind = it.kind();
                    const ident = kind.kind === ExprKindTag.Dot ? kind.name : null;
                    if (ident === null) break;
                    yield ident;
                  }
                })(),
              ),
              cx,
            );
            return;
          }
        }
        return;
      }
      case ExprKindTag.ImportMeta:
      case ExprKindTag.NewTarget: {
        const name = e.tag() === ExprTag.ImportMeta ? "meta" : "target";
        const metaPropertySpans = e.metaPropertySpans();
        if (metaPropertySpans !== null) {
          const property = metaPropertySpans[1];
          checkIdentifier(fileNameOf(cx.base.file, name), property, node, cx);
          return;
        }
        return;
      }
      default:
        return;
    }
  }

  onStmt(stmt: Stmt, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const node: Node = { kind: NodeKind.Stmt, value: stmt };
    const kind = stmt.kind();
    switch (kind.kind) {
      case StmtKindTag.Interface:
        checkIdent(kind.value.getName(), node, cx);
        return;
      case StmtKindTag.TypeAlias:
        checkIdent(kind.value.getName(), node, cx);
        return;
      case StmtKindTag.Enum:
        checkIdent(kind.value.getName(), node, cx);
        return;
      case StmtKindTag.Module: {
        // The `B` in `namespace A.B` isn't a statement by itself.
        const iterator: Pinned<Successors<Module>> = new Successors<Module>(kind.value, it => it.nested());
        for (let it = iterator.iteratorNext(); it !== null; it = iterator.iteratorNext()) {
          const name = it.getName();
          switch (name.kind) {
            case ModuleNameKind.Ident: {
              const name2 = name.value;
              checkIdent(name2, node, cx);
              break;
            }
            case ModuleNameKind.Global:
              checkIdentifier(fileNameOf(cx.base.file, "global"), it.nameSpan(), node, cx);
              break;
            case ModuleNameKind.String:
              break;
          }
        }
        return;
      }
      case StmtKindTag.Break:
      case StmtKindTag.Continue:
      case StmtKindTag.Labeled:
        checkIdent(stmt.label(), node, cx);
        return;
      case StmtKindTag.ImportEquals: {
        const it = kind.value;
        checkIdent(it.getName(), node, cx);
        const target = it.target();
        if (target.kind === ImportEqualsTargetKind.Entity) {
          const name = target.value;
          const file = name.file;
          const [from, to]: [usize, usize] = name.names.range();
          const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
          for (const name of names) {
            const part = ident(file, name.text, name.pos());
            checkIdent(part, node, cx);
          }
          return;
        }
        return;
      }
      case StmtKindTag.ExportStar: {
        const alias = kind.alias;
        checkIdent(alias, node, cx);
        return;
      }
      case StmtKindTag.ExportAsNamespace:
        checkIdent(stmt.namespaceExportName(), node, cx);
        return;
      default:
        return;
    }
  }

  onTy(ty: TypeNode, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const node: Node = { kind: NodeKind.Type, value: ty };
    const kind = ty.kind();
    if (kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Import) {
      const name = kind.name;
      const file = name.file;
      const [from, to]: [usize, usize] = name.names.range();
      const names: Lasting<SemaHirName[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
      let parts: Lasting<Ident[]> = mappedList<SemaHirName, Ident>(names, item => ident(file, item.text, item.pos())).all();
      // An interface's `extends a.b` and a class's `implements a.b` are member expressions.
      if (name.len() > 1 && ty.tag() === TypeTag.Ref && estreeTypeName(node) !== "TSTypeReference") {
        const left = parts;
        if (left.length > 0) parts = subarray(left, 1);
        if (left.length > 0) {
          const object = left[0];
          checkIdent(object, node, cx);
          checkMemberExpression(
            object.name,
            node,
            new Pulled<Ident>(
              [],
              (function* (): Generator<Ident> {
                for (;;) {
                  const left = parts;
                  if (left.length === 0) break;
                  parts = subarray(left, 1);
                  yield left[0];
                }
              })(),
            ),
            cx,
          );
          return;
        }
      }
      for (const part of parts) checkIdent(part, node, cx);
      // In `import("a", { with: { b: "c" } })` they're an object's properties.
      const importAttributes = ty.importAttributes();
      const importAttributess: Lasting<ImportAttributes[]> = importAttributes !== null ? [importAttributes] : [];
      for (const part of importAttributess) {
        for (const attribute of part.entries().each(Prop)) checkKey(attribute.key(), node, cx);
      }
      return;
    }
    if (kind.kind === TypeKindTag.Predicate) checkIdent(ty.predicateParam(), node, cx);
  }

  onPat(pat: Pat, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const name = pat.asIdent();
    if (name !== null) {
      if (cx.state.deprecated.has(name)) {
        checkIdentifier(name, estreeSpan(nodeFromPatPat(pat)), nodeFromPatPat(pat), cx);
      }
    }
  }

  onFunc(func: Func, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    "use inline";
    checkIdent(func.getName(), nodeFromDeclFunc(func), cx);
  }

  onClass(class_: Class, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    checkIdent(class_.getName(), nodeFromDeclClass(class_), cx);
  }

  onMember(member: Member, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    checkKey(member.key(), nodeFromDeclMember(member), cx);
    checkIdent(member.constructorKeyword(), nodeFromDeclMember(member), cx);
  }

  onProp(prop: Prop, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    if (!prop.isJsxAttribute()) checkKey(prop.key(), nodeFromDeclProp(prop), cx);
  }

  onTypeParam(param: TypeParam, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    checkIdent(param.getName(), nodeFromDeclTypeParam(param), cx);
  }

  onEnumMember(member: EnumMember, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    "use inline";
    checkKey(member.key(), nodeFromDeclEnumMember(member), cx);
  }

  onExportSpec(specifier: ExportSpec, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    checkIdent(specifier.local(), nodeFromDeclExportSpec(specifier), cx);
    checkIdent(specifier.exported(), nodeFromDeclExportSpec(specifier), cx);
  }

  onNode(node: Node, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    if (node.kind === NodeKind.PatProp) {
      const prop = node.value;
      checkKey(prop.key(), node, cx);
      return;
    }
    if (node.kind === NodeKind.TupleElem) {
      const element = node.value;
      checkIdent(element.getName(), node, cx);
    }
  }

  finish(cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
    const all = cx.state.found.taken().all();
    for (const [at, found] of all) {
      if (found.kind === FoundKind.Deprecated) {
        const deprecation = found.value;
        report(at, deprecation, cx);
      } else {
        const { first: imports, second: source } = found;
        cx.report(at, PARSE_ERRORS).data("source", source).data<Pinned<Buf>>("errors", imports.errorsText()).drop();
      }
    }
  }
}

const DEPRECATED: Message = Message.new("", "Deprecated: {{description}}");

const DEPRECATED_WITHOUT_DESCRIPTION: Message = Message.new("", "Deprecated.");

/** A report from `checkSpecifiers`. */
const enum FoundKind {
  Deprecated,
  /** `reportErrors`: the module that has the errors, and `source.value`. */
  Errors,
}
type Found =
  | { readonly kind: FoundKind.Deprecated; readonly value: Bytes | null }
  | { readonly kind: FoundKind.Errors; readonly first: ExportMap; readonly second: AstNameName };

export class State implements Value {
  constructor(
    readonly maps: Inline<Pinned<ExportMaps>>,
    readonly deprecated: Inline<Pinned<HashMap<AstNameName, Bytes | null, typeof OfNameName>>>,
    readonly namespaces: Inline<Pinned<HashMap<AstNameName, ExportMap, typeof OfNameName>>>,
    readonly found: Inline<Pinned<Vec<[Span, Found]>>>,
    /** True if the first reference to a name in a scope resolves to a module-level variable. Built lazily. */
    public firstReferences: Pinned<HashMap<[Scope, AstNameName], boolean, typeof OfSemanticScopeAndNameName>> | null,
  ) {}

  moved(): State {
    return new State(this.maps.moved(), this.deprecated.moved(), this.namespaces.moved(), this.found.moved(), this.firstReferences);
  }

  checkSpecifiers(this: Pinned<State>, import_: Import): void {
    const imports = this.maps.get(import_.spec().bytes());
    if (imports === null) return;
    const deprecation = this.maps.moduleDeprecation(imports);
    if (deprecation !== undefined) this.found.push([import_.span(), { kind: FoundKind.Deprecated, value: deprecation }]);
    if (imports.hasErrors()) {
      const source = import_.specSpan() ?? import_.span();
      this.found.push([source, { kind: FoundKind.Errors, first: imports, second: import_.spec() }]);
      return;
    }
    const local = import_.default();
    if (local !== null) this.checkSpecifier(imports, letters("default"), local, local.span());
    const local2 = import_.namespace();
    if (local2 !== null && this.maps.size(imports) > 0) this.namespaces.insert(local2.name, imports);
    for (const specifier of import_.named().each(ImportSpec)) {
      // A quoted name has no `name`.
      if (!specifier.imported().isString()) this.checkSpecifier(imports, specifier.imported().bytes(), specifier.local(), specifier.span());
    }
  }

  checkSpecifier(this: Pinned<State>, imports: ExportMap, imported: Bytes, local: Ident, at: Span): void {
    const export2 = this.maps.getExport(imports, imported);
    if (export2.kind !== GotKind.Meta) return;
    const exported = export2.value;
    const namespace = this.maps.namespaceOf(exported);
    if (namespace !== null) this.namespaces.insert(local.name, namespace);
    const deprecation = this.maps.deprecation(exported);
    if (deprecation !== undefined) {
      this.found.push([at, { kind: FoundKind.Deprecated, value: deprecation }]);
      this.deprecated.insert_2(local.name, deprecation);
    }
  }

  /** upstream's `declaredScope(context, name, node) === 'module'` */
  isDeclaredInModule(this: Pinned<State>, name: AstNameName, node: Node): boolean {
    const { deprecated, namespaces } = this;
    if (this.firstReferences === null) {
      const firstReferences = pinned(
        HashMap.default2<[Scope, AstNameName], boolean, typeof OfSemanticScopeAndNameName>(OfSemanticScopeAndNameName),
      );
      const all = referenceList(nodeFile(node)).withInCreationOrder(nodeFile(node));
      const list = referenceList(nodeFile(node)).all.all();
      const end = list.length;
      for (let i = 0; i < end; i++) {
        const reference = new Reference(nodeFile(node), list[i < all.length ? all[i] : i]);
        const name = reference.getName();
        let eq2: boolean = deprecated.has(name);
        if (!eq2) {
          eq2 = namespaces.has(name);
        }
        if (eq2) {
          firstReferences.findOrInsertWith([reference.scope(), name], () => {
            const variable = reference.variable();

            return variable !== null && variable.scope().kind() === ScopeKind.Module;
          });
        }
      }
      this.firstReferences = firstReferences;
    }
    const firstReferences = this.firstReferences;
    const k = nodeScope(node);
    const x = firstReferences.lookUp([k, name]);
    return x !== undefined && x === true;
  }
}

/** Everything that's an ESTree `Identifier`, or contains one that isn't a node here. */
export const NO_DEPRECATED_ON: Pinned<On> = On.new()
  .withExprs([ExprTag.Ident, ExprTag.Dot, ExprTag.ImportMeta, ExprTag.NewTarget])
  .withStmts([
    StmtTag.Interface,
    StmtTag.TypeAlias,
    StmtTag.Enum,
    StmtTag.Module,
    StmtTag.Break,
    StmtTag.Continue,
    StmtTag.Labeled,
    StmtTag.ImportEquals,
    StmtTag.ExportStar,
    StmtTag.ExportAsNamespace,
  ])
  .withTypes([TypeTag.Ref, TypeTag.Import, TypeTag.Predicate])
  .withPats([PatTag.Ident])
  .funcs()
  .classes()
  .getMembers()
  .props()
  .typeParams()
  .enumMembers()
  .exportSpecs()
  .withNodes(nodeTagsUnion(NODE_TAGS_PAT_PROP, NODE_TAGS_TUPLE_ELEM))
  .finish();

/** upstream's `message` */
function report(at: Span, deprecation: Bytes | null, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
  if (deprecation !== null && deprecation.length !== 0) cx.report(at, DEPRECATED).data("description", deprecation).drop();
  else cx.report(at, DEPRECATED_WITHOUT_DESCRIPTION).drop();
}

/**
 * upstream's `Identifier` listener, for an identifier in `parent` that's neither a member expression's property nor
 * inside an import.
 */
function checkIdentifier(name: AstNameName, at: Span, parent: Node, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
  const deprecation = cx.state.deprecated.lookUp(name);
  if (deprecation !== undefined) {
    if (cx.state.isDeclaredInModule(name, parent)) report(at, deprecation, cx);
  }
}

function checkIdent(ident: Ident | null, parent: Node, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
  if (ident !== null) {
    if (cx.state.deprecated.has(ident.name) && !ident.isString()) {
      checkIdentifier(ident.name, ident.span(), parent, cx);
    }
  }
}

function checkKey(key: Key | null, parent: Node, cx: Pinned<Cx<NoDeprecated, Pinned<State>>>): void {
  if (key !== null) {
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Ident) {
      const name = kind.value;
      if (cx.state.deprecated.has(name)) {
        checkIdentifier(name, key.span(cx.base.file), parent, cx);
      }
    }
  }
}

/**
 * upstream's `MemberExpression` listener. `properties`: the property of `node`, whose object is `object`, then those
 * of the enclosing member expressions.
 */
function checkMemberExpression(
  object: AstNameName,
  node: Node,
  properties: Pulled<Ident>,
  cx: Pinned<Cx<NoDeprecated, Pinned<State>>>,
): void {
  const eq2 = cx.state.namespaces.lookUp(object);
  if (eq2 === undefined) return;
  let namespace = eq2;
  if (!cx.state.isDeclaredInModule(object, node)) return;
  while (!!properties.has()) {
    const property = properties.take();
    // A `PrivateIdentifier`'s `name` doesn't include the `#`.
    const name = stripPrefix(property.bytes(), "#") ?? property.bytes();
    const export2 = cx.state.maps.getExport(namespace, name);
    if (export2.kind !== GotKind.Meta) return;
    const metadata = export2.value;
    const deprecation = cx.state.maps.deprecation(metadata);
    if (deprecation !== undefined) report(property.span(), deprecation, cx);
    const inner = cx.state.maps.namespaceOf(metadata);
    if (inner === null) return;
    namespace = inner;
  }
}
