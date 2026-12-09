"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiHexDigit } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { ch } from "dough";
import { containsChar, indexOfCharUsize } from "../../bun-core/string/immutable.ts";
import { type Class, type Func, type Key, type Member, Modifier, type Module, type Param, type Prop, TypeParam } from "../ast/decl.ts";
import { type Call, type Expr, ExprKindTag, type Jsx, jsxTextValueOf } from "../ast/expr.ts";
import { type List, intern, isModuleProgram, slice } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { type Case, Stmt, StmtKindTag, StmtTag, type VarDecl } from "../ast/stmt.ts";
import { TYPE_TAG_ALL, type TupleElem, TypeKindTag, TypeNode, TypeTag } from "../ast/ty.ts";
import { NodeKind } from "../ast/walk.ts";
import { Dialect, dialectOf } from "./index.ts";
import { Nodes } from "./value.ts";
import { PartKind, VNode } from "./vnode.ts";
import { Parser, SourceType } from "../language.ts";
import {
  NODE_TAGS_CLASS,
  NODE_TAGS_ENUM_MEMBER,
  NODE_TAGS_EXPORT_SPEC,
  NODE_TAGS_FUNC,
  NODE_TAGS_IMPORT_SPEC,
  NODE_TAGS_MEMBER,
  NODE_TAGS_PAT,
  NODE_TAGS_PAT_PROP,
  NODE_TAGS_PROP,
  NODE_TAGS_TUPLE_ELEM,
  NODE_TAGS_TYPE_PARAM,
  nodeTagsBitor,
  nodeTagsFrom2,
  nodeTagsFromHirExprTag,
  nodeTagsFromStmtStmtTag,
  nodeTagsFromTyTypeTag,
  nodeTagsFrom_1293,
  nodeTagsFrom_TyTypeTag3,
} from "../rule.ts";
import type { File } from "../runner.ts";
import { tokenLen } from "../tokens/index.ts";
import { sourceType as utilsOxlintSourceType } from "../utils/oxlint.ts";
import { CowKind } from "../../model/alloc/borrow.ts";
import { Successors } from "../../model/core/iter/sources/successors.ts";
import { ExprTag, FLAGS_AMBIENT, FLAGS_PRIVATE, FLAGS_PROTECTED, FLAGS_PUBLIC, type Flags, FnKind, MemberKind } from "../../sema/hir.ts";

export function tupleElem(v: VNode): TupleElem | null {
  "use inline";
  const base = v.base;
  if (base.kind === NodeKind.TupleElem) return base.value;
  return null;
}

export function typeParam(v: VNode): TypeParam | null {
  "use inline";
  const base = v.base;
  if (base.kind === NodeKind.TypeParam) return base.value;
  return null;
}

export function varDecl(v: VNode): VarDecl | null {
  "use inline";
  const base = v.base;
  if (base.kind === NodeKind.VarDecl) return base.value;
  return null;
}

export function viewsCase(v: VNode): Case | null {
  "use inline";
  const base = v.base;
  if (base.kind === NodeKind.Case) return base.value;
  return null;
}

export function viewsClass(v: VNode): Class | null {
  "use inline";
  const base = v.base;
  if (base.kind === NodeKind.Class) return base.value;
  return null;
}

export function member(v: VNode): Member | null {
  "use inline";
  const base = v.base;
  if (base.kind === NodeKind.Member) return base.value;
  return null;
}

export function param(v: VNode): Param | null {
  "use inline";
  const base = v.base;
  if (base.kind === NodeKind.Param) return base.value;
  return null;
}

export function prop(v: VNode): Prop | null {
  "use inline";
  const base = v.base;
  if (base.kind === NodeKind.Prop) return base.value;
  return null;
}

export function call(v: VNode): Call | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate) return kind.value;
  return null;
}

export function jsx(v: VNode): Jsx | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Jsx) return kind.value;
  return null;
}

