"use on demand";
"use among threads";
import { isAsciiBlank, startsWithText } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { anyFrom } from "../../../rust/lists.ts";
import { pinned } from "../../../rust/vec.ts";
import { ch, subarray } from "dough";
import { containsChar } from "../../bun-core/string/immutable.ts";
import {
  type Class,
  type Func,
  ImportEqualsTargetKind,
  type Key,
  KeyKindTag,
  type Member,
  Modifier,
  type Module,
  ModuleNameKind,
  type Param,
  Prop,
} from "../ast/decl.ts";
import { type Expr, ExprKindTag, type Jsx, JsxChildKind } from "../ast/expr.ts";
import { type List, ident, slice } from "../ast/index.ts";
import type { Ident } from "../ast/name.ts";
import { nodeAsStmt } from "../ast/node.ts";
import { type Stmt, StmtKindTag } from "../ast/stmt.ts";
import { type EntityName, type ImportAttributes, TypeKindTag, type TypeNode, type TypeTemplate } from "../ast/ty.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { skipTrivia } from "../tokens/index.ts";
import { estreeTypeName, getNodeByRangeIndex } from "./estree-compat.ts";
import { ExprTag, FnKind, type Name } from "../../sema/hir.ts";

/** An offset, with the queries about it as methods. */
type At = u32;

function atIsIn(self: At, span: Span): boolean {
  return span.containsOffset(self);
}

function atIsInSome(self: At, span: Span | null): boolean {
  return span !== null && atIsIn(self, span);
}

/** `Identifier`, or `Literal` for a name written as a string. */
function atIdent(self: At, ident: Ident): string | null {
  const x = atIsIn(self, ident.span()) ? (ident.isString() ? "Literal" : "Identifier") : null;
  return x;
}

function atSomeIdent(self: At, ident: Ident | null): string | null {
  "use inline";
  if (ident === null) return null;
  return atIdent(self, ident);
}

/** The key of a property or a member, unless it's an expression in brackets, which is a node. */
function atKey(self: At, key: Key | null, file: File): string | null {
  if (key === null) return null;
  const span = key.innerSpan(file);
  if (!atIsIn(self, span)) return null;
  const kind = key.kind;
  let x: string;
  switch (kind.kind) {
    case KeyKindTag.Ident:
      x = "Identifier";
      break;
    case KeyKindTag.Private:
      x = "PrivateIdentifier";
      break;
    case KeyKindTag.ComputedString:
      if (startsWithText(slice(file, span), "`")) {
        x = "TemplateElement";
        break;
      }
      x = "Literal";
      break;
    case KeyKindTag.String:
    case KeyKindTag.Number:
    case KeyKindTag.ComputedNumber:
      x = "Literal";
      break;
    case KeyKindTag.Computed:
      return null;
  }
  return x;
}

/** The `: T` around a type. */
function atAnnotation(self: At, ty: TypeNode | null): string | null {
  "use inline";
  if (ty === null) return null;
  return atIsIn(self, ty.annotationSpan()) ? "TSTypeAnnotation" : null;
}

function atDecorator(self: At, modifiers: List<Modifier>): string | null {
  return modifiers.some(Modifier, it => it.decorator() !== null && atIsIn(self, it.span())) ? "Decorator" : null;
}

/** `A.B.C`. `qualified` is the type of the nodes that contain the dots. */
function atEntityName(self: At, name: EntityName, qualified: string): string | null {
  if (atIsIn(self, name.span())) {
    const file = name.file;
    const [from, to]: [usize, usize] = name.names.range();
    const names: Lasting<Name[]> = from <= to && to <= file.hir.names.length ? subarray(file.hir.names, from, to) : [];
    return names.some(x => atIsIn(self, ident(file, x.text, x.pos()).span())) ? "Identifier" : qualified;
  }
  return null;
}

function atTypeArgs(self: At, args: List<TypeNode>): string | null {
  "use inline";
  return atIsInSome(self, args.angleBracketsSpan()) ? "TSTypeParameterInstantiation" : null;
}

function atAttributes(self: At, attributes: ImportAttributes | null): string | null {
  if (attributes === null) return null;
  const entry = attributes.entries().find(Prop, entry => atIsIn(self, entry.span()));
  if (entry === null) return null;
  return atKey(self, entry.key(), entry.file) ?? "ImportAttribute";
}

