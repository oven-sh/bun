"use on demand";
"use among threads";
import { type Bytes, cut, endsWithText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, unreachable } from "../../../rust/core.ts";
import { numberAbs } from "../../../rust/formatting.ts";
import { floatIn } from "../../../rust/rare.ts";
import { partitionPoint, pinned } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { latin1, letters, subarray, u64 } from "dough";
import { indexOfAny } from "../../bun-core/string/immutable.ts";
import {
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
  TypeParam,
  jsxNamespaceAndName,
} from "../ast/decl.ts";
import { Expr, ExprKindTag } from "../ast/expr.ts";
import { type Iter, hasBom, programSpan, slice, span } from "../ast/index.ts";
import type { Ident, Name } from "../ast/name.ts";
import {
  type FromFrom,
  astNodeNodeFrom,
  nodeAsExpr,
  nodeAsFunc,
  nodeAsStmt,
  nodeAsType,
  nodeEq,
  nodeFile,
  nodeHash,
  nodeParent,
  nodeSpan,
} from "../ast/node.ts";
import { type Pat, type PatElem, PatKindTag } from "../ast/pat.ts";
import { type Stmt, StmtKindTag } from "../ast/stmt.ts";
import { type EntityName, type TupleElem, TypeKindTag, TypeNode } from "../ast/ty.ts";
import { type Node, NodeKind } from "../ast/walk.ts";
import type { Field } from "./field.ts";
import { Dialect, dialectOf, nodeTypeField } from "./index.ts";
import {
  aboveChain,
  aboveExpr,
  aboveMainOfExpr,
  aboveMainOfStmt,
  aboveParam,
  aboveStmt,
  aboveType,
  descend,
  functionNode,
  importType,
  mappedType,
} from "./parent.ts";
import { NodeType, nodeTypeFields } from "./schema.ts";
import { type LintValue, Nodes, ValueKind } from "./value.ts";
import { moduleDepth } from "./views.ts";
import type { Fields } from "../js-plugin/ast.ts";
import type { Eslint8 } from "../linter/config/eslintrc.ts";
import type { File } from "../runner.ts";
import { Span } from "../span.ts";
import { type TokensToken, firstToken_SpanSpan, lastToken_SpanSpan, skipTrivia } from "../tokens/index.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import {
  BinOp,
  type ExprId,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_EXPORT,
  FnKind,
  MemberKind,
  PropKind,
  UnOp,
} from "../../sema/hir.ts";

const NODE_TYPE_TABLE: Inline<Lasting<NodeType[]>, 10> = [39, 46, 150, 45, 45, 45, 45, 45, 45, 49];
const TYPE_TYPE_TABLE: Inline<Lasting<NodeType[]>, 14> = [108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 121, 120];

function equalsPart(part: Part, part2: Part): boolean {
  switch (part.kind) {
    case PartKind.Main:
      return part2.kind === PartKind.Main;
    case PartKind.Export:
      return part2.kind === PartKind.Export;
    case PartKind.Chain:
      return part2.kind === PartKind.Chain;
    case PartKind.Container:
      return part2.kind === PartKind.Container;
    case PartKind.Annotation:
      return part2.kind === PartKind.Annotation;
    case PartKind.Heritage:
      return part2.kind === PartKind.Heritage;
    case PartKind.Name:
      return part2.kind === PartKind.Name;
    case PartKind.Key:
      return part2.kind === PartKind.Key;
    case PartKind.KeyQuasi:
      return part2.kind === PartKind.KeyQuasi;
    case PartKind.KeyNamespace:
      return part2.kind === PartKind.KeyNamespace;
    case PartKind.KeyName:
      return part2.kind === PartKind.KeyName;
    case PartKind.Property:
      return part2.kind === PartKind.Property;
    case PartKind.Meta:
      return part2.kind === PartKind.Meta;
    case PartKind.Body:
      return part2.kind === PartKind.Body;
    case PartKind.Catch:
      return part2.kind === PartKind.Catch;
    case PartKind.TypeParams:
      return part2.kind === PartKind.TypeParams;
    case PartKind.TypeArgs:
      return part2.kind === PartKind.TypeArgs;
    case PartKind.Source:
      return part2.kind === PartKind.Source;
    case PartKind.Reference:
      return part2.kind === PartKind.Reference;
    case PartKind.DefaultSpecifier:
      return part2.kind === PartKind.DefaultSpecifier;
    case PartKind.DefaultLocal:
      return part2.kind === PartKind.DefaultLocal;
    case PartKind.NamespaceSpecifier:
      return part2.kind === PartKind.NamespaceSpecifier;
    case PartKind.NamespaceLocal:
      return part2.kind === PartKind.NamespaceLocal;
    case PartKind.Imported:
      return part2.kind === PartKind.Imported;
    case PartKind.Local:
      return part2.kind === PartKind.Local;
    case PartKind.Exported:
      return part2.kind === PartKind.Exported;
    case PartKind.Inner:
      return part2.kind === PartKind.Inner;
    case PartKind.Value:
      return part2.kind === PartKind.Value;
    case PartKind.Rest:
      return part2.kind === PartKind.Rest;
    case PartKind.Named:
      return part2.kind === PartKind.Named;
    case PartKind.Optional:
      return part2.kind === PartKind.Optional;
    case PartKind.Literal:
      return part2.kind === PartKind.Literal;
    case PartKind.LiteralArgument:
      return part2.kind === PartKind.LiteralArgument;
    case PartKind.Operand:
      return part2.kind === PartKind.Operand;
    case PartKind.ImportType:
      return part2.kind === PartKind.ImportType;
    case PartKind.Argument:
      return part2.kind === PartKind.Argument;
    case PartKind.Options:
      return part2.kind === PartKind.Options;
    case PartKind.OptionsProperty:
      return part2.kind === PartKind.OptionsProperty;
    case PartKind.OptionsKey:
      return part2.kind === PartKind.OptionsKey;
    case PartKind.OptionsValue:
      return part2.kind === PartKind.OptionsValue;
    case PartKind.ConstType:
      return part2.kind === PartKind.ConstType;
    case PartKind.ConstName:
      return part2.kind === PartKind.ConstName;
    case PartKind.Opening:
      return part2.kind === PartKind.Opening;
    case PartKind.Closing:
      return part2.kind === PartKind.Closing;
    case PartKind.NonNull:
      return part2.kind === PartKind.NonNull && part.value === part2.value;
    case PartKind.Whitespace:
      return part2.kind === PartKind.Whitespace && part.value === part2.value;
    case PartKind.Quasi:
      return part2.kind === PartKind.Quasi && part.value === part2.value;
    case PartKind.Decorator:
      return part2.kind === PartKind.Decorator && part.value === part2.value;
    case PartKind.Attribute:
      return part2.kind === PartKind.Attribute && part.value === part2.value;
    case PartKind.AttributeKey:
      return part2.kind === PartKind.AttributeKey && part.value === part2.value;
    case PartKind.Qualified:
      return part2.kind === PartKind.Qualified && part.value === part2.value;
    case PartKind.MemberName:
      return part2.kind === PartKind.MemberName && part.value === part2.value;
    case PartKind.NamePart:
      return part2.kind === PartKind.NamePart && part.value === part2.value;
  }
}

/**
 * A node of the ESTree that ESLint's parser would produce for the file.
 *
 * That tree is never built. A `VNode` is a `ast` node plus the `Part` of it that's meant, and everything
 * about it is computed from those on demand. Two `VNode`s are equal if they're the same ESTree node.
 */
export class VNode implements Value {
  constructor(
    readonly base: Node,
    readonly part: Part,
  ) {}

  equals(y: VNode): boolean {
    return nodeEq(this.base, y.base) && equalsPart(this.part, y.part);
  }