/** Returns the `Func` of a function, a method signature or a function type. */
export function funcOf(v: VNode): Func | null {
  const base = v.base;
  switch (base.kind) {
    case NodeKind.Func:
      return base.value;
    case NodeKind.Member:
      return base.value.func();
    case NodeKind.Type: {
      const kind = base.value.kind();
      if (kind.kind === TypeKindTag.Fn) return kind.value;
      return null;
    }
    default:
      return null;
  }
}

/** The nodes with a key that isn't an expression. */
export function keys(): Wide {
  "use inline";
  return nodeTagsBitor(nodeTagsBitor(nodeTagsBitor(NODE_TAGS_MEMBER, NODE_TAGS_PROP), NODE_TAGS_PAT_PROP), NODE_TAGS_ENUM_MEMBER);
}

/** The nodes an `Identifier` can be made from. */
export function names(): Wide {
  return nodeTagsBitor(
    nodeTagsBitor(
      nodeTagsBitor(
        nodeTagsBitor(
          nodeTagsBitor(
            nodeTagsBitor(
              nodeTagsBitor(
                nodeTagsBitor(nodeTagsBitor(nodeTagsBitor(keys(), NODE_TAGS_FUNC), NODE_TAGS_CLASS), NODE_TAGS_PAT),
                NODE_TAGS_TYPE_PARAM,
              ),
              NODE_TAGS_IMPORT_SPEC,
            ),
            NODE_TAGS_EXPORT_SPEC,
          ),
          NODE_TAGS_TUPLE_ELEM,
        ),
        nodeTagsFrom2<ExprTag>(
          [ExprTag.Ident, ExprTag.Dot, ExprTag.ImportMeta, ExprTag.NewTarget, ExprTag.AsConst],
          nodeTagsFromHirExprTag,
        ),
      ),
      nodeTagsFrom_1293(
        [
          StmtTag.Labeled,
          StmtTag.Break,
          StmtTag.Continue,
          StmtTag.Interface,
          StmtTag.TypeAlias,
          StmtTag.Enum,
          StmtTag.Module,
          StmtTag.Import,
          StmtTag.ImportEquals,
          StmtTag.ExportNamed,
          StmtTag.ExportStar,
          StmtTag.ExportAsNamespace,
        ],
        nodeTagsFromStmtStmtTag,
      ),
    ),
    nodeTagsFrom_TyTypeTag3([TypeTag.Ref, TypeTag.Import, TypeTag.Predicate]),
  );
}

/** The nodes a `Literal` can be made from. */
export function literals(): Wide {
  return nodeTagsBitor(
    nodeTagsBitor(
      nodeTagsBitor(
        nodeTagsBitor(nodeTagsBitor(keys(), NODE_TAGS_IMPORT_SPEC), NODE_TAGS_EXPORT_SPEC),
        nodeTagsFrom_1293(
          [ExprTag.Null, ExprTag.True, ExprTag.False, ExprTag.Number, ExprTag.String, ExprTag.BigInt, ExprTag.Regex],
          nodeTagsFromHirExprTag,
        ),
      ),
      nodeTagsFrom2<StmtTag>(
        [StmtTag.Module, StmtTag.Import, StmtTag.ImportEquals, StmtTag.ExportNamed, StmtTag.ExportStar],
        nodeTagsFromStmtStmtTag,
      ),
    ),
    nodeTagsFrom2<TypeTag>(
      [TypeTag.StringLit, TypeTag.NumberLit, TypeTag.BigIntLit, TypeTag.BoolLit, TypeTag.Import],
      nodeTagsFromTyTypeTag,
    ),
  );
}

/** The declarations that `export` can precede. */
export function exportable(): Wide {
  return nodeTagsFrom_1293<StmtTag>(
    [StmtTag.Fn, StmtTag.Var, StmtTag.Class, StmtTag.TypeAlias, StmtTag.Interface, StmtTag.Enum, StmtTag.Module, StmtTag.ImportEquals],
    nodeTagsFromStmtStmtTag,
  );
}