/** `export` and `export default` before a declaration. */
function atExport(self: At, statement: Stmt): string | null {
  const export_ = statement.exportSpan();
  if (export_ === null) return null;
  const x =
    atIsIn(self, export_) && self < statement.spanWithoutExport().start
      ? statement.isDefaultExport()
        ? "ExportDefaultDeclaration"
        : "ExportNamedDeclaration"
      : null;
  return x;
}

function atStmt(self: At, statement: Stmt): string | null {
  const export_ = atExport(self, statement);
  if (export_ !== null) return export_;
  const kind = statement.kind();
  switch (kind.kind) {
    case StmtKindTag.Try:
      return atIsInSome(self, statement.catchClauseSpan()) ? "CatchClause" : null;
    case StmtKindTag.Labeled:
    case StmtKindTag.Break:
    case StmtKindTag.Continue:
      return atSomeIdent(self, statement.label());
    case StmtKindTag.Import: {
      const import_ = kind.value;
      const someIdent2 = atSomeIdent(self, import_.default());
      const x =
        someIdent2 ??
        atSomeIdent(self, import_.namespace()) ??
        (atIsInSome(self, import_.namespaceSpan()) ? "ImportNamespaceSpecifier" : null);
      const x2 = x ?? (atIsInSome(self, statement.moduleSpecifierSpan()) ? "Literal" : null);
      return x2 ?? atAttributes(self, import_.attributes());
    }
    case StmtKindTag.ExportNamed: {
      const export2 = kind.value;
      const x: string | null = atIsInSome(self, statement.moduleSpecifierSpan()) ? "Literal" : null;
      return x ?? atAttributes(self, export2.attributes());
    }
    case StmtKindTag.ExportStar: {
      const alias = kind.alias;
      const x = atSomeIdent(self, alias) ?? (atIsInSome(self, statement.moduleSpecifierSpan()) ? "Literal" : null);
      return x ?? atAttributes(self, statement.importAttributes());
    }
    case StmtKindTag.Interface: {
      const interface_ = kind.value;
      const x =
        atIdent(self, interface_.getName()) ??
        (atIsInSome(self, interface_.typeParams().angleBracketsSpan2()) ? "TSTypeParameterDeclaration" : null);
      return x ?? (atIsIn(self, interface_.bodySpan()) ? "TSInterfaceBody" : null);
    }
    case StmtKindTag.TypeAlias: {
      const alias = kind.value;
      return (
        atIdent(self, alias.getName()) ?? (atIsInSome(self, alias.typeParams().angleBracketsSpan2()) ? "TSTypeParameterDeclaration" : null)
      );
    }
    case StmtKindTag.Enum: {
      const it = kind.value;
      return atIdent(self, it.getName()) ?? (atIsIn(self, it.bodySpan()) ? "TSEnumBody" : null);
    }
    case StmtKindTag.Module: {
      const module = kind.value;
      let part: Module | null = module;
      for (;;) {
        if (part === null) break;
        const name = part.getName();
        matched2: {
          let name2: Ident;
          switch (name.kind) {
            case ModuleNameKind.Ident:
              name2 = name.value;
              break;
            case ModuleNameKind.String:
              name2 = name.value;
              break;
            case ModuleNameKind.Global:
              if (atIsIn(self, part.nameSpan())) return "Identifier";
              break matched2;
          }
          const found = atIdent(self, name2);
          if (found !== null) return found;
        }
        part = part.nested();
      }
      const innermost = module.innermost();
      if (atIsInSome(self, innermost.bodySpan())) return "TSModuleBlock";
      const names = Span.new(module.nameSpan().start, innermost.nameSpan().end);
      return atIsIn(self, names) ? "TSQualifiedName" : null;
    }
    case StmtKindTag.ImportEquals: {
      const import_ = kind.value;
      const x = atIdent(self, import_.getName()) ?? (atIsInSome(self, statement.moduleSpecifierSpan()) ? "Literal" : null);
      if (x !== null) {
        return x;
      }
      const target = import_.target();
      const targetX =
        target.kind === ImportEqualsTargetKind.Require
          ? atIsInSome(self, import_.requireSpan())
            ? "TSExternalModuleReference"
            : null
          : atEntityName(self, target.value, "TSQualifiedName");
      return targetX;
    }
    case StmtKindTag.ExportAsNamespace:
      return atSomeIdent(self, statement.namespaceExportName());
    default:
      return null;
  }
}