  eq(other: VNode): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    nodeHash(this.base, state);
    partHash(this.part, state);
  }

  emit(sink: Pinned<Fields>): void {
    sink.node(this);
  }

  /** Returns the value of `field`, or `Value.Undefined` if the node has no such field. */
  field(field: Field): LintValue {
    const entry = nodeTypeField(this.nodeType(), field);
    if (entry !== null && entry.isIn(this.dialect())) return entry.get(this);
    return { kind: ValueKind.Undefined };
  }

  static new<U extends FromFrom>(base: U, part: Part): VNode {
    return new VNode(astNodeNodeFrom(base), part);
  }

  static newNode(base: Node, part: Part): VNode {
    return new VNode(base, part);
  }

  /** Returns the node that has this node's qualified name as a field. */
  ownerOfName(): VNode {
    const base = this.base;
    if (base.kind === NodeKind.Type) {
      if (VNode.isHeritage(base.value)) return this.with({ kind: PartKind.Heritage });
    }
    if (base.kind === NodeKind.Type) return importType(base.value);
    return this.with({ kind: PartKind.Main });
  }

  /** Returns another part of the same `ast` node. */
  with(part: Part): VNode {
    return new VNode(this.base, part);
  }

  /** Returns the number of names in this node's qualified name. */
  nameLen(): u32 {
    const stmt = nodeAsStmt(this.base);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Module) {
      const module = stmtKind.value;
      return moduleDepth(module) >>> 0;
    }
    const entityName = this.entityName();
    return entityName !== null ? entityName.len() >>> 0 : 0;
  }

  static program(file: File): VNode {
    return VNode.new(file, { kind: PartKind.Main });
  }

  /** Returns the node for the names up to and including index `i`, which isn't 0. */
  namesThrough(i: u32): VNode {
    const base = this.base;
    if (base.kind === NodeKind.Type) {
      if (VNode.isHeritage(base.value)) return this.with({ kind: PartKind.MemberName, value: i });
    }
    return this.with({ kind: PartKind.Qualified, value: i });
  }

  file(): File {
    return nodeFile(this.base);
  }

  dialect(): Dialect {
    "use inline";
    return dialectOf(this.file());
  }

  /** ESTree's `parent`. `null` for the `Program`. */
  parent(): VNode | null {
    const main = this.with({ kind: PartKind.Main });
    const { base: x, part } = this;
    switch (x.kind) {
      case NodeKind.File:
        return null;
    }
    if (part.kind === PartKind.KeyQuasi || part.kind === PartKind.KeyNamespace || part.kind === PartKind.KeyName) {
      // Parts that work the same for every kind of base node.
      return this.with({ kind: PartKind.Key });
    }
    if (part.kind === PartKind.Key) return main;
    if (part.kind === PartKind.AttributeKey) return this.with({ kind: PartKind.Attribute, value: part.value });
    switch (x.kind) {
      case NodeKind.Type:
        if (part.kind === PartKind.Attribute) return this.with({ kind: PartKind.OptionsValue });
        break;
    }
    if (part.kind === PartKind.Attribute) return main;
    if (part.kind === PartKind.NamePart && part.value === 0 && this.nameLen() <= 1) return this.ownerOfName();
    if (part.kind === PartKind.NamePart) {
      const i = part.value;
      return this.namesThrough(Math.max(i, 1));
    }
    if (part.kind === PartKind.Qualified || part.kind === PartKind.MemberName) {
      const i = part.value;
      if ((i + 1) >>> 0 >= this.nameLen()) return this.ownerOfName();
    }
    if (part.kind === PartKind.Qualified || part.kind === PartKind.MemberName) {
      const i = part.value;
      return this.namesThrough((i + 1) >>> 0);
    }
    switch (x.kind) {
      case NodeKind.Param:
        if (part.kind === PartKind.Decorator) {
          const param = x.value;
          return VNode.fromParam(param);
        }
        break;
    }
    if (part.kind === PartKind.Decorator) return main;
    switch (x.kind) {
      case NodeKind.Expr: {
        const e = x.value;
        const part2 = part as Part;
        switch (part2.kind) {
          case PartKind.Main:
            return aboveMainOfExpr(e);
          case PartKind.Chain:
            return aboveChain(e);
          case PartKind.Container:
            return aboveExpr(e);
          case PartKind.ConstName:
            return this.with({ kind: PartKind.ConstType });
          case PartKind.NonNull: {
            const i = part2.value;
            const x = i + 1;
            const all = e.file.hir.nonNullEnds;
            const allX = all.length === 0;
            let ends: Lasting<[ExprId, u32][]>;
            if (allX) {
              ends = all;
            } else {
              const first = partitionPoint(all, 0, all.length, it => it[0] < e.id);
              const count = partitionPoint(all, first, all.length, it => it[0] === e.id);
              ends = subarray(all, first, first + count);
            }
            const start = e.span().start;
            const nonNullEnds = e.file.hir.nonNullEnds;
            const nonNullEndsX = nonNullEnds.length === 0;
            let ends2: Lasting<[ExprId, u32][]>;
            if (nonNullEndsX) {
              ends2 = nonNullEnds;
            } else {
              const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, it => it[0] < e.id);
              const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, it => it[0] === e.id);
              ends2 = subarray(nonNullEnds, first, first + count);
            }
            const start2 = e.span().start;
            if (x < ends2.length) return this.with({ kind: PartKind.NonNull, value: (i + 1) >>> 0 });
            break;
          }
          case PartKind.TypeArgs:
            if (e.kind().kind === ExprKindTag.Jsx) return this.with({ kind: PartKind.Opening });
            break;
        }
        return main;
      }
      case NodeKind.Stmt: {
        const statement = x.value;
        switch ((part as Part).kind) {
          case PartKind.Main:
            return aboveMainOfStmt(statement);
          case PartKind.Export:
            return aboveStmt(statement);
          case PartKind.DefaultLocal:
            return this.with({ kind: PartKind.DefaultSpecifier });
          case PartKind.NamespaceLocal:
            return this.with({ kind: PartKind.NamespaceSpecifier });
          case PartKind.Source:
            if (statement.kind().kind === StmtKindTag.ImportEquals) return this.with({ kind: PartKind.Reference });
            break;
        }
        return main;
      }
      case NodeKind.Func: {
        if (part.kind === PartKind.Main) {
          const func = x.value;
          const owner = func.owner();
          if (owner.kind === NodeKind.Stmt) {
            const statement = owner.value;
            return aboveMainOfStmt(statement);
          }
          if (owner.kind === NodeKind.Expr) return aboveChain(owner.value);
          return VNode.newNode(owner, { kind: PartKind.Main });
        }
        const func = x.value;
        return functionNode(func);
      }
      case NodeKind.Class:
        if (part.kind === PartKind.Main) {
          const class_ = x.value;
          const owner = class_.owner();
          if (owner.kind === NodeKind.Stmt) {
            const statement = owner.value;
            return aboveMainOfStmt(statement);
          }
          if (owner.kind === NodeKind.Expr) return aboveChain(owner.value);
          return VNode.newNode(owner, { kind: PartKind.Main });
        }
        return main;
      case NodeKind.Member: {
        const member = x.value;
        const parent = member.parent();
        if (parent.kind === NodeKind.Type) return VNode.newNode(parent, { kind: PartKind.Main });
        return VNode.newNode(parent, { kind: PartKind.Body });
      }
      case NodeKind.Prop: {
        const prop = x.value;
        const parent = prop.parent();
        if (parent.kind === NodeKind.Expr && prop.isJsxAttribute()) {
          const owner = parent.value;
          return VNode.new(owner, { kind: PartKind.Opening });
        }
        return VNode.newNode(parent, { kind: PartKind.Main });
      }
      case NodeKind.PatProp: {
        if (part.kind === PartKind.Value) return main;
        const prop = x.value;
        return VNode.newNode(prop.parent(), { kind: PartKind.Main });
      }
      case NodeKind.PatElem: {
        const element = x.value;
        return VNode.newNode(element.parent(), { kind: PartKind.Main });
      }
      case NodeKind.Pat: {
        const pat = x.value;
        const parent = pat.parent();
        switch (parent.kind) {
          case NodeKind.VarDecl: {
            const declaration = parent.value;
            const declarationParent = declaration.parent();
            if (declarationParent.kind === NodeKind.Stmt && declarationParent.value.kind().kind === StmtKindTag.Try) {
              const statement = declarationParent.value;
              return VNode.new(statement, { kind: PartKind.Catch });
            }
            return VNode.new(declaration, { kind: PartKind.Main });
          }
          case NodeKind.Param: {
            const param = parent.value;
            if (param.isRest() || param.default() !== null) return VNode.new(param, { kind: PartKind.Inner });
            const parentParam = parent.value;
            if (VNode.hasKeywords(parentParam)) return VNode.new(parentParam, { kind: PartKind.Main });
            const param2 = parent.value;
            return aboveParam(param2);
          }
          case NodeKind.PatProp: {
            const prop = parent.value;
            if (prop.default() !== null) return VNode.new(prop, { kind: PartKind.Value });
            break;
          }
          case NodeKind.PatElem: {
            const element = parent.value;
            if (!element.isRest() && element.default() === null) return VNode.newNode(element.parent(), { kind: PartKind.Main });
            break;
          }
          case NodeKind.File:
            return null;
        }
        return VNode.newNode(parent, { kind: PartKind.Main });
      }
      case NodeKind.Param: {
        if (part.kind === PartKind.Inner) {
          const param = x.value;
          if (VNode.hasKeywords(param)) return main;
        }
        const param = x.value;
        return aboveParam(param);
      }
      case NodeKind.TypeParam: {
        if (part.kind === PartKind.Name) {
          const param = x.value;
          const mapped = mappedType(param);
          if (mapped !== null) return VNode.new(mapped, { kind: PartKind.Main });
          return main;
        }
        const param = x.value;
        const parent = param.parent();
        if (parent.kind === NodeKind.Type) return VNode.newNode(parent, { kind: PartKind.Main });
        return VNode.newNode(parent, { kind: PartKind.TypeParams });
      }
      case NodeKind.EnumMember: {
        const member = x.value;
        return VNode.newNode(member.parent(), { kind: PartKind.Body });
      }
      case NodeKind.TupleElem: {
        if (part.kind === PartKind.Name) return this.with({ kind: PartKind.Named });
        if (part.kind === PartKind.Named || part.kind === PartKind.Optional) {
          const element = x.value;
          if (element.isRest()) return this.with({ kind: PartKind.Rest });
        }
        const element = x.value;
        return VNode.newNode(element.parent(), { kind: PartKind.Main });
      }
      case NodeKind.Type: {
        const ty = x.value;
        switch ((part as Part).kind) {
          case PartKind.Main:
            if (VNode.isAnnotated(ty)) return this.with({ kind: PartKind.Annotation });
            return aboveType(ty);
          case PartKind.Annotation: {
            const parent = ty.parent();
            switch (parent.kind) {
              case NodeKind.Param: {
                const param = parent.value;
                if (param.isRest()) return VNode.new(param, { kind: PartKind.Inner });
                const parentParam = parent.value;
                return VNode.new(parentParam.pat(), { kind: PartKind.Main });
              }
              case NodeKind.VarDecl: {
                const declaration = parent.value;
                return VNode.new(declaration.pat(), { kind: PartKind.Main });
              }
              case NodeKind.Func: {
                const func = parent.value;
                return functionNode(func);
              }
              default:
                return VNode.newNode(parent, { kind: PartKind.Main });
            }
          }
          case PartKind.Heritage:
            return VNode.newNode(ty.parent(), { kind: PartKind.Main });
          case PartKind.TypeArgs:
            if (VNode.isHeritage(ty)) return this.with({ kind: PartKind.Heritage });
            return importType(ty);
          case PartKind.Source:
          case PartKind.Options:
          case PartKind.Argument:
            return importType(ty);
          case PartKind.Quasi:
            if (ty.asTemplate() === null) return this.with({ kind: PartKind.Literal });
            break;
          case PartKind.LiteralArgument:
            return this.with({ kind: PartKind.Literal });
          case PartKind.OptionsProperty:
            return this.with({ kind: PartKind.Options });
          case PartKind.OptionsKey:
          case PartKind.OptionsValue:
            return this.with({ kind: PartKind.OptionsProperty });
        }
        return main;
      }
    }
    if (part.kind === PartKind.Main) {
      // `VarDecl`, `Case`, `ImportSpec`, `ExportSpec`
      return VNode.newNode(nodeParent(this.base), { kind: PartKind.Main });
    }
    return main;
  }

  /** Returns the node for `e`, including every wrapper node that ESTree puts around it. `null` for a hole. */
  static fromExpr(e: Expr): VNode | null {
    "use inline";
    if (e.jsxContainerSpan() !== null) return VNode.new(e, { kind: PartKind.Container });
    return VNode.inContainer(e);
  }

  /** Returns the node for `e` without the JSX braces. */
  static inContainer(e: Expr): VNode | null {
    switch (e.tag()) {
      case ExprTag.Missing:
        return null;
      case ExprTag.Dot:
      case ExprTag.Index:
      case ExprTag.Call:
      case ExprTag.NonNull:
        if (e.isChainRoot()) return VNode.new(e, { kind: PartKind.Chain });
        break;
    }
    return VNode.mainOfExpr(e);
  }

  static mainOfExpr(e: Expr): VNode {
    const kind = e.kind();
    if (kind.kind === ExprKindTag.Fn) {
      const func = kind.value;
      return VNode.new(func, { kind: PartKind.Main });
    }
    if (kind.kind === ExprKindTag.Class) {
      const class_ = kind.value;
      return VNode.new(class_, { kind: PartKind.Main });
    }
    return VNode.new(e, { kind: PartKind.Main });
  }

  /** True if `statement` is a declaration after `export`. */
  static isExportedDeclaration(statement: Stmt): boolean {
    switch (statement.kind().kind) {
      case StmtKindTag.Fn:
      case StmtKindTag.Var:
      case StmtKindTag.Class:
      case StmtKindTag.TypeAlias:
      case StmtKindTag.Interface:
      case StmtKindTag.Enum:
      case StmtKindTag.Module:
      case StmtKindTag.ImportEquals:
        break;
      default:
        return false;
    }
    let found: u32 | null = null;
    for (const modifier of statement.modifiers().each(Modifier)) {
      const flag = modifier.flag();
      if (flag !== 0) {
        found = flag;
        break;
      }
    }
    return found === FLAGS_EXPORT;
  }

  static fromStmt(statement: Stmt): VNode {
    "use inline";
    if (VNode.isExportedDeclaration(statement)) return VNode.new(statement, { kind: PartKind.Export });
    return VNode.mainOfStmt(statement);
  }

  static mainOfStmt(statement: Stmt): VNode {
    const kind = statement.kind();
    if (kind.kind === StmtKindTag.Fn) {
      const func = kind.value;
      return VNode.new(func, { kind: PartKind.Main });
    }
    if (kind.kind === StmtKindTag.Class) {
      const class_ = kind.value;
      return VNode.new(class_, { kind: PartKind.Main });
    }
    return VNode.new(statement, { kind: PartKind.Main });
  }

  /** Returns the node for a statement in the head of a `for`. */
  static fromForHead(head: Stmt): VNode | null {
    const kind = head.kind();
    if (kind.kind === StmtKindTag.Expr) return VNode.fromExpr(kind.value);
    return VNode.new(head, { kind: PartKind.Main });
  }

  static fromType(ty: TypeNode): VNode {
    return VNode.new(ty, { kind: PartKind.Main });
  }

  static annotation(ty: TypeNode): VNode {
    return VNode.new(ty, { kind: PartKind.Annotation });
  }

  static fromPat(pat: Pat): VNode | null {
    "use inline";
    return pat.kind().kind !== PatKindTag.Missing ? VNode.new(pat, { kind: PartKind.Main }) : null;
  }

  static hasKeywords(param: Param): boolean {
    return param.modifiers().some(Modifier, modifier => modifier.decorator() === null);
  }

  static fromParam(param: Param): VNode {
    "use inline";
    if (VNode.hasKeywords(param)) return VNode.new(param, { kind: PartKind.Main });
    return VNode.innerOfParam(param);
  }

  static innerOfParam(param: Param): VNode {
    if (param.isRest() || param.default() !== null) return VNode.new(param, { kind: PartKind.Inner });
    return VNode.new(param.pat(), { kind: PartKind.Main });
  }

  static fromPatElem(element: PatElem): VNode | null {
    const pat = element.pat();
    if (pat === null) return null;
    return element.isRest() || element.default() !== null
      ? VNode.new(element, { kind: PartKind.Main })
      : VNode.new(pat, { kind: PartKind.Main });
  }

  static fromTupleElem(element: TupleElem): VNode {
    if (element.isRest()) return VNode.new(element, { kind: PartKind.Rest });
    return VNode.inRest(element);
  }

  /** Returns the node for `element` without its `...`. */
  static inRest(element: TupleElem): VNode {
    if (element.getName() !== null) return VNode.new(element, { kind: PartKind.Named });
    if (element.isOptional()) return VNode.new(element, { kind: PartKind.Optional });
    return VNode.fromType(element.ty());
  }

  /** Calls `visit` with each child, in ESLint's traversal order. */
  forEachChild(visit: (a: VNode) => void): void {
    const dialect = this.dialect();
    for (const entry of nodeTypeFields(this.nodeType())) {
      if (!entry.isChild) break;
      if (!entry.isIn(dialect)) continue;
      const value = entry.get(this);
      if (value.kind === ValueKind.Node) {
        const child = value.value;
        visit(child);
      } else if (value.kind === ValueKind.Nodes) {
        const children = pinned(value.value.copy());
        const iterator = pinned(children.copy());
        for (let next = iterator.next(); next !== undefined; next = iterator.next()) {
          if (next === null) continue;
          visit(next);
        }
      }
    }
  }

  /** Returns the `key` of `owner`. */
  static fromKey<U extends FromFrom>(owner: U, key: Key): VNode | null {
    const kind = key.kind;
    if (kind.kind === KeyKindTag.Computed) return VNode.fromExpr(kind.value);
    return VNode.new(owner, { kind: PartKind.Key });
  }

  /** Returns the node for the whole `A.B.C` in `owner`, which has `len` names. */
  static fromEntityName(owner: Node, len: usize, isMember: boolean): VNode | null {
    if (len < 1) return null;
    const last = (len - 1) >>> 0;
    return VNode.newNode(
      owner,
      last === 0
        ? { kind: PartKind.NamePart, value: 0 }
        : isMember
          ? { kind: PartKind.MemberName, value: last }
          : { kind: PartKind.Qualified, value: last },
    );
  }

  /**
   * Calls `visit` with each ESTree node made from `node`, an outer node before the nodes inside it. Over all the
   * nodes of a file, that's every ESTree node exactly once. `visit` also gets the node's type, which is already
   * known here.
   */
  static forEachWithTypeAt(node: Node, visit: (a: VNode, b: NodeType) => void): void {
    // A node's parts form their own tree, except where the outermost part is missing.
    switch (node.kind) {
      case NodeKind.File: {
        const file = node.value;
        const v: VNode | null = VNode.program(file);
        if (v !== null && nodeEq(v.base, node)) descend(v, visit);
        return;
      }
      case NodeKind.Expr: {
        const e = node.value;
        const kind = e.kind();
        let isOperandOfComma: boolean = kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma && !e.isParenthesized();
        if (isOperandOfComma) {
          const parent = e.parent();
          done: {
            if (parent.kind === NodeKind.Expr) {
              const above = parent.value;
              const kind = above.kind();
              if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma && kind.left.eq2(e)) {
                isOperandOfComma = true;
                break done;
              }
            }
            isOperandOfComma = false;
          }
        }
        if (!isOperandOfComma) {
          const v = VNode.fromExpr(e);
          if (v !== null && nodeEq(v.base, node)) descend(v, visit);
        }
        // Nothing calls this with the placeholder in `{}`, so its nodes are visited here, with the element.
        const kind2 = e.kind();
        if (kind2.kind === ExprKindTag.Jsx) {
          const jsx = kind2.value;
          const iterator: Pinned<Iter<Prop>> = jsx.attrs().iter();
          const children: Pinned<Iter<Expr>> = jsx.children().iter();
          for (let empty: Expr | null = children.next(Expr); empty !== null; empty = children.next(Expr)) {
            if (!empty.isMissing()) continue;
            const fromExpr = VNode.fromExpr(empty);
            const all: Lasting<VNode[]> = fromExpr !== null ? [fromExpr] : [];
            for (const item of all) descend(item, visit);
          }
          for (let next: Prop | null = iterator.next(Prop); next !== null; next = iterator.next(Prop)) {
            const empty = next.value();
            if (empty === null) continue;
            if (!empty.isMissing()) continue;
            const fromExpr = VNode.fromExpr(empty);
            const all: Lasting<VNode[]> = fromExpr !== null ? [fromExpr] : [];
            for (const item of all) descend(item, visit);
          }
          return;
        }
        return;
      }
      case NodeKind.Stmt: {
        const statement = node.value;
        const v = VNode.fromStmt(statement);
        const v2 = v as VNode | null;
        if (v2 !== null && nodeEq(v2.base, node)) descend(v2, visit);
        return;
      }
      case NodeKind.Func: {
        const func = node.value;
        if (nodeEq(functionNode(func).base, node)) {
          const v: VNode | null = VNode.new(func, { kind: PartKind.Main });
          if (v !== null && nodeEq(v.base, node)) descend(v, visit);
          return;
        }
        const v = func.typeParams().first(TypeParam) !== null ? VNode.new(func, { kind: PartKind.TypeParams }) : null;
        if (v !== null && nodeEq(v.base, node)) descend(v, visit);
        return;
      }
      case NodeKind.Param: {
        const param = node.value;
        const outermost = VNode.fromParam(param);
        if (nodeEq(outermost.base, node)) {
          const v: VNode | null = outermost;
          if (v !== null && nodeEq(v.base, node)) descend(v, visit);
          return;
        }
        const iterator = pinned(Nodes.decorators(param, param.modifiers()));
        for (let next: VNode | null | undefined = iterator.next(); next !== undefined; next = iterator.next()) {
          if (next !== null && nodeEq(next.base, node)) descend(next, visit);
        }
        return;
      }
      case NodeKind.TypeParam: {
        const param = node.value;
        if (mappedType(param) !== null) {
          const v: VNode | null = VNode.new(param, { kind: PartKind.Name });
          if (v !== null && nodeEq(v.base, node)) descend(v, visit);
          return;
        }
        const v: VNode | null = VNode.new(param, { kind: PartKind.Main });
        if (v !== null && nodeEq(v.base, node)) descend(v, visit);
        return;
      }
      case NodeKind.VarDecl: {
        const declaration = node.value;
        const parent = declaration.parent();
        if (!(parent.kind === NodeKind.Stmt && parent.value.kind().kind === StmtKindTag.Try)) {
          const v: VNode | null = VNode.new(declaration, { kind: PartKind.Main });
          if (v !== null && nodeEq(v.base, node)) descend(v, visit);
          return;
        }
        return;
      }
      case NodeKind.Type: {
        const ty = node.value;
        const v = VNode.isAnnotated(ty)
          ? VNode.annotation(ty)
          : VNode.isHeritage(ty)
            ? VNode.new(ty, { kind: PartKind.Heritage })
            : VNode.fromType(ty);
        const v2 = v as VNode | null;
        if (v2 !== null && nodeEq(v2.base, node)) descend(v2, visit);
        return;
      }
      case NodeKind.Pat: {
        const pat = node.value;
        const v = VNode.fromPat(pat);
        if (v !== null && nodeEq(v.base, node)) descend(v, visit);
        return;
      }
      case NodeKind.PatElem: {
        const element = node.value;
        const v = VNode.fromPatElem(element);
        if (v !== null && nodeEq(v.base, node)) descend(v, visit);
        return;
      }
      case NodeKind.TupleElem: {
        const element = node.value;
        const v = VNode.fromTupleElem(element);
        const v2 = v as VNode | null;
        if (v2 !== null && nodeEq(v2.base, node)) descend(v2, visit);
        return;
      }
      default: {
        const v = VNode.newNode(node, { kind: PartKind.Main });
        const v2 = v as VNode | null;
        if (v2 !== null && nodeEq(v2.base, node)) descend(v2, visit);
        return;
      }
    }
  }

  expr(): Expr | null {
    "use inline";
    return nodeAsExpr(this.base);
  }

  stmt(): Stmt | null {
    "use inline";
    return nodeAsStmt(this.base);
  }

  ty(): TypeNode | null {
    "use inline";
    return nodeAsType(this.base);
  }

  func(): Func | null {
    "use inline";
    return nodeAsFunc(this.base);
  }

  modifier(): Modifier | null {
    const part = this.part;
    if (part.kind === PartKind.Decorator) {
      const id = part.value;
      return Modifier.some(this.file(), id);
    }
    return null;
  }

  attribute(): Prop | null {
    const part = this.part;
    if (part.kind === PartKind.Attribute || part.kind === PartKind.AttributeKey) {
      const id = part.value;
      return Prop.some(this.file(), id);
    }
    return null;
  }

  /** Returns the `n`th namespace of `namespace A.B.C`, counting from 0. */
  static nestedModule(module: Module, n: u32): Module | null {
    const ref: Gc<Ref<[u32, u32]>> = new Ref<[u32, u32]>([0, n]);
    const from = ref.value[0];
    const end = ref.value[1];
    let sum: Module | null = module;
    for (let item = from; item < end; item++) {
      if (sum === null) break;
      sum = sum.nested();
    }
    return sum;
  }

  /** Returns the qualified name that this node's `NamePart`, `Qualified` and `MemberName` parts belong to. */
  entityName(): EntityName | null {
    const base = this.base;
    if (base.kind === NodeKind.Type) {
      const kind = base.value.kind();
      if (kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Import) return kind.name;
      return null;
    }
    if (base.kind === NodeKind.Stmt) {
      const statement = base.value;
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.ImportEquals) {
        const import_ = kind.value;
        const target = import_.target();
        if (target.kind === ImportEqualsTargetKind.Entity) return target.value;
        return null;
      }
      return null;
    }
    return null;
  }

  /** Returns the span of the name at index `i` of this node's qualified name. */
  namePartSpan(i: u32): Span | null {
    const stmt = nodeAsStmt(this.base);
    const stmtKind = stmt !== null ? stmt.kind() : null;
    if (stmtKind !== null && stmtKind.kind === StmtKindTag.Module) {
      const module = stmtKind.value;
      const nestedModule = VNode.nestedModule(module, i);
      if (nestedModule === null) return null;
      return nestedModule.nameSpan();
    }
    const entityName = this.entityName();
    if (entityName === null) return null;
    const ident = entityName.get(i);
    if (ident === null) return null;
    return ident.span();
  }

  /** True if `ty` is an element of an interface's `extends` or a class's `implements`. */
  static isHeritage(ty: TypeNode): boolean {
    const kind = ty.kind();
    if (!(kind.kind === TypeKindTag.Ref || kind.kind === TypeKindTag.Heritage)) return false;
    const parent = ty.parent();
    if (parent.kind === NodeKind.Stmt) {
      const statement = parent.value;
      if (statement.kind().kind === StmtKindTag.Interface) return true;
      return false;
    }
    if (parent.kind === NodeKind.Class) {
      const class_ = parent.value;
      const implements2 = class_.implements().first(TypeNode);
      return implements2 !== null && implements2.span().start <= ty.span().start;
    }
    return false;
  }

  /** True if ESTree wraps the type `ty` in a `TSTypeAnnotation`. */
  static isAnnotated(ty: TypeNode): boolean {
    const parent = ty.parent();
    switch (parent.kind) {
      case NodeKind.Param:
      case NodeKind.VarDecl:
      case NodeKind.Member:
      case NodeKind.Func:
        return true;
      case NodeKind.Type: {
        const parent2 = parent.value;
        if (parent2.kind().kind === TypeKindTag.Predicate) return true;
        return false;
      }
      default:
        return false;
    }
  }

  /** Returns the token, if this node is made from a single token. */
  leaf(): [Leaf, Span] | null {
    const file = this.file();
    const { base: x, part: x2 } = this;
    matched: {
      switch (x.kind) {
        case NodeKind.Expr:
          if (x2.kind === PartKind.Main) {
            const e = x.value;
            const kind = e.kind();
            let leaf: Leaf;
            switch (kind.kind) {
              case ExprKindTag.Ident: {
                if (e.isJsxTagName()) {
                  leaf = { kind: LeafKind.JsxIdentifier };
                  break;
                }
                const name = kind.value;
                leaf = { kind: LeafKind.Identifier, value: name.bytes() };
                break;
              }
              case ExprKindTag.This:
                if (e.isJsxTagName()) {
                  leaf = { kind: LeafKind.JsxIdentifier };
                  break;
                }
                return null;
              case ExprKindTag.PrivateIdentifier: {
                const name = kind.value;
                leaf = { kind: LeafKind.Private, value: name.bytes() };
                break;
              }
              case ExprKindTag.Null:
                leaf = { kind: LeafKind.Null };
                break;
              case ExprKindTag.True:
                leaf = { kind: LeafKind.Bool, value: true };
                break;
              case ExprKindTag.False:
                leaf = { kind: LeafKind.Bool, value: false };
                break;
              case ExprKindTag.Number:
                leaf = { kind: LeafKind.Number, value: kind.value };
                break;
              case ExprKindTag.BigInt: {
                const digits = kind.value;
                leaf = { kind: LeafKind.BigInt, value: digits.bytes() };
                break;
              }
              case ExprKindTag.Regex: {
                const regex = kind.value;
                leaf = { kind: LeafKind.Regex, pattern: regex.pattern(), flags: regex.flags() };
                break;
              }
              case ExprKindTag.String:
                if (e.isJsxText()) return null;
                if (e.isJsxTagName()) {
                  if (jsxNamespaceAndName(file, e.span().start) !== null) return null;
                  leaf = { kind: LeafKind.JsxIdentifier };
                  break;
                }
                leaf = { kind: LeafKind.String, value: kind.value.bytes() };
                break;
              default:
                return null;
            }
            return [leaf, e.span()];
          }
          if (x2.kind === PartKind.Property || x2.kind === PartKind.Meta) {
            const e = x.value;
            const isProperty = this.part.kind === PartKind.Property;
            const kind = e.kind();
            switch (kind.kind) {
              case ExprKindTag.Dot: {
                const name = kind.name;
                if (e.isJsxTagName()) return [{ kind: LeafKind.JsxIdentifier }, name.span()];
                return leafIdent(kind.name);
              }
              case ExprKindTag.ImportMeta:
              case ExprKindTag.NewTarget: {
                const metaPropertySpans = e.metaPropertySpans();
                if (metaPropertySpans === null) return null;
                const [meta, property] = metaPropertySpans;
                const span = isProperty ? property : meta;
                return [{ kind: LeafKind.Identifier, value: slice(file, span) }, span];
              }
              case ExprKindTag.String: {
                // `a:b`
                const namespaceAndName = jsxNamespaceAndName(file, e.span().start);
                if (namespaceAndName === null) return null;
                const [namespace, name] = namespaceAndName;
                return [{ kind: LeafKind.JsxIdentifier }, isProperty ? name : namespace];
              }
              default:
                return null;
            }
            break matched;
          }
          if (x2.kind === PartKind.ConstName) {
            const span = x.value.constKeywordSpan();
            if (span === null) return null;
            return [{ kind: LeafKind.Identifier, value: slice(file, span) }, span];
          }
          break;
        case NodeKind.Prop:
          if (x2.kind === PartKind.KeyNamespace || x2.kind === PartKind.KeyName) {
            const prop = x.value;
            const propKey = prop.key();
            if (propKey === null) return null;
            const namespaceAndName = jsxNamespaceAndName(file, propKey.span(file).start);
            if (namespaceAndName === null) return null;
            const [namespace, name] = namespaceAndName;
            return [{ kind: LeafKind.JsxIdentifier }, this.part.kind === PartKind.KeyName ? name : namespace];
          }
          if (x2.kind === PartKind.Key) {
            const prop = x.value;
            const propKey = prop.key();
            if (propKey === null) return null;
            const found = leafKey(file, propKey);
            if (found === null) return null;
            const isNamespaced = found[0].kind === LeafKind.JsxIdentifier && jsxNamespaceAndName(file, found[1].start) !== null;
            return !isNamespaced ? found : null;
          }
          break;
      }
      if (x2.kind === PartKind.AttributeKey) {
        const attribute = this.attribute();
        if (attribute === null) return null;
        const attributeKey = attribute.key();
        if (attributeKey === null) return null;
        return leafKey(file, attributeKey);
      }
      switch (x.kind) {
        case NodeKind.PatProp:
          if (x2.kind === PartKind.Key) {
            const prop = x.value;
            const propKey = prop.key();
            if (propKey === null) return null;
            return leafKey(file, propKey);
          }
          break;
        case NodeKind.EnumMember:
          if (x2.kind === PartKind.Key) {
            const member = x.value;
            const memberKey = member.key();
            if (memberKey === null) return null;
            return leafKey(file, memberKey);
          }
          break;
        case NodeKind.Member:
          if (x2.kind === PartKind.Key) {
            const member = x.value;
            const keyword = member.constructorKeyword();
            if (keyword !== null && keyword.isString()) return [{ kind: LeafKind.String, value: letters("constructor") }, keyword.span()];
            if (keyword !== null) return [{ kind: LeafKind.Identifier, value: letters("constructor") }, keyword.span()];
            const memberKey = member.key();
            if (memberKey === null) return null;
            return leafKey(file, memberKey);
          }
          break;
        case NodeKind.Func:
          if (x2.kind === PartKind.Name) {
            const func = x.value;
            const ident = func.getName();
            return ident !== null ? leafIdent(ident) : null;
          }
          break;
        case NodeKind.Class:
          if (x2.kind === PartKind.Name) {
            const class_ = x.value;
            const ident = class_.getName();
            return ident !== null ? leafIdent(ident) : null;
          }
          break;
        case NodeKind.TypeParam:
          if (x2.kind === PartKind.Name) {
            const param = x.value;
            const ident: Ident | null = param.getName();
            return ident !== null ? leafIdent(ident) : null;
          }
          break;
        case NodeKind.TupleElem:
          if (x2.kind === PartKind.Name) {
            const element = x.value;
            const ident = element.getName();
            return ident !== null ? leafIdent(ident) : null;
          }
          break;
        case NodeKind.ImportSpec:
          if (x2.kind === PartKind.Imported) {
            const ident: Ident | null = x.value.imported();
            return ident !== null ? leafIdent(ident) : null;
          }
          if (x2.kind === PartKind.Local) {
            const ident: Ident | null = x.value.local();
            return ident !== null ? leafIdent(ident) : null;
          }
          break;
        case NodeKind.ExportSpec:
          if (x2.kind === PartKind.Local) {
            const ident: Ident | null = x.value.local();
            return ident !== null ? leafIdent(ident) : null;
          }
          if (x2.kind === PartKind.Exported) {
            const ident: Ident | null = x.value.exported();
            return ident !== null ? leafIdent(ident) : null;
          }
          break;
        case NodeKind.Stmt:
          if (x2.kind === PartKind.Name) {
            const statement = x.value;
            const kind = statement.kind();
            let ident2: Ident | null;
            switch (kind.kind) {
              case StmtKindTag.Labeled:
              case StmtKindTag.Break:
              case StmtKindTag.Continue:
                ident2 = statement.label();
                break;
              case StmtKindTag.Interface:
                ident2 = kind.value.getName();
                break;
              case StmtKindTag.TypeAlias:
                ident2 = kind.value.getName();
                break;
              case StmtKindTag.Enum:
                ident2 = kind.value.getName();
                break;
              case StmtKindTag.ImportEquals:
                ident2 = kind.value.getName();
                break;
              case StmtKindTag.ExportAsNamespace:
                ident2 = statement.namespaceExportName();
                break;
              case StmtKindTag.ExportStar: {
                const alias = kind.alias;
                ident2 = alias;
                break;
              }
              default:
                ident2 = null;
            }
            return ident2 !== null ? leafIdent(ident2) : null;
          }
          if (x2.kind === PartKind.NamePart) {
            const statement = x.value;
            const i = x2.value;
            const kind = statement.kind();
            if (kind.kind === StmtKindTag.Module) {
              const module = kind.value;
              const module2 = VNode.nestedModule(module, i);
              if (module2 === null) return null;
              const name = module2.getName();
              if (name.kind === ModuleNameKind.Ident || name.kind === ModuleNameKind.String) {
                const name2 = name.value;
                return leafIdent(name2);
              }
              return [{ kind: LeafKind.Identifier, value: letters("global") }, module2.nameSpan()];
            }
            const entityName = this.entityName();
            if (entityName === null) return null;
            const ident = entityName.get(i);
            return ident !== null ? leafIdent(ident) : null;
          }
          if (x2.kind === PartKind.Source) {
            const statement = x.value;
            const kind = statement.kind();
            let spec: Name | null;
            switch (kind.kind) {
              case StmtKindTag.Import:
                spec = kind.value.spec();
                break;
              case StmtKindTag.ExportNamed:
                spec = kind.value.spec();
                break;
              case StmtKindTag.ExportStar: {
                const spec2 = kind.spec;
                spec = spec2;
                break;
              }
              case StmtKindTag.ImportEquals: {
                const import_ = kind.value;
                const target = import_.target();
                if (target.kind === ImportEqualsTargetKind.Require) {
                  const targetSpec = target.value;
                  spec = targetSpec;
                } else {
                  spec = null;
                }
                break;
              }
              default:
                spec = null;
            }
            const f = (value: Bytes | null, span: Span | null): [Leaf, Span] | null => {
              if (value === null) return null;
              if (span === null) return null;
              return [{ kind: LeafKind.String, value }, span];
            };
            return f(spec !== null ? spec.bytes() : null, statement.moduleSpecifierSpan());
          }
          if (x2.kind === PartKind.DefaultLocal || x2.kind === PartKind.NamespaceLocal) {
            const statement = x.value;
            const kind = statement.kind();
            if (kind.kind === StmtKindTag.Import) {
              const import_ = kind.value;
              if (this.part.kind === PartKind.DefaultLocal) {
                const ident = import_.default();
                return ident !== null ? leafIdent(ident) : null;
              }
            }
            if (kind.kind === StmtKindTag.Import) {
              const import_ = kind.value;
              const ident = import_.namespace();
              return ident !== null ? leafIdent(ident) : null;
            }
            return null;
          }
          break;
        case NodeKind.Type:
          if (x2.kind === PartKind.Name) {
            const predicateParam = x.value.predicateParam();
            const ident = predicateParam !== null && !predicateParam.name.is("this") ? predicateParam : null;
            return ident !== null ? leafIdent(ident) : null;
          }
          if (x2.kind === PartKind.NamePart) {
            const i = x2.value;
            const entityName = this.entityName();
            if (entityName === null) return null;
            const ident = entityName.get(i);
            return ident !== null ? leafIdent(ident) : null;
          }
          if (x2.kind === PartKind.Source) {
            const ty = x.value;
            const kind = ty.kind();
            if (kind.kind === TypeKindTag.Import) {
              const spec = kind.spec;
              const f = (value: Bytes | null, span: Span | null): [Leaf, Span] | null => {
                if (value === null) return null;
                if (span === null) return null;
                return [{ kind: LeafKind.String, value }, span];
              };
              return f(spec !== null ? spec.bytes() : null, ty.importSourceSpan());
            }
            return null;
          }
          if (x2.kind === PartKind.OptionsKey) {
            const importAttributes = x.value.importAttributes();
            if (importAttributes === null) return null;
            const span = importAttributes.keywordSpan();
            return [{ kind: LeafKind.Identifier, value: slice(file, span) }, span];
          }
          if (x2.kind === PartKind.Literal || x2.kind === PartKind.LiteralArgument) {
            const ty = x.value;
            let span = ty.span();
            const isNegative = startsWithText(slice(file, span), "-");
            if (isNegative) {
              if (this.part.kind === PartKind.Literal) return null;
              const next = skipTrivia(file.hir.text, (span.start + 1) >>> 0);
              span = span.withStart(next);
            }
            const kind = ty.kind();
            let leaf: Leaf;
            switch (kind.kind) {
              case TypeKindTag.StringLit:
                if (startsWithText(slice(file, span), "`")) {
                  leaf = { kind: LeafKind.Template };
                  break;
                }
                leaf = { kind: LeafKind.String, value: kind.value.bytes() };
                break;
              case TypeKindTag.NumberLit:
                leaf = { kind: LeafKind.Number, value: numberAbs(+kind.value) };
                break;
              case TypeKindTag.BigIntLit:
                leaf = { kind: LeafKind.BigInt, value: kind.text.bytes() };
                break;
              case TypeKindTag.BoolLit:
                leaf = { kind: LeafKind.Bool, value: kind.value };
                break;
              default:
                return null;
            }
            return [leaf, span];
          }
          break;
      }
      return null;
    }
  }

  /** ESTree's `type`. */
  nodeType(): NodeType {
    if (this.part.kind !== PartKind.Main) {
      const leaf = this.leaf();
      if (leaf !== null) {
        const leaf2 = leaf[0];
        return leafNodeType(leaf2);
      }
    }
    const base = this.base;
    const part = this.part;
    switch (base.kind) {
      case NodeKind.File:
        return NodeType.Program;
      case NodeKind.Type:
        if (part.kind === PartKind.Name) return NodeType.TSThisType;
        break;
      case NodeKind.Prop:
        if (part.kind === PartKind.Key) return NodeType.JSXNamespacedName;
        break;
    }
    if (
      part.kind === PartKind.Name ||
      part.kind === PartKind.Key ||
      part.kind === PartKind.KeyNamespace ||
      part.kind === PartKind.KeyName ||
      part.kind === PartKind.Property ||
      part.kind === PartKind.Meta ||
      part.kind === PartKind.Source ||
      part.kind === PartKind.DefaultLocal ||
      part.kind === PartKind.NamespaceLocal ||
      part.kind === PartKind.Imported ||
      part.kind === PartKind.Local ||
      part.kind === PartKind.Exported ||
      part.kind === PartKind.LiteralArgument ||
      part.kind === PartKind.OptionsKey ||
      part.kind === PartKind.ConstName ||
      part.kind === PartKind.AttributeKey ||
      part.kind === PartKind.NamePart
    )
      return NodeType.Identifier;
    if (part.kind === PartKind.Decorator) return NodeType.Decorator;
    if (part.kind === PartKind.Quasi || part.kind === PartKind.KeyQuasi) return NodeType.TemplateElement;
    if (part.kind === PartKind.TypeParams) return NodeType.TSTypeParameterDeclaration;
    if (part.kind === PartKind.TypeArgs) return NodeType.TSTypeParameterInstantiation;
    if (part.kind === PartKind.Qualified) return NodeType.TSQualifiedName;
    if (part.kind === PartKind.MemberName) return NodeType.MemberExpression;
    switch (base.kind) {
      case NodeKind.Stmt:
        if (part.kind === PartKind.Attribute) return NodeType.ImportAttribute;
        break;
    }
    if (part.kind === PartKind.Attribute) return NodeType.Property;
    switch (base.kind) {
      case NodeKind.Expr:
        return exprType(base.value, part);
      case NodeKind.Stmt: {
        const statement = base.value;
        return stmtType(statement, part);
      }
      case NodeKind.Type:
        return typeType(base.value, part);
      case NodeKind.Func: {
        if (part.kind === PartKind.Body) return NodeType.BlockStatement;
        const func = base.value;
        switch (func.kind()) {
          case FnKind.Arrow:
            return NodeType.ArrowFunctionExpression;
          case FnKind.Decl:
            if (func.hasBody()) return NodeType.FunctionDeclaration;
            return NodeType.TSDeclareFunction;
        }
        if (func.hasBody()) return NodeType.FunctionExpression;
        return NodeType.TSEmptyBodyFunctionExpression;
      }
      case NodeKind.Class: {
        if (part.kind === PartKind.Body) return NodeType.ClassBody;
        const class_ = base.value;
        if (class_.owner().kind === NodeKind.Stmt) return NodeType.ClassDeclaration;
        return NodeType.ClassExpression;
      }
      case NodeKind.Member: {
        const member = base.value;
        return memberType(member);
      }
      case NodeKind.Prop: {
        const prop = base.value;
        const kind = prop.kind();
        if (kind === PropKind.Spread && prop.isJsxAttribute()) return NodeType.JSXSpreadAttribute;
        if (kind === PropKind.Spread) {
          const parent = prop.parent();
          if (parent.kind === NodeKind.Expr) {
            const object = parent.value;
            if (object.isAssignmentTarget()) return NodeType.RestElement;
          }
          return NodeType.SpreadElement;
        }
        if (prop.isJsxAttribute()) return NodeType.JSXAttribute;
        return NodeType.Property;
      }
      case NodeKind.Pat: {
        const pat = base.value;
        switch (pat.kind().kind) {
          case PatKindTag.Object:
            return NodeType.ObjectPattern;
          case PatKindTag.Array:
            return NodeType.ArrayPattern;
          case PatKindTag.Ident:
          case PatKindTag.Missing:
            // These are tokens. Where the token is missing, the file has errors.
            return NodeType.Identifier;
        }
        unreachable();
      }
      case NodeKind.PatProp: {
        if (part.kind === PartKind.Value) return NodeType.AssignmentPattern;
        const prop = base.value;
        if (prop.isRest()) return NodeType.RestElement;
        return NodeType.Property;
      }
      case NodeKind.PatElem: {
        const element = base.value;
        if (element.default() !== null) return NodeType.AssignmentPattern;
        return NodeType.RestElement;
      }
      case NodeKind.Param: {
        if (part.kind === PartKind.Main) return NodeType.TSParameterProperty;
        const param = base.value;
        if (param.isRest()) return NodeType.RestElement;
        return NodeType.AssignmentPattern;
      }
      case NodeKind.TypeParam:
        return NodeType.TSTypeParameter;
      case NodeKind.VarDecl:
        return NodeType.VariableDeclarator;
      case NodeKind.Case:
        return NodeType.SwitchCase;
      case NodeKind.EnumMember:
        return NodeType.TSEnumMember;
      case NodeKind.ImportSpec:
        return NodeType.ImportSpecifier;
      case NodeKind.ExportSpec:
        return NodeType.ExportSpecifier;
      case NodeKind.TupleElem:
        if (part.kind === PartKind.Rest) return NodeType.TSRestType;
        if (part.kind === PartKind.Optional) return NodeType.TSOptionalType;
        return NodeType.TSNamedTupleMember;
    }
  }

  /**
   * Returns [`VNode::node_type`] and [`VNode::span`]. Cheaper than calling both, because a token is only looked up
   * once.
   */
  typeAndSpan(): [NodeType, Span] {
    "use inline";
    const leaf = this.part.kind === PartKind.Main ? null : this.leaf();
    return leaf !== null ? [leafNodeType(leaf[0]), leaf[1]] : [this.nodeType(), this.span()];
  }

  /** ESTree's `range`, in bytes. */
  span(): Span {
    if (this.part.kind !== PartKind.Main) {
      const leaf = this.leaf();
      if (leaf !== null) {
        const span = leaf[1];
        return span;
      }
    }
    return this.spanOfPart() ?? nodeSpan(this.base);
  }

  /** `None` means the span of the [`crate::ast`] node. */
  spanOfPart(): Span | null {
    const file = this.file();
    const { base: x, part } = this;
    matched: {
      switch (x.kind) {
        case NodeKind.File: {
          const file = x.value;
          if (dialectOf(file) === Dialect.TypeScript) {
            return programSpan(file);
          }
          // ESLint strips a byte order mark from the text.
          const whole = Span.new(hasBom(file) ? 3 : 0, span(file).end);
          // In espree 9 the range goes from the first token to the last.
          const eslint8 = file.language.eslint8;
          let tokens: [TokensToken, TokensToken] | null;
          if (eslint8 !== null) {
            const f = (given: Pinned<Eslint8>): [TokensToken, TokensToken] | null => {
              const token = firstToken_SpanSpan(file, whole);
              if (token === null) return null;
              const wholeLastToken = lastToken_SpanSpan(file, whole);
              if (wholeLastToken === null) return null;
              return [token, wholeLastToken];
            };
            tokens = f(eslint8);
          } else {
            tokens = null;
          }
          return tokens !== null ? tokens[0].span().to(tokens[1].span()) : whole;
        }
      }
      if (part.kind === PartKind.Decorator) {
        const modifier = this.modifier();
        if (modifier === null) return null;
        return modifier.span();
      }
      if (part.kind === PartKind.Attribute) {
        const attribute = this.attribute();
        if (attribute === null) return null;
        return attribute.span();
      }
      if (part.kind === PartKind.Qualified || part.kind === PartKind.MemberName) {
        const i = part.value;
        const f = (i2: u32): Span | null => {
          const namePartSpan = this.namePartSpan(0);
          if (namePartSpan === null) return null;
          const namePartSpan2 = this.namePartSpan(i2);
          if (namePartSpan2 === null) return null;
          return namePartSpan.to(namePartSpan2);
        };
        return f(i);
      }
      if (part.kind === PartKind.KeyQuasi) {
        return this.with({ kind: PartKind.Key }).span();
      }
      switch (x.kind) {
        case NodeKind.Expr: {
          const e = x.value;
          const part2 = part as Part;
          switch (part2.kind) {
            case PartKind.Container:
              return e.jsxContainerSpan();
            case PartKind.Main:
              if (e.isMissing()) {
                const jsxContainerSpan = e.jsxContainerSpan();
                if (jsxContainerSpan === null) return null;
                return jsxContainerSpan.shrink(1, 1);
              }
              return null;
            case PartKind.ConstType:
              return e.constKeywordSpan();
            case PartKind.NonNull: {
              const i = part2.value;
              const all = e.file.hir.nonNullEnds;
              const x = all.length === 0;
              let ends: Lasting<[ExprId, u32][]>;
              if (x) {
                ends = all;
              } else {
                const first = partitionPoint(all, 0, all.length, it => it[0] < e.id);
                const count = partitionPoint(all, first, all.length, it => it[0] === e.id);
                ends = subarray(all, first, first + count);
              }
              const start = e.span().start;
              const nonNullEnds = e.file.hir.nonNullEnds;
              const nonNullEndsX = nonNullEnds.length === 0;
              let ends2: Lasting<[ExprId, u32][]>;
              if (nonNullEndsX) {
                ends2 = nonNullEnds;
              } else {
                const first = partitionPoint(nonNullEnds, 0, nonNullEnds.length, it => it[0] < e.id);
                const count = partitionPoint(nonNullEnds, first, nonNullEnds.length, it => it[0] === e.id);
                ends2 = subarray(nonNullEnds, first, first + count);
              }
              const start2 = e.span().start;
              return i < ends2.length ? Span.new(start2, ends2[i][1]) : null;
            }
            case PartKind.Whitespace: {
              const start = part2.value;
              if (start > file.hir.text.length) return null;
              const rest = cut(file.hir.text, start);
              const len = indexOfAny(rest, letters("<{")) ?? rest.length;
              return Span.new(start, (start + (len >>> 0)) >>> 0);
            }
            case PartKind.Quasi: {
              const i = part2.value;
              const kind = e.kind();
              if (kind.kind === ExprKindTag.Template) {
                return kind.value.quasiSpan(i);
              }
              return null;
            }
            case PartKind.TypeArgs: {
              const kind = e.kind();
              switch (kind.kind) {
                case ExprKindTag.Call:
                  return kind.value.typeArgs().angleBracketsSpan();
                case ExprKindTag.New:
                  return kind.value.typeArgs().angleBracketsSpan();
                case ExprKindTag.TaggedTemplate:
                  return kind.value.typeArgs().angleBracketsSpan();
                case ExprKindTag.Instantiation:
                  return kind.typeArgs.angleBracketsSpan();
                case ExprKindTag.Jsx:
                  return kind.value.typeArgs().angleBracketsSpan();
                default:
                  return null;
              }
              break;
            }
            case PartKind.Opening:
            case PartKind.Closing: {
              const kind = e.kind();
              if (kind.kind === ExprKindTag.Jsx) {
                const jsx = kind.value;
                if ((part as Part).kind === PartKind.Opening) return jsx.openingSpan();
              }
              if (kind.kind === ExprKindTag.Jsx) {
                return kind.value.closingSpan();
              }
              return null;
            }
            default:
              return null;
          }
          break matched;
        }
        case NodeKind.Stmt: {
          const statement = x.value;
          const part2 = part as Part;
          switch (part2.kind) {
            case PartKind.Export:
              return statement.exportSpan();
            case PartKind.Main:
              if (VNode.isExportedDeclaration(statement)) return statement.spanWithoutExport();
              return null;
            case PartKind.Catch:
              return statement.catchClauseSpan();
            case PartKind.Reference: {
              const kind = statement.kind();
              if (kind.kind === StmtKindTag.ImportEquals) {
                return kind.value.requireSpan();
              }
              return null;
            }
            case PartKind.DefaultSpecifier:
              return this.with({ kind: PartKind.DefaultLocal }).span();
            case PartKind.NamespaceSpecifier: {
              const kind = statement.kind();
              if (kind.kind === StmtKindTag.Import) {
                return kind.value.namespaceSpan();
              }
              return null;
            }
            case PartKind.Body: {
              const kind = statement.kind();
              switch (kind.kind) {
                case StmtKindTag.Interface:
                  return kind.value.bodySpan();
                case StmtKindTag.Enum:
                  return kind.value.bodySpan();
                case StmtKindTag.Module:
                  return kind.value.innermost().bodySpan();
                default:
                  return null;
              }
              break;
            }
            case PartKind.TypeParams: {
              const kind = statement.kind();
              if (kind.kind === StmtKindTag.Interface) {
                return kind.value.typeParams().angleBracketsSpan2();
              }
              if (kind.kind === StmtKindTag.TypeAlias) {
                return kind.value.typeParams().angleBracketsSpan2();
              }
              return null;
            }
            default:
              return null;
          }
          break matched;
        }
        case NodeKind.Func: {
          const func = x.value;
          const part2 = part as Part;
          if (part2.kind === PartKind.Body) return func.bodySpan();
          if (part2.kind === PartKind.TypeParams) return func.typeParams().angleBracketsSpan2();
          return func.estreeSpan();
        }
        case NodeKind.Class: {
          const class_ = x.value;
          switch ((part as Part).kind) {
            case PartKind.Body:
              return class_.bodySpan();
            case PartKind.TypeParams:
              return class_.typeParams().angleBracketsSpan2();
            case PartKind.TypeArgs:
              return class_.extendsArgs().angleBracketsSpan();
            default:
              return class_.estreeSpan();
          }
          break matched;
        }
        case NodeKind.Prop:
          if (part.kind === PartKind.Key) {
            const prop = x.value;
            const key = prop.key();
            if (key === null) return null;
            return key.span(file);
          }
          break;
        case NodeKind.Pat: {
          const pat = x.value;
          const parent = pat.parent();
          const span2 =
            parent.kind === NodeKind.Param && !parent.value.isRest()
              ? parent.value.bindingSpan()
              : parent.kind === NodeKind.VarDecl
                ? parent.value.bindingSpan()
                : pat.span();
          return span2;
        }
        case NodeKind.PatProp:
          if (part.kind === PartKind.Value) {
            const prop = x.value;
            const start = prop.value().span().start;
            const expr = prop.default();
            if (expr === null) return null;
            return Span.new(start, expr.outerSpan().end);
          }
          break;
        case NodeKind.Param:
          if (part.kind === PartKind.Inner) {
            const param = x.value;
            if (!param.isRest()) {
              const start = param.pat().span().start;
              const expr = param.default();
              if (expr === null) return null;
              return Span.new(start, expr.outerSpan().end);
            }
          }
          break;
        case NodeKind.TupleElem:
          if (part.kind === PartKind.Named) {
            const element = x.value;
            const name = element.getName();
            if (name === null) return null;
            return Span.new(name.span().start, element.span().end);
          }
          break;
        case NodeKind.Type: {
          const ty = x.value;
          const part2 = part as Part;
          switch (part2.kind) {
            case PartKind.Annotation:
              return ty.parent().kind === NodeKind.Type ? ty.span() : ty.annotationSpan();
            case PartKind.Name: {
              const predicateParam = ty.predicateParam();
              if (predicateParam === null) return null;
              return predicateParam.span();
            }
            case PartKind.Operand:
              return ty.uniqueSymbolKeywordSpan();
            case PartKind.ImportType:
              return ty.importSpan();
            case PartKind.Argument:
              return ty.importSourceSpan();
            case PartKind.Options: {
              const attributes = ty.importAttributes();
              if (attributes === null) return null;
              return attributes.optionsSpan();
            }
            case PartKind.OptionsValue: {
              const attributes = ty.importAttributes();
              if (attributes === null) return null;
              return attributes.bracesSpan();
            }
            case PartKind.OptionsProperty: {
              const attributes = ty.importAttributes();
              if (attributes === null) return null;
              return attributes.keywordSpan().to(attributes.bracesSpan());
            }
            case PartKind.Quasi: {
              const i = part2.value;
              const template = ty.asTemplate();
              if (template !== null) return template.quasiSpan(i);
              return ty.span();
            }
            case PartKind.TypeArgs: {
              const kind = ty.kind();
              if (
                kind.kind === TypeKindTag.Ref ||
                kind.kind === TypeKindTag.Heritage ||
                kind.kind === TypeKindTag.Typeof ||
                kind.kind === TypeKindTag.Import
              ) {
                return kind.args.angleBracketsSpan();
              }
              return null;
            }
            default:
              return null;
          }
          break matched;
        }
      }
      return null;
    }
  }
}