export function allTypes(): Wide {
  return nodeTagsFrom_1293<TypeTag>(TYPE_TAG_ALL, nodeTagsFromTyTypeTag);
}

/** The expressions that can be in JSX braces. */
export function allExprs(): Wide {
  return nodeTagsFrom_1293<ExprTag>(
    [
      ExprTag.Missing,
      ExprTag.Ident,
      ExprTag.PrivateIdentifier,
      ExprTag.This,
      ExprTag.Super,
      ExprTag.Null,
      ExprTag.True,
      ExprTag.False,
      ExprTag.Number,
      ExprTag.String,
      ExprTag.BigInt,
      ExprTag.Regex,
      ExprTag.Template,
      ExprTag.TaggedTemplate,
      ExprTag.Array,
      ExprTag.Object,
      ExprTag.Fn,
      ExprTag.Class,
      ExprTag.Dot,
      ExprTag.Index,
      ExprTag.Call,
      ExprTag.New,
      ExprTag.Unary,
      ExprTag.Binary,
      ExprTag.Assign,
      ExprTag.Cond,
      ExprTag.Spread,
      ExprTag.Await,
      ExprTag.Yield,
      ExprTag.As,
      ExprTag.Satisfies,
      ExprTag.AsConst,
      ExprTag.NonNull,
      ExprTag.Instantiation,
      ExprTag.Jsx,
      ExprTag.ImportCall,
      ExprTag.ImportMeta,
      ExprTag.NewTarget,
    ],
    nodeTagsFromHirExprTag,
  );
}

/** `Program.sourceType` */
export function viewsSourceType(file: File): string {
  const x = dialectOf(file);
  let sourceType: SourceType;
  if (file.language.isOxlint) {
    // oxlint decides for each file, whatever the config says.
    sourceType = utilsOxlintSourceType(file);
  } else {
    switch (x) {
      case Dialect.Espree:
        sourceType = file.language.sourceType;
        break;
      default:
        if (isModuleProgram(file)) {
          sourceType = SourceType.Module;
          break;
        }
        sourceType = SourceType.Script;
        break;
    }
  }
  switch (sourceType) {
    case SourceType.Module:
      return "module";
    case SourceType.Script:
      return "script";
    default:
      return "commonjs";
  }
}

/**
 * True if the nodes use typescript-estree's values where those differ from ECMAScript's. oxlint has
 * typescript-estree's fields but ECMAScript's values.
 */
function isTypescriptEstree(file: File): boolean {
  "use inline";
  return dialectOf(file) === Dialect.TypeScript && !file.language.isOxlint;
}

/** True if it has the `declare` modifier. */
export function isDeclared(statement: Stmt): boolean {
  "use inline";
  return (statement.flags() & FLAGS_AMBIENT) !== 0;
}

export function firstToken(v: VNode): Bytes {
  const sourceText = slice(v.file(), v.span());
  const to = tokenLen(sourceText);
  return to <= sourceText.length ? cut(sourceText, 0, to) : NOTHING;
}

/** ESTree's `directive`. typescript-estree also has directives at the start of a static block. */
export function viewsDirective(statement: Stmt): Bytes | null {
  const directive = statement.directive();
  if (directive !== null) return directive;
  const parent = statement.parent();
  if (parent.kind !== NodeKind.Func) return null;
  const block = parent.value;
  if (block.kind() !== FnKind.StaticBlock || !isTypescriptEstree(statement.file)) return null;
  const kind = statement.kind();
  const own =
    kind.kind === StmtKindTag.Expr && kind.value.asString() !== null && !kind.value.isParenthesized()
      ? kind.value.span().shrink(1, 1)
      : null;
  if (own === null) return null;
  const bodyStatements = block.bodyStatements();
  if (bodyStatements === null) return null;
  let found: boolean = true;
  for (const it of bodyStatements.each(Stmt)) {
    if (it.eq(statement)) break;
    const kind = it.kind();
    const span =
      kind.kind === StmtKindTag.Expr && kind.value.asString() !== null && !kind.value.isParenthesized()
        ? kind.value.span().shrink(1, 1)
        : null;
    if (span === null) {
      found = false;
      break;
    }
  }
  return found ? slice(statement.file, own) : null;
}