function atFunc(self: At, func: Func): string | null {
  const owner = func.owner();
  if (!atIsIn(self, func.estreeSpan())) {
    switch (owner.kind) {
      case NodeKind.Member: {
        const member = owner.value;
        // A `Func`'s span starts with the method, the property or the `export` that contains it.
        return atMember(self, member) ?? estreeTypeName(owner);
      }
      case NodeKind.Stmt: {
        const statement = owner.value;
        return atExport(self, statement);
      }
      case NodeKind.Expr: {
        const parent = owner.value.parent();
        if (parent.kind === NodeKind.Prop) {
          const prop = parent.value;
          return atProp(self, prop) ?? estreeTypeName(parent);
        }
        return null;
      }
      default:
        return null;
    }
  }
  const x =
    atSomeIdent(self, func.getName()) ?? (atIsInSome(self, func.typeParams().angleBracketsSpan2()) ? "TSTypeParameterDeclaration" : null);
  const annotation2 = x ?? atAnnotation(self, func.returnType());
  const x2 = annotation2 ?? (func.kind() !== FnKind.StaticBlock && atIsInSome(self, func.bodySpan()) ? "BlockStatement" : null);
  if (x2 !== null) {
    return x2;
  }
  if (owner.kind === NodeKind.Member) {
    const member = owner.value;
    // A signature is one node with its function.
    return atMember(self, member);
  }
  return null;
}

function atClass(self: At, class_: Class): string | null {
  const decorator2 = atDecorator(self, class_.modifiers());
  let x: string | null;
  if (decorator2 !== null) {
    x = decorator2;
  } else {
    const f = (): string | null => {
      const statement = nodeAsStmt(class_.owner());
      if (statement === null) return null;
      return atExport(self, statement);
    };
    x = f();
  }
  const someIdent2 = x ?? atSomeIdent(self, class_.getName());
  const x2 = someIdent2 ?? (atIsInSome(self, class_.typeParams().angleBracketsSpan2()) ? "TSTypeParameterDeclaration" : null);
  return x2 ?? atTypeArgs(self, class_.extendsArgs()) ?? (atIsIn(self, class_.bodySpan()) ? "ClassBody" : null);
}

function atMember(self: At, member: Member): string | null {
  const decorator2 = atDecorator(self, member.modifiers());
  return (
    decorator2 ??
    atKey(self, member.key(), member.file) ??
    atSomeIdent(self, member.constructorKeyword()) ??
    atAnnotation(self, member.ty())
  );
}

/** The type of the braces of `{e}`, `{}` and `{...e}` in JSX. */
function atJsxContainer(self: At, e: Expr): string | null {
  const braces = e.jsxContainerSpan();
  if (!(braces !== null && atIsIn(self, braces))) return null;
  const tag = e.tag();
  if (tag === ExprTag.Missing && atIsIn(self, braces.shrink(1, 1))) {
    return "JSXEmptyExpression";
  }
  if (tag === ExprTag.Spread && e.parent().kind !== NodeKind.Prop) {
    return "JSXSpreadChild";
  }
  return "JSXExpressionContainer";
}

/** `a`, `a-b` or `a:b` in JSX. */
function atJsxName(self: At, span: Span, file: File): string | null {
  return atIsIn(self, span)
    ? self < file.hir.text.length && file.hir.text[self] === ch(":")
      ? "JSXNamespacedName"
      : containsChar(slice(file, span), ch(":")) && self < file.hir.text.length && isAsciiBlank(file.hir.text[self])
        ? "JSXNamespacedName"
        : "JSXIdentifier"
    : null;
}

function atProp(self: At, prop: Prop): string | null {
  const file = prop.file;
  if (prop.isJsxAttribute()) {
    const propKey = prop.key();
    const x = propKey !== null ? atJsxName(self, propKey.span(file), file) : null;
    if (x !== null) {
      return x;
    }
    const f = (): string | null => {
      const expr = prop.value();
      if (expr === null) return null;
      return atJsxContainer(self, expr);
    };
    return f();
  }
  return atKey(self, prop.key(), file);
}