function partHash(self: Part, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case PartKind.NonNull: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case PartKind.Whitespace: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case PartKind.Quasi: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case PartKind.Decorator: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case PartKind.Attribute: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case PartKind.AttributeKey: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case PartKind.Qualified: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case PartKind.MemberName: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    case PartKind.NamePart: {
      const self0 = self.value;
      state.writeU32(self0);
      return;
    }
    default:
      return;
  }
}

/**
 * Selects one of the ESTree nodes that are made from a single [`crate::ast`] node.
 *
 * Each ESTree node has exactly one `(Node, Part)`. The [`VNode`] functions that build one from a handle guarantee
 * that: a function expression is `(Func, Main)`, never `(Expr, Main)`.
 */
export const enum PartKind {
  /** The node that's closest to what the handle represents. */
  Main,
  /** `Stmt`: the `ExportNamedDeclaration` or `ExportDefaultDeclaration` around a declaration. */
  Export,
  /** `Expr`: the `ChainExpression` around it. */
  Chain,
  /** `Expr`: the `JSXExpressionContainer` or `JSXSpreadChild` around it. */
  Container,
  /** `TypeNode`: the `TSTypeAnnotation` around it. */
  Annotation,
  /** `TypeNode`: a `TSClassImplements` or a `TSInterfaceHeritage`. */
  Heritage,
  /** The name of a declaration, a label, the parameter of a type predicate. */
  Name,
  /** The key of a member or a property, if it isn't an expression. */
  Key,
  /** The `TemplateElement` of `` [`a`] ``. */
  KeyQuasi,
  /** `Prop`: the `a` and the `b` of the attribute name `a:b`. */
  KeyNamespace,
  KeyName,
  /** `Expr`: the `b` of `a.b`, of `import.meta`, of the tag name `a:b`. */
  Property,
  /** `Expr`: the `import` of `import.meta`, the `a` of the tag name `a:b`. */
  Meta,
  /**
   * `Func`: the `BlockStatement`. `Class`: the `ClassBody`. `Stmt`: the `TSInterfaceBody`,
   * `TSEnumBody` or `TSModuleBlock`.
   */
  Body,
  /** `Stmt`: the `CatchClause`. */
  Catch,
  TypeParams,
  TypeArgs,
  /** The module specifier. */
  Source,
  /** `Stmt`: the `TSExternalModuleReference`. */
  Reference,
  DefaultSpecifier,
  DefaultLocal,
  NamespaceSpecifier,
  NamespaceLocal,
  /** `ImportSpec`, `ExportSpec` */
  Imported,
  Local,
  Exported,
  /** `Param`: the `RestElement` or the `AssignmentPattern`. */
  Inner,
  /** `PatProp`: the `AssignmentPattern`. */
  Value,
  /** `TupleElem` */
  Rest,
  Named,
  Optional,
  /** `TypeNode`: the literal in a `TSLiteralType`, and the operand of its `-`. */
  Literal,
  LiteralArgument,
  /** `TypeNode`: the `symbol` of `unique symbol`. */
  Operand,
  /** `TypeNode`: the `TSImportType` in the `TSTypeQuery` of `typeof import("m")`. */
  ImportType,
  /**
   * `TypeNode`: the `TSLiteralType` around the module specifier of an import type, which is the
   * deprecated `argument`.
   */
  Argument,
  /**
   * `TypeNode`: the `{ with: { .. } }` of an import type, its one property, the `with` and the
   * inner braces.
   */
  Options,
  OptionsProperty,
  OptionsKey,
  OptionsValue,
  /** `Expr`: the `TSTypeReference` and the `Identifier` of `as const`. */
  ConstType,
  ConstName,
  /** `Expr`: of a JSX element or fragment. */
  Opening,
  Closing,
  /** `Expr`: the `TSNonNullExpression` at this index among those in `x!!!`, innermost first. */
  NonNull,
  /** `Expr`: the `JSXText` that starts at this offset and doesn't have its own `Expr`. */
  Whitespace,
  /** The `TemplateElement` at this index. */
  Quasi,
  /** The `Decorator` for the modifier with this ID. */
  Decorator,
  /** `Stmt`: the `ImportAttribute` for the `Prop` with this ID, and its key. `TypeNode`: the same, as a `Property`. */
  Attribute,
  AttributeKey,
  /** The `TSQualifiedName` from the first name to the one at this index. */
  Qualified,
  /** The same as a `MemberExpression`, in a heritage clause. */
  MemberName,
  /** The `Identifier` at this index of a qualified name. */
  NamePart,
}
export type Part =
  | { readonly kind: PartKind.Main }
  | { readonly kind: PartKind.Export }
  | { readonly kind: PartKind.Chain }
  | { readonly kind: PartKind.Container }
  | { readonly kind: PartKind.Annotation }
  | { readonly kind: PartKind.Heritage }
  | { readonly kind: PartKind.Name }
  | { readonly kind: PartKind.Key }
  | { readonly kind: PartKind.KeyQuasi }
  | { readonly kind: PartKind.KeyNamespace }
  | { readonly kind: PartKind.KeyName }
  | { readonly kind: PartKind.Property }
  | { readonly kind: PartKind.Meta }
  | { readonly kind: PartKind.Body }
  | { readonly kind: PartKind.Catch }
  | { readonly kind: PartKind.TypeParams }
  | { readonly kind: PartKind.TypeArgs }
  | { readonly kind: PartKind.Source }
  | { readonly kind: PartKind.Reference }
  | { readonly kind: PartKind.DefaultSpecifier }
  | { readonly kind: PartKind.DefaultLocal }
  | { readonly kind: PartKind.NamespaceSpecifier }
  | { readonly kind: PartKind.NamespaceLocal }
  | { readonly kind: PartKind.Imported }
  | { readonly kind: PartKind.Local }
  | { readonly kind: PartKind.Exported }
  | { readonly kind: PartKind.Inner }
  | { readonly kind: PartKind.Value }
  | { readonly kind: PartKind.Rest }
  | { readonly kind: PartKind.Named }
  | { readonly kind: PartKind.Optional }
  | { readonly kind: PartKind.Literal }
  | { readonly kind: PartKind.LiteralArgument }
  | { readonly kind: PartKind.Operand }
  | { readonly kind: PartKind.ImportType }
  | { readonly kind: PartKind.Argument }
  | { readonly kind: PartKind.Options }
  | { readonly kind: PartKind.OptionsProperty }
  | { readonly kind: PartKind.OptionsKey }
  | { readonly kind: PartKind.OptionsValue }
  | { readonly kind: PartKind.ConstType }
  | { readonly kind: PartKind.ConstName }
  | { readonly kind: PartKind.Opening }
  | { readonly kind: PartKind.Closing }
  | { readonly kind: PartKind.NonNull; readonly value: u32 }
  | { readonly kind: PartKind.Whitespace; readonly value: u32 }
  | { readonly kind: PartKind.Quasi; readonly value: u32 }
  | { readonly kind: PartKind.Decorator; readonly value: u32 }
  | { readonly kind: PartKind.Attribute; readonly value: u32 }
  | { readonly kind: PartKind.AttributeKey; readonly value: u32 }
  | { readonly kind: PartKind.Qualified; readonly value: u32 }
  | { readonly kind: PartKind.MemberName; readonly value: u32 }
  | { readonly kind: PartKind.NamePart; readonly value: u32 };