/** Returns the module specifier in `v`, if it's a string. */
export function viewsSource(v: VNode): VNode | null {
  "use inline";
  const source = v.with({ kind: PartKind.Source });
  return source.leaf() !== null ? source : null;
}

/** Returns the `attributes` field of an import or an export. */
export function viewsAttributes(v: VNode): Pinned<Nodes> | null {
  const stmt = v.stmt();
  if (stmt === null) return null;
  const attributes = stmt.importAttributes();
  return attributes !== null ? Nodes.attributes(v.base, attributes.entries()) : Nodes.EMPTY();
}

/** Returns the number of names in `namespace A.B.C`. */
export function moduleDepth(module: Module): usize {
  const iterator: Pinned<Successors<Module>> = new Successors<Module>(module, it => it.nested());
  let count = 0;
  while (iterator.iteratorNext() !== null) count++;
  return count;
}

export function functionId(v: VNode): VNode | null {
  const func = v.func();
  if (func === null) return null;
  return func.getName() !== null ? v.with({ kind: PartKind.Name }) : null;
}

export function typeParameters(v: VNode): VNode | null {
  const func = funcOf(v);
  if (func === null) return null;
  return func.typeParams().first(TypeParam) !== null ? VNode.new(func, { kind: PartKind.TypeParams }) : null;
}

export function params(v: VNode): Pinned<Nodes> | null {
  const func = funcOf(v);
  if (func === null) return null;
  return Nodes.params(func.thisParam(), func.params());
}

export function returnType(v: VNode): VNode | null {
  const func = funcOf(v);
  if (func === null) return null;
  const funcReturnType = func.returnType();
  return funcReturnType !== null ? VNode.annotation(funcReturnType) : null;
}

export function keywords(modifiers: List<Modifier>): Flags {
  let sum: u32 = 0;
  for (const modifier of modifiers.each(Modifier)) sum = (sum | modifier.flag()) >>> 0;
  return sum;
}

export function accessibility(keywords: Flags): string | null {
  "use inline";
  if ((keywords & FLAGS_PUBLIC) !== 0) return "public";
  if ((keywords & FLAGS_PROTECTED) !== 0) return "protected";
  if ((keywords & FLAGS_PRIVATE) !== 0) return "private";
  return null;
}

export function memberKeywords(v: VNode): Flags | null {
  const member2 = member(v);
  if (member2 === null) return null;
  return keywords(member2.modifiers());
}

export function memberDecorators(v: VNode): Pinned<Nodes> | null {
  const member2 = member(v);
  if (member2 === null) return null;
  return member2.kind() === MemberKind.Constructor ? Nodes.EMPTY() : pinned(Nodes.decorators(member2, member2.modifiers()));
}

export function memberKey(v: VNode): VNode | null | undefined {
  const member2 = member(v);
  if (member2 === null) return undefined;
  const key = member2.key();
  const x = key !== null ? VNode.fromKey(member2, key) : member2.constructorKeyword() !== null ? v.with({ kind: PartKind.Key }) : null;
  return x;
}

export function isComputed(key: Key | null): boolean {
  "use inline";
  return key !== null && key.isComputed();
}

export function methodKind(member: Member): string {
  const kind = member.kind();
  if (kind === MemberKind.Getter) return "get";
  if (kind === MemberKind.Setter) return "set";
  if (member.isConstructor()) return "constructor";
  return "method";
}