function atParam(self: At, param: Param): string | null {
  const decorator2 = atDecorator(self, param.modifiers()) ?? atAnnotation(self, param.ty());
  if (decorator2 !== null) {
    return decorator2;
  }
  const expr = param.default();
  return param.isRest()
    ? null
    : atIsIn(self, param.bindingSpan())
      ? estreeTypeName({ kind: NodeKind.Pat, value: param.pat() })
      : expr !== null && atIsIn(self, param.spanWithoutModifiers())
        ? "AssignmentPattern"
        : null;
}

function atJsx(self: At, jsx: Jsx): string | null {
  const isFragment = jsx.isFragment();
  if (atIsIn(self, jsx.openingSpan())) return atTypeArgs(self, jsx.typeArgs()) ?? (isFragment ? "JSXOpeningFragment" : "JSXOpeningElement");
  if (atIsInSome(self, jsx.closingSpan())) return isFragment ? "JSXClosingFragment" : "JSXClosingElement";
  const iterator = pinned(jsx.childrenWithWhitespace());
  let found: string | null = null;
  for (let child = iterator.next(); child !== null; child = iterator.next()) {
    const x = child.kind === JsxChildKind.Whitespace ? (atIsIn(self, child.value) ? "JSXText" : null) : atJsxContainer(self, child.value);
    if (x !== null) {
      found = x;
      break;
    }
  }
  return found;
}

function atExpr(self: At, e: Expr): string | null {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Dot: {
      const name = kind.name;
      return atIsIn(self, name.span())
        ? startsWithText(name.bytes(), "#")
          ? "PrivateIdentifier"
          : e.isJsxTagName()
            ? "JSXIdentifier"
            : "Identifier"
        : null;
    }
    case ExprKindTag.String:
      if (e.isJsxTagName()) return atJsxName(self, e.span(), e.file);
      break;
    case ExprKindTag.Template: {
      const template = kind.value;
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
      const from = ref.value[0];
      const end = ref.value[1];
      return anyFrom(from, end, i => atIsIn(self, template.quasiSpan(i))) ? "TemplateElement" : null;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      return atTypeArgs(self, call.typeArgs());
    }
    case ExprKindTag.New: {
      const call = kind.value;
      return atTypeArgs(self, call.typeArgs());
    }
    case ExprKindTag.TaggedTemplate: {
      const call = kind.value;
      return atTypeArgs(self, call.typeArgs());
    }
    case ExprKindTag.Instantiation:
      return atTypeArgs(self, kind.typeArgs);
    case ExprKindTag.Jsx: {
      const jsx = kind.value;
      return atJsx(self, jsx);
    }
    case ExprKindTag.AsConst:
      return atIsInSome(self, e.constKeywordSpan()) ? "Identifier" : null;
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget: {
      const metaPropertySpans = e.metaPropertySpans();
      if (metaPropertySpans === null) return null;
      const [meta, property] = metaPropertySpans;
      return atIsIn(self, meta) || atIsIn(self, property) ? "Identifier" : null;
    }
  }
  return null;
}

function atTy(self: At, ty: TypeNode): string | null {
  const text = ty.text();
  const kind = ty.kind();
  switch (kind.kind) {
    case TypeKindTag.Ref: {
      const { name, args } = kind;
      const qualified = estreeTypeName({ kind: NodeKind.Type, value: ty }) === "TSTypeReference" ? "TSQualifiedName" : "MemberExpression";
      return atEntityName(self, name, qualified) ?? atTypeArgs(self, args);
    }
    case TypeKindTag.Heritage:
      return atTypeArgs(self, kind.args);
    case TypeKindTag.Typeof:
      return atTypeArgs(self, kind.args);
    case TypeKindTag.StringLit:
      if (startsWithText(text, "`")) return "TemplateElement";
      return "Literal";
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
      if (startsWithText(text, "-") && self < skipTrivia(ty.file.hir.text, (ty.span().start + 1) >>> 0)) return "UnaryExpression";
      return "Literal";
    case TypeKindTag.BoolLit:
      return "Literal";
    case TypeKindTag.Template: {
      const template: TypeTemplate | null = ty.asTemplate();
      if (template === null) return null;
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, template.quasiCount()]);
      const from = ref.value[0];
      const end = ref.value[1];
      return anyFrom(from, end, i => atIsIn(self, template.quasiSpan(i))) ? "TemplateElement" : null;
    }
    case TypeKindTag.Import: {
      const { name, args, isTypeof: isTypeof2 } = kind;
      const x: string | null = atIsInSome(self, ty.importSourceSpan()) ? "Literal" : null;
      const typeArgs2: string | null = x ?? atEntityName(self, name, "TSQualifiedName") ?? atTypeArgs(self, args);
      return (
        typeArgs2 ?? atAttributes(self, ty.importAttributes()) ?? (isTypeof2 && atIsInSome(self, ty.importSpan()) ? "TSImportType" : null)
      );
    }
    case TypeKindTag.Predicate: {
      const param = kind.param;
      const name: Ident | null = ty.predicateParam();
      if (name === null) return null;
      const x: string | null = atIsIn(self, name.span()) ? (param.is("this") ? "TSThisType" : "Identifier") : null;
      return x;
    }
    case TypeKindTag.UniqueSymbol:
      return atIsInSome(self, ty.uniqueSymbolKeywordSpan()) ? "TSSymbolKeyword" : null;
    default:
      return null;
  }
}