/** A node without children that's made from a token. */
export const enum LeafKind {
  Identifier,
  /** With the `#`. */
  Private,
  JsxIdentifier,
  String,
  Number,
  /** In decimal. */
  BigInt,
  Bool,
  Null,
  Regex,
  /** A template without substitutions. It has one child. */
  Template,
}
export type Leaf =
  | { readonly kind: LeafKind.Identifier; readonly value: Bytes }
  | { readonly kind: LeafKind.Private; readonly value: Bytes }
  | { readonly kind: LeafKind.JsxIdentifier }
  | { readonly kind: LeafKind.String; readonly value: Bytes }
  | { readonly kind: LeafKind.Number; readonly value: number }
  | { readonly kind: LeafKind.BigInt; readonly value: Bytes }
  | { readonly kind: LeafKind.Bool; readonly value: boolean }
  | { readonly kind: LeafKind.Null }
  | { readonly kind: LeafKind.Regex; readonly pattern: Bytes; readonly flags: Bytes }
  | { readonly kind: LeafKind.Template };

function leafIdent(ident: Ident): [Leaf, Span] {
  const value = ident.bytes();
  const leaf: Leaf = ident.isString()
    ? { kind: LeafKind.String, value }
    : startsWithText(value, "#")
      ? { kind: LeafKind.Private, value }
      : { kind: LeafKind.Identifier, value };
  return [leaf, ident.span()];
}