/** The extras that typescript-estree adds to a pattern's node from its surroundings. */
class Binding implements Value {
  constructor(
    readonly decorators: Inline<Pinned<Nodes>>,
    public isOptional: boolean,
    public ty: TypeNode | null,
  ) {}

  moved(): Binding {
    return new Binding(this.decorators.copy(), this.isOptional, this.ty);
  }
}

export function viewsBinding(v: VNode): Binding {
  const binding = pinned(new Binding(Nodes.EMPTY().moved(), false, null));
  // The decorators go on a parameter's outermost node. The `?` and the type go on the pattern, or on the
  // `RestElement`.
  let param: Param;
  const { base: x, part: x2 } = v;
  let isOutermost: boolean;
  let isAnnotated: boolean;
  if (x.kind === NodeKind.Param && x2.kind === PartKind.Inner) {
    const param2 = x.value;
    param = param2;
    isOutermost = !VNode.hasKeywords(param2);
    isAnnotated = param2.isRest();
  } else if (x.kind === NodeKind.Pat) {
    const pat = x.value;
    const parent = pat.parent();
    if (parent.kind === NodeKind.Param && !parent.value.isRest()) {
      const parentParam = parent.value;
      param = parentParam;
      isOutermost = !VNode.hasKeywords(parentParam) && parentParam.default() === null;
      isAnnotated = true;
    } else {
      if (parent.kind === NodeKind.VarDecl) {
        const declaration = parent.value;
        binding.ty = declaration.ty();
        return binding.moved();
      }
      return binding.moved();
    }
  } else {
    return binding.moved();
  }
  if (isOutermost) binding.decorators.become(Nodes.decorators(param, param.modifiers()));
  if (isAnnotated) {
    binding.isOptional = param.isOptional();
    binding.ty = param.ty();
  }
  return binding.moved();
}

/** Returns the `e` of `e as T`, `<T>e` or `e satisfies T`. */
export function asserted(v: VNode): Expr | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies || kind.kind === ExprKindTag.AsConst) {
    const expr =
      kind.kind === ExprKindTag.As
        ? kind.expr
        : kind.kind === ExprKindTag.Satisfies
          ? kind.expr
          : kind.kind === ExprKindTag.AsConst
            ? kind.value
            : unreachable();
    return expr;
  }
  return null;
}

/** Returns the `T` of `e as T`, `<T>e` or `e satisfies T`. */
export function assertionType(v: VNode): VNode | null {
  const expr = v.expr();
  if (expr === null) return null;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.Satisfies) return VNode.fromType(kind.ty);
  if (kind.kind === ExprKindTag.AsConst) return v.with({ kind: PartKind.ConstType });
  return null;
}

/** Returns the type arguments in `v`, whatever its part. */
export function typeArgumentList(v: VNode): List<TypeNode> | null {
  const base = v.base;
  switch (base.kind) {
    case NodeKind.Class:
      return base.value.extendsArgs();
    case NodeKind.Expr: {
      const kind = base.value.kind();
      switch (kind.kind) {
        case ExprKindTag.Call:
          return kind.value.typeArgs();
        case ExprKindTag.New:
          return kind.value.typeArgs();
        case ExprKindTag.TaggedTemplate:
          return kind.value.typeArgs();
        case ExprKindTag.Instantiation:
          return kind.typeArgs;
        case ExprKindTag.Jsx:
          return kind.value.typeArgs();
        default:
          return null;
      }
    }
    case NodeKind.Type: {
      const kind = base.value.kind();
      if (
        kind.kind === TypeKindTag.Ref ||
        kind.kind === TypeKindTag.Heritage ||
        kind.kind === TypeKindTag.Typeof ||
        kind.kind === TypeKindTag.Import
      ) {
        return kind.args;
      }
      return null;
    }
    default:
      return null;
  }
}