/** The type of the innermost ESTree node in `node` that isn't a node here. */
function atInside(self: At, node: Node): string | null {
  switch (node.kind) {
    case NodeKind.File:
    case NodeKind.Pat:
    case NodeKind.PatElem:
    case NodeKind.Case:
      return null;
    case NodeKind.Stmt: {
      const statement = node.value;
      return atStmt(self, statement);
    }
    case NodeKind.Expr:
      return atExpr(self, node.value);
    case NodeKind.Type:
      return atTy(self, node.value);
    case NodeKind.Func: {
      const func = node.value;
      return atFunc(self, func);
    }
    case NodeKind.Class: {
      const class_ = node.value;
      return atClass(self, class_);
    }
    case NodeKind.Member: {
      const member = node.value;
      return atMember(self, member);
    }
    case NodeKind.Prop: {
      const prop = node.value;
      return atProp(self, prop);
    }
    case NodeKind.Param: {
      const param = node.value;
      return atParam(self, param);
    }
    case NodeKind.PatProp: {
      const prop = node.value;
      return (
        atKey(self, prop.key(), prop.file) ?? (prop.default() !== null && self >= prop.value().span().start ? "AssignmentPattern" : null)
      );
    }
    case NodeKind.VarDecl: {
      const declaration = node.value;
      return (
        atAnnotation(self, declaration.ty()) ??
        (atIsIn(self, declaration.bindingSpan()) ? estreeTypeName({ kind: NodeKind.Pat, value: declaration.pat() }) : null)
      );
    }
    case NodeKind.TypeParam: {
      const param = node.value;
      const ident2 = atIdent(self, param.getName());
      if (ident2 !== null) return ident2;
      const parent = param.parent();
      const x = parent.kind === NodeKind.Type && parent.value.kind().kind === TypeKindTag.Mapped ? "TSMappedType" : null;
      return x;
    }
    case NodeKind.EnumMember: {
      const member = node.value;
      return atKey(self, member.key(), member.file);
    }
    case NodeKind.ImportSpec: {
      const specifier = node.value;
      return atIdent(self, specifier.imported()) ?? atIdent(self, specifier.local());
    }
    case NodeKind.ExportSpec: {
      const specifier = node.value;
      return atIdent(self, specifier.local()) ?? atIdent(self, specifier.exported());
    }
    case NodeKind.TupleElem: {
      const element = node.value;
      const name = element.getName();
      if (name === null) return null;
      return atIdent(self, name) ?? (element.isRest() && self >= name.start ? "TSNamedTupleMember" : null);
    }
  }
}

/**
 * ESLint's `sourceCode.getNodeByRangeIndex(offset).type`, exactly as in ESTree. That includes
 * `BlockStatement` for a function's body, `ClassBody`, `CatchClause`, `TemplateElement`,
 * `JSXEmptyExpression`, `TSTypeAnnotation`, `Identifier` for a name, and the other types that
 * aren't nodes here. It's `"Program"` where ESLint returns `null`.
 *
 * Like upstream, it descends from the file to the innermost node. It doesn't allocate.
 */
export function estreeTypeAt(file: File, offset: u32): string {
  "use inline";
  const node = getNodeByRangeIndex(file, offset);
  return atInside(offset, node) ?? estreeTypeName(node);
}