function leafKey(file: File, key: Key): [Leaf, Span] | null {
  const span = key.innerSpan(file);
  const kind = key.kind;
  let leaf: Leaf;
  matched: {
    let value: Name;
    arm: {
      switch (kind.kind) {
        case KeyKindTag.Ident: {
          if (key.isJsx) {
            leaf = { kind: LeafKind.JsxIdentifier };
            break matched;
          }
          const name = kind.value;
          leaf = { kind: LeafKind.Identifier, value: name.bytes() };
          break matched;
        }
        case KeyKindTag.Private: {
          const name = kind.value;
          leaf = { kind: LeafKind.Private, value: name.bytes() };
          break matched;
        }
        case KeyKindTag.ComputedString:
          if (startsWithText(slice(file, span), "`")) {
            leaf = { kind: LeafKind.Template };
            break matched;
          }
          leaf = { kind: LeafKind.String, value: kind.value.bytes() };
          break matched;
        case KeyKindTag.String:
          leaf = { kind: LeafKind.String, value: kind.value.bytes() };
          break matched;
        case KeyKindTag.Number:
          value = kind.value;
          break arm;
        case KeyKindTag.ComputedNumber:
          value = kind.value;
          break arm;
        case KeyKindTag.Computed:
          return null;
      }
      unreachable();
    }
    if (endsWithText(slice(file, span), "n")) {
      leaf = { kind: LeafKind.BigInt, value: value.bytes() };
    } else {
      const bytes = value.bytes();
      if (!isUtf8(bytes)) return null;
      const float: number | null = floatIn(latin1(bytes));
      if (float === null) return null;
      leaf = { kind: LeafKind.Number, value: float };
    }
  }
  return [leaf, span];
}