export function typeArguments(v: VNode): VNode | null {
  const argumentList = typeArgumentList(v);
  if (argumentList === null) return null;
  return argumentList.first(TypeNode) !== null ? v.with({ kind: PartKind.TypeArgs }) : null;
}

/** Returns the `A.B` of `implements A.B<T>`. */
export function heritageExpression(v: VNode): VNode | null | undefined {
  const ty = v.ty();
  if (ty === null) return undefined;
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.Ref) {
    const name = kind.name;
    return VNode.fromEntityName(v.base, name.len(), true);
  }
  if (kind.kind === TypeKindTag.Heritage) return VNode.fromExpr(kind.expr);
  return undefined;
}

/** A `TemplateElement`. */
export class Quasi implements Value {
  constructor(
    readonly isTail: boolean,
    readonly cooked: Bytes | null,
    readonly raw: Bytes,
  ) {}
}

export function quasi(v: VNode): Quasi | null {
  const { base: x, part: x2 } = v;
  switch (x.kind) {
    case NodeKind.Expr:
      if (x2.kind === PartKind.Quasi) {
        const e = x.value;
        const i = x2.value;
        const kind = e.kind();
        if (kind.kind !== ExprKindTag.Template) return null;
        const template = kind.value;
        const typescriptEstree = isTypescriptEstree(e.file);
        let cooked: Name | null;
        if (typescriptEstree) {
          // typescript-estree only looks for `\u` and `\x`, even right after a `\`.
          const parent = e.parent();
          const isTagged = parent.kind === NodeKind.Expr && parent.value.tag() === ExprTag.TaggedTemplate;
          const scannerText = template.scannerText(i);
          cooked = scannerText !== null && (!isTagged || hasValidEscapes(template.raw(i))) ? scannerText : null;
        } else {
          cooked = template.cooked(i);
        }
        // In ECMAScript's raw text every line break is a line feed.
        const templateRaw = template.raw(i);
        let raw: Bytes;
        if (!typescriptEstree && containsChar(templateRaw, 13)) {
          const text = pinned(new Buf(templateRaw.length));
          for (let at = 0; at < templateRaw.length; at++) {
            const byte = templateRaw[at];
            if (byte === 13) {
              const at2 = at + 1;
              if (at2 < templateRaw.length && templateRaw[at2] === 10) continue;
            }
            if (byte === 13) text.push(10);
            else text.push(byte);
          }
          raw = intern(e.file, text.bytes()).bytes();
        } else {
          raw = templateRaw;
        }
        return new Quasi(i + 1 === template.quasiCount(), cooked !== null ? cooked.bytes() : null, raw);
      }
      break;
    case NodeKind.Type:
      if (x2.kind === PartKind.Quasi) {
        const ty = x.value;
        const i = x2.value;
        const template = ty.asTemplate();
        const kind = ty.kind();
        if (template !== null) {
          const isTail = i + 1 === template.quasiCount();
          const cooked = template.cooked(i);
          return new Quasi(isTail, cooked !== null ? cooked.bytes() : null, template.raw(i));
        }
        if (template === null && kind.kind === TypeKindTag.StringLit) {
          const cooked: Bytes | null = kind.value.bytes();
          return new Quasi(true, cooked, slice(v.file(), v.span().shrink(1, 1)));
        }
        return null;
      }
      break;
    case NodeKind.Member:
      if (x2.kind === PartKind.KeyQuasi) {
        const member = x.value;
        const f = (key: Key | null): Bytes | null => {
          if (key === null) return null;
          const name = key.getName();
          return name !== null ? name.bytes() : null;
        };
        const cooked = f(member.key());
        return new Quasi(true, cooked, slice(v.file(), v.span().shrink(1, 1)));
      }
      break;
    case NodeKind.Prop:
      if (x2.kind === PartKind.KeyQuasi) {
        const prop = x.value;
        const f = (key: Key | null): Bytes | null => {
          if (key === null) return null;
          const name = key.getName();
          return name !== null ? name.bytes() : null;
        };
        const cooked = f(prop.key());
        return new Quasi(true, cooked, slice(v.file(), v.span().shrink(1, 1)));
      }
      break;
    case NodeKind.PatProp:
      if (x2.kind === PartKind.KeyQuasi) {
        const prop = x.value;
        const f = (key: Key | null): Bytes | null => {
          if (key === null) return null;
          const name = key.getName();
          return name !== null ? name.bytes() : null;
        };
        const cooked = f(prop.key());
        return new Quasi(true, cooked, slice(v.file(), v.span().shrink(1, 1)));
      }
      break;
    case NodeKind.EnumMember:
      if (x2.kind === PartKind.KeyQuasi) {
        const member = x.value;
        const f = (key: Key | null): Bytes | null => {
          if (key === null) return null;
          const name = key.getName();
          return name !== null ? name.bytes() : null;
        };
        const cooked = f(member.key());
        return new Quasi(true, cooked, slice(v.file(), v.span().shrink(1, 1)));
      }
      break;
  }
  return null;
}