function leafNodeType(self: Leaf): NodeType {
  return NODE_TYPE_TABLE[self.kind];
}

function exprType(e: Expr, part: Part): NodeType {
  switch (part.kind) {
    case PartKind.Chain:
      return NodeType.ChainExpression;
    case PartKind.Container:
      if (e.tag() === ExprTag.Spread) return NodeType.JSXSpreadChild;
      return NodeType.JSXExpressionContainer;
    case PartKind.ConstType:
      return NodeType.TSTypeReference;
    case PartKind.NonNull:
      return NodeType.TSNonNullExpression;
    case PartKind.Whitespace:
      return NodeType.JSXText;
    case PartKind.Opening:
    case PartKind.Closing: {
      const kind = e.kind();
      const isFragment = kind.kind === ExprKindTag.Jsx && kind.value.isFragment();
      if (part.kind === PartKind.Opening && !isFragment) return NodeType.JSXOpeningElement;
      if (part.kind === PartKind.Opening && isFragment) return NodeType.JSXOpeningFragment;
      if (!isFragment) return NodeType.JSXClosingElement;
      return NodeType.JSXClosingFragment;
    }
  }
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Missing:
      return NodeType.JSXEmptyExpression;
    case ExprKindTag.Ident:
      if (e.isJsxTagName()) return NodeType.JSXIdentifier;
      return NodeType.Identifier;
    case ExprKindTag.This:
      if (e.isJsxTagName()) return NodeType.JSXIdentifier;
      return NodeType.ThisExpression;
    case ExprKindTag.Super:
      return NodeType.Super;
    case ExprKindTag.String:
      if (e.isJsxText()) return NodeType.JSXText;
      if (e.isJsxTagName()) {
        if (jsxNamespaceAndName(e.file, e.span().start) !== null) return NodeType.JSXNamespacedName;
        return NodeType.JSXIdentifier;
      }
      return NodeType.Literal;
    case ExprKindTag.PrivateIdentifier:
      return NodeType.PrivateIdentifier;
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
      return NodeType.Literal;
    case ExprKindTag.Template:
      return NodeType.TemplateLiteral;
    case ExprKindTag.TaggedTemplate:
      return NodeType.TaggedTemplateExpression;
    case ExprKindTag.Array:
      if (e.isAssignmentTarget()) return NodeType.ArrayPattern;
      return NodeType.ArrayExpression;
    case ExprKindTag.Object:
      if (e.isAssignmentTarget()) return NodeType.ObjectPattern;
      return NodeType.ObjectExpression;
    case ExprKindTag.Fn: {
      const func = kind.value;
      if (func.isArrow()) return NodeType.ArrowFunctionExpression;
      return NodeType.FunctionExpression;
    }
    case ExprKindTag.Class:
      return NodeType.ClassExpression;
    case ExprKindTag.Dot:
      if (e.isJsxTagName()) return NodeType.JSXMemberExpression;
      if (e.isInTypeQuery()) return NodeType.TSQualifiedName;
      return NodeType.MemberExpression;
    case ExprKindTag.Index:
      return NodeType.MemberExpression;
    case ExprKindTag.Call:
      return NodeType.CallExpression;
    case ExprKindTag.New:
      return NodeType.NewExpression;
    case ExprKindTag.Unary:
      if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec)
        return NodeType.UpdateExpression;
      return NodeType.UnaryExpression;
    case ExprKindTag.Binary: {
      const op = kind.op;
      if (op === BinOp.Comma) return NodeType.SequenceExpression;
      if (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish) return NodeType.LogicalExpression;
      return NodeType.BinaryExpression;
    }
    case ExprKindTag.Assign:
      if (isAssignmentPattern(e)) return NodeType.AssignmentPattern;
      return NodeType.AssignmentExpression;
    case ExprKindTag.Cond:
      return NodeType.ConditionalExpression;
    case ExprKindTag.Spread:
      if (e.isAssignmentTarget()) return NodeType.RestElement;
      return NodeType.SpreadElement;
    case ExprKindTag.Await:
      return NodeType.AwaitExpression;
    case ExprKindTag.Yield:
      return NodeType.YieldExpression;
    case ExprKindTag.Satisfies:
      return NodeType.TSSatisfiesExpression;
    case ExprKindTag.As:
    case ExprKindTag.AsConst:
      if (e.isAngleBracketAssertion()) return NodeType.TSTypeAssertion;
      return NodeType.TSAsExpression;
    case ExprKindTag.NonNull:
      return NodeType.TSNonNullExpression;
    case ExprKindTag.Instantiation:
      return NodeType.TSInstantiationExpression;
    case ExprKindTag.Jsx: {
      const jsx = kind.value;
      if (jsx.isFragment()) return NodeType.JSXFragment;
      return NodeType.JSXElement;
    }
    case ExprKindTag.ImportCall:
      return NodeType.ImportExpression;
    case ExprKindTag.ImportMeta:
    case ExprKindTag.NewTarget:
      return NodeType.MetaProperty;
  }
}

/** True if the `Assign` `e` is a default value: in an assignment target, or in `{ a = 1 }`. */
function isAssignmentPattern(e: Expr): boolean {
  const parent = e.parent();
  return (parent.kind === NodeKind.Prop && parent.value.kind() === PropKind.Shorthand) || e.isAssignmentTarget();
}

function stmtType(statement: Stmt, part: Part): NodeType {
  const kind = statement.kind();
  switch (part.kind) {
    case PartKind.Export:
      if (statement.isDefaultExport()) return NodeType.ExportDefaultDeclaration;
      return NodeType.ExportNamedDeclaration;
    case PartKind.Catch:
      return NodeType.CatchClause;
    case PartKind.Reference:
      return NodeType.TSExternalModuleReference;
    case PartKind.DefaultSpecifier:
      return NodeType.ImportDefaultSpecifier;
    case PartKind.NamespaceSpecifier:
      return NodeType.ImportNamespaceSpecifier;
    case PartKind.Body:
      if (kind.kind === StmtKindTag.Interface) return NodeType.TSInterfaceBody;
      if (kind.kind === StmtKindTag.Enum) return NodeType.TSEnumBody;
      return NodeType.TSModuleBlock;
  }
  switch (kind.kind) {
    case StmtKindTag.Empty:
      return NodeType.EmptyStatement;
    case StmtKindTag.Debugger:
      return NodeType.DebuggerStatement;
    case StmtKindTag.Expr:
      return NodeType.ExpressionStatement;
    case StmtKindTag.Var:
      return NodeType.VariableDeclaration;
    case StmtKindTag.Fn: {
      const func = kind.value;
      if (func.hasBody()) return NodeType.FunctionDeclaration;
      return NodeType.TSDeclareFunction;
    }
    case StmtKindTag.Class:
      return NodeType.ClassDeclaration;
    case StmtKindTag.Interface:
      return NodeType.TSInterfaceDeclaration;
    case StmtKindTag.TypeAlias:
      return NodeType.TSTypeAliasDeclaration;
    case StmtKindTag.Enum:
      return NodeType.TSEnumDeclaration;
    case StmtKindTag.Module:
      return NodeType.TSModuleDeclaration;
    case StmtKindTag.Return:
      return NodeType.ReturnStatement;
    case StmtKindTag.If:
      return NodeType.IfStatement;
    case StmtKindTag.For:
      return NodeType.ForStatement;
    case StmtKindTag.ForIn:
      return NodeType.ForInStatement;
    case StmtKindTag.ForOf:
      return NodeType.ForOfStatement;
    case StmtKindTag.While:
      return NodeType.WhileStatement;
    case StmtKindTag.DoWhile:
      return NodeType.DoWhileStatement;
    case StmtKindTag.Block:
      return NodeType.BlockStatement;
    case StmtKindTag.With:
      return NodeType.WithStatement;
    case StmtKindTag.Switch:
      return NodeType.SwitchStatement;
    case StmtKindTag.Try:
      return NodeType.TryStatement;
    case StmtKindTag.Throw:
      return NodeType.ThrowStatement;
    case StmtKindTag.Break:
      return NodeType.BreakStatement;
    case StmtKindTag.Continue:
      return NodeType.ContinueStatement;
    case StmtKindTag.Labeled:
      return NodeType.LabeledStatement;
    case StmtKindTag.Import:
      return NodeType.ImportDeclaration;
    case StmtKindTag.ImportEquals:
      return NodeType.TSImportEqualsDeclaration;
    case StmtKindTag.ExportNamed:
      return NodeType.ExportNamedDeclaration;
    case StmtKindTag.ExportStar:
      return NodeType.ExportAllDeclaration;
    case StmtKindTag.ExportDefault:
      return NodeType.ExportDefaultDeclaration;
    case StmtKindTag.ExportAssign:
      return NodeType.TSExportAssignment;
    case StmtKindTag.ExportAsNamespace:
      return NodeType.TSNamespaceExportDeclaration;
  }
}