/** ESTree's `value` of a `JSXText`. Text with decoded entities such as `&amp;` isn't in the source, so it's interned. */
export function jsxTextValue(e: Expr): Bytes | null {
  const jsxTextValue2 = e.jsxTextValue();
  if (jsxTextValue2 === null) return null;
  const bytes = jsxTextValue2.kind === CowKind.Borrowed ? jsxTextValue2.value : intern(e.file, jsxTextValue2.value.bytes()).bytes();
  return bytes;
}

/** The same for whitespace-only text, which `ast` has no node for. */
export function jsxWhitespaceValue(v: VNode): Bytes {
  const isEspree = v.file().language.parser === Parser.Espree;
  const jsxTextValue = jsxTextValueOf(slice(v.file(), v.span()), isEspree);
  if (jsxTextValue.kind === CowKind.Borrowed) {
    const text = jsxTextValue.value;
    return text;
  }
  const text = jsxTextValue.value;
  return intern(v.file(), text.bytes()).bytes();
}

/**
 * oxlint's `value` of a string that's a JSX attribute's value, without braces: the text between the quotes, with
 * `&amp;` and the like left undecoded. Returns `null` if `v` isn't such a string, or the tree isn't for oxlint's
 * rules.
 */
export function rawJsxAttributeString(v: VNode): Bytes | null {
  if (!v.file().language.isOxlint || v.part.kind !== PartKind.Main) return null;
  const expr = v.expr();
  if (expr === null) return null;
  const parent = expr.parent();
  if (parent.kind !== NodeKind.Prop) return null;
  const attribute = parent.value;
  const isBare = attribute.isJsxAttribute() && attribute.key() !== null && expr.jsxContainerSpan() === null;
  return isBare ? slice(v.file(), expr.span().shrink(1, 1)) : null;
}

/** typescript-estree's `#isValidEscape`. */
function hasValidEscapes(raw: Bytes): boolean {
  let rest = raw;
  for (;;) {
    const at = indexOfCharUsize(rest, ch("\\"));
    if (at === null) break;
    const at2 = at + 1;
    if (at2 < rest.length && rest[at2] === ch("u")) {
      const at3 = at + 2;
      if (!(at3 < rest.length && rest[at3] === ch("{"))) {
        const from = at + 2;
        const to = at + 6;
        const bytes = from <= to && to <= rest.length ? cut(rest, from, to) : null;
        if (!(bytes !== null && bytes.every(x => isAsciiHexDigit(x)))) return false;
      }
    } else if (at2 < rest.length && rest[at2] === ch("x")) {
      const from = at + 2;
      const to = at + 4;
      const bytes = from <= to && to <= rest.length ? cut(rest, from, to) : null;
      if (!(bytes !== null && bytes.every(x => isAsciiHexDigit(x)))) return false;
    }
    rest = cut(rest, at + 1);
  }
  return true;
}