function typeType(ty: TypeNode, part: Part): NodeType {
  switch (part.kind) {
    case PartKind.Annotation:
      return NodeType.TSTypeAnnotation;
    case PartKind.Heritage:
      if (ty.parent().kind === NodeKind.Class) return NodeType.TSClassImplements;
      return NodeType.TSInterfaceHeritage;
    case PartKind.Literal:
      // The others are leaves.
      return NodeType.UnaryExpression;
    case PartKind.Operand:
      return NodeType.TSSymbolKeyword;
    case PartKind.ImportType:
      return NodeType.TSImportType;
    case PartKind.Argument:
      return NodeType.TSLiteralType;
    case PartKind.Options:
    case PartKind.OptionsValue:
      return NodeType.ObjectExpression;
    case PartKind.OptionsProperty:
      return NodeType.Property;
  }
  const kind = ty.kind();
  switch (kind.kind) {
    case TypeKindTag.Error:
    case TypeKindTag.Heritage:
      // ESTree has no such node. A file with one of these has errors.
      return NodeType.TSAnyKeyword;
    case TypeKindTag.Keyword: {
      const keyword = kind.value;
      return TYPE_TYPE_TABLE[keyword];
    }
    case TypeKindTag.Ref:
      return NodeType.TSTypeReference;
    case TypeKindTag.StringLit:
    case TypeKindTag.NumberLit:
    case TypeKindTag.BigIntLit:
    case TypeKindTag.BoolLit:
      return NodeType.TSLiteralType;
    case TypeKindTag.Template:
      return NodeType.TSTemplateLiteralType;
    case TypeKindTag.Array:
      return NodeType.TSArrayType;
    case TypeKindTag.Tuple:
      return NodeType.TSTupleType;
    case TypeKindTag.Union:
      return NodeType.TSUnionType;
    case TypeKindTag.Intersection:
      return NodeType.TSIntersectionType;
    case TypeKindTag.Fn: {
      const func = kind.value;
      if (func.kind() === FnKind.ConstructorType) return NodeType.TSConstructorType;
      return NodeType.TSFunctionType;
    }
    case TypeKindTag.Object:
      return NodeType.TSTypeLiteral;
    case TypeKindTag.Cond:
      return NodeType.TSConditionalType;
    case TypeKindTag.Infer:
      return NodeType.TSInferType;
    case TypeKindTag.Mapped:
      return NodeType.TSMappedType;
    case TypeKindTag.IndexedAccess:
      return NodeType.TSIndexedAccessType;
    case TypeKindTag.Keyof:
    case TypeKindTag.Readonly:
    case TypeKindTag.UniqueSymbol:
    case TypeKindTag.Unique:
      return NodeType.TSTypeOperator;
    case TypeKindTag.Typeof:
      return NodeType.TSTypeQuery;
    case TypeKindTag.Import:
      if (kind.isTypeof) return NodeType.TSTypeQuery;
      return NodeType.TSImportType;
    case TypeKindTag.Predicate:
      return NodeType.TSTypePredicate;
  }
}

function memberType(member: Member): NodeType {
  let sum: u32 = 0;
  for (const modifier of member.modifiers().each(Modifier)) sum = (sum | modifier.flag()) >>> 0;
  const isAbstract = (sum & FLAGS_ABSTRACT) !== 0;
  const kind = member.kind();
  switch (kind) {
    case MemberKind.CallSignature:
      return NodeType.TSCallSignatureDeclaration;
    case MemberKind.ConstructSignature:
      return NodeType.TSConstructSignatureDeclaration;
    case MemberKind.IndexSignature:
      return NodeType.TSIndexSignature;
    case MemberKind.StaticBlock:
      return NodeType.StaticBlock;
    case MemberKind.Property:
      if (member.isSignature()) return NodeType.TSPropertySignature;
      break;
  }
  if (member.isSignature()) return NodeType.TSMethodSignature;
  switch (kind) {
    case MemberKind.Property: {
      const x = (sum & FLAGS_ACCESSOR) !== 0;
      if (x && isAbstract) return NodeType.TSAbstractAccessorProperty;
      if (x && !isAbstract) return NodeType.AccessorProperty;
      if (!x && isAbstract) return NodeType.TSAbstractPropertyDefinition;
      return NodeType.PropertyDefinition;
    }
  }
  if (isAbstract) return NodeType.TSAbstractMethodDefinition;
  return NodeType.MethodDefinition;
}

export class OfVNode {
  static hashOne(self: VNode): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: VNode, other: VNode): boolean {
    "use inline";
    return self.eq(other);
  }
}
