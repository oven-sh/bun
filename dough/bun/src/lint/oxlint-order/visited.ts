"use on demand";
"use among threads";
import { repeated } from "../../../rust/buf.ts";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { unreachable } from "../../../rust/core.ts";
import { Records } from "../../../rust/records.ts";
import { pinned } from "../../../rust/vec.ts";
import { bitOf, u64, wrapU64 } from "dough";
import { OfU162 } from "../../common/manuals.ts";
import { type Expr, ExprKindTag } from "../ast/expr.ts";
import { type Packed, nodeAsStmt, nodeOwnerOrSelf, nodePacked, nodeParent, nodeSpan } from "../ast/node.ts";
import { type Pat, PatKindTag } from "../ast/pat.ts";
import { StmtKindTag, StmtTag } from "../ast/stmt.ts";
import { type Node, NodeKind, nodeForEachChildNear } from "../ast/walk.ts";
import type { Diagnostic } from "../context.ts";
import { Called, kindNamed, kindsHas, kindsHasAnyOf, kindsInsert, kindsIsEmpty, kindsIsSubsetOf } from "../oxlint-order.ts";
import type { File } from "../runner.ts";
import { type Declaration, DeclarationTag, newDeclaration, referenceAt, variables } from "../semantic/index.ts";
import type { Span } from "../span.ts";
import { AncestorMemo } from "../utils/ancestor-memo.ts";
import { estreeParent, estreeSpan, estreeTypeName, isAssignmentTarget, isChainRoot, normalize } from "../utils/estree-compat.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { LazyLock } from "../../model/std/sync/lazy-lock.ts";
import type { Decl } from "../../sema/bind/index.ts";
import { BinOp, ExprTag, FLAGS_ACCESSOR, FnKind, MemberKind, PropKind, UnOp } from "../../sema/hir.ts";

/** A kind that no rule is called with. */
const NONE: u8 = 255;

/** The tag isn't enough to determine the kind. */
const ASK: u8 = 255 - 1;

/** The kinds that this file refers to by name, as indices in `KINDS`. */
class Known implements Value {
  constructor(
    /** The kind for each tag. */
    readonly exprs: Inline<Bytes, 38>,
    readonly stmts: Inline<Bytes, 31>,
    readonly program: u8,
    readonly identifierReference: u8,
    readonly stringLiteral: u8,
    readonly staticMemberExpression: u8,
    readonly privateFieldExpression: u8,
    readonly unaryExpression: u8,
    readonly updateExpression: u8,
    readonly binaryExpression: u8,
    readonly logicalExpression: u8,
    readonly sequenceExpression: u8,
    readonly function_: u8,
    readonly arrowFunctionExpression: u8,
    readonly class_: u8,
    readonly formalParameter: u8,
    readonly catchParameter: u8,
    readonly variableDeclarator: u8,
    readonly bindingIdentifier: u8,
    readonly objectPattern: u8,
    readonly arrayPattern: u8,
    readonly switchCase: u8,
    readonly chainExpression: u8,
    readonly tsTypeAnnotation: u8,
    readonly exportDefaultDeclaration: u8,
    readonly exportDeclaration: u8,
    readonly functionBody: u8,
    readonly classBody: u8,
    readonly jsxOpeningElement: u8,
    readonly tsInterfaceBody: u8,
    readonly tsEnumBody: u8,
    /** Kinds that declare a variable. */
    readonly declarations: Inline<Lasting<u64[]>, 3>,
    /** Kinds that have no child nodes. */
    readonly leaves: Inline<Lasting<u64[]>, 3>,
    /** Kinds that have no node in our tree but are part of one that does: a body, an opening tag. */
    readonly parts: Inline<Lasting<u64[]>, 3>,
    /** One bit per `ExprTag`, and one per `StmtTag`, that's one of `leaves`. */
    readonly leafExprs: u64,
    readonly leafStmts: u64,
    readonly methodDefinition: u8,
    readonly propertyDefinition: u8,
    readonly accessorProperty: u8,
  ) {}

  /** The kind of the oxc node that corresponds to `node`. */
  kindOf(this: Pinned<Known>, node: Node): u8 {
    matched: {
      switch (node.kind) {
        case NodeKind.Expr: {
          const e = node.value;
          const tag = e.tag();
          switch (tag) {
            case ExprTag.Ident:
              if (tag < 38 && this.exprs[tag] === ASK && !e.isJsxTagName()) return this.identifierReference;
              break;
            case ExprTag.String:
              if (tag < 38 && this.exprs[tag] === ASK && e.file.hir.jsx.length === 0) return this.stringLiteral;
              break;
            case ExprTag.Dot:
              if (tag < 38 && this.exprs[tag] === ASK && !e.isJsxTagName() && !e.isInTypeQuery()) {
                if (e.isPrivateMember()) return this.privateFieldExpression;
                return this.staticMemberExpression;
              }
              break;
            case ExprTag.Unary:
              if (tag < 38 && this.exprs[tag] === ASK) {
                const unaryOp = e.unaryOp();
                if (
                  unaryOp !== null &&
                  (unaryOp === UnOp.PreInc || unaryOp === UnOp.PreDec || unaryOp === UnOp.PostInc || unaryOp === UnOp.PostDec)
                )
                  return this.updateExpression;
                return this.unaryExpression;
              }
              break;
            case ExprTag.Binary:
              if (tag < 38 && this.exprs[tag] === ASK) {
                const binaryOp = e.binaryOp();
                if (binaryOp !== null && (binaryOp === BinOp.And || binaryOp === BinOp.Or || binaryOp === BinOp.Nullish))
                  return this.logicalExpression;
                if (binaryOp !== null && binaryOp === BinOp.Comma) return this.sequenceExpression;
                return this.binaryExpression;
              }
              break;
          }
          if (tag < 38 && this.exprs[tag] === ASK) return kindNamed(oxcKindName(node)) ?? NONE;
          if (tag < 38) {
            const kind = this.exprs[tag];
            return kind;
          }
          if (tag >= 38) return NONE;
          unreachable();
        }
        case NodeKind.Stmt: {
          const it = node.value;
          const at = it.tag();
          if (at < 31 && this.stmts[at] === ASK) return kindNamed(oxcKindName(node)) ?? NONE;
          if (at < 31 && it.isWith()) return kindNamed(oxcKindName(node)) ?? NONE;
          if (at < 31) {
            const kind = this.stmts[at];
            return kind;
          }
          return NONE;
        }
        case NodeKind.Func: {
          const it = node.value;
          switch (it.kind()) {
            case FnKind.Arrow:
              return this.arrowFunctionExpression;
            case FnKind.Decl:
            case FnKind.Expr:
              return this.function_;
            case FnKind.Method:
            case FnKind.Getter:
            case FnKind.Setter:
            case FnKind.Constructor: {
              const owner = it.owner();
              if (owner.kind === NodeKind.Member) {
                const owner2 = owner.value;
                if (owner2.parent().kind !== NodeKind.Class) return kindNamed(oxcKindName(node)) ?? NONE;
              }
              return this.function_;
            }
            default:
              // A `with` statement has a block's tag.
              // A signature.
              return kindNamed(oxcKindName(node)) ?? NONE;
          }
          break matched;
        }
        case NodeKind.Member: {
          const it = node.value;
          if (it.parent().kind === NodeKind.Class) {
            switch (it.kind()) {
              case MemberKind.Property:
                if ((it.flags() & FLAGS_ACCESSOR) !== 0) return this.accessorProperty;
                return this.propertyDefinition;
              case MemberKind.Method:
              case MemberKind.Getter:
              case MemberKind.Setter:
              case MemberKind.Constructor:
                return this.methodDefinition;
              default:
                return kindNamed(oxcKindName(node)) ?? NONE;
            }
            break matched;
          }
          break;
        }
        case NodeKind.Class:
          return this.class_;
        case NodeKind.Param:
          return this.formalParameter;
        case NodeKind.VarDecl: {
          const parent = node.value.parent();
          if (parent.kind === NodeKind.Stmt) {
            const owner = parent.value;
            if (owner.tag() === StmtTag.Try) return this.catchParameter;
          }
          return this.variableDeclarator;
        }
        case NodeKind.Pat:
          switch (node.value.kind().kind) {
            case PatKindTag.Ident:
            case PatKindTag.Missing:
              return this.bindingIdentifier;
            case PatKindTag.Object:
              return this.objectPattern;
            case PatKindTag.Array:
              return this.arrayPattern;
          }
          unreachable();
        case NodeKind.Case:
          return this.switchCase;
        case NodeKind.File:
          return this.program;
      }
      return kindNamed(oxcKindName(node)) ?? NONE;
    }
  }

  /**
   * Of the oxc nodes that `node` represents, the innermost one whose kind is in `kinds` and whose span satisfies
   * `accepts`.
   */
  innermostMatch(this: Pinned<Known>, node: Node, kinds: Lasting<u64[]>, accepts: (a: Span) => boolean): Found | null {
    let part: Span | null;
    matched: {
      if (!kindsHasAnyOf(kinds, this.parts)) {
        part = null;
        break matched;
      }
      switch (node.kind) {
        case NodeKind.Func: {
          const it = node.value;
          if (kindsHas(kinds, this.functionBody)) {
            part = it.bodySpan();
            break matched;
          }
          break;
        }
        case NodeKind.Class: {
          const it = node.value;
          if (kindsHas(kinds, this.classBody)) {
            part = it.bodySpan();
            break matched;
          }
          break;
        }
        case NodeKind.Stmt: {
          const kind = node.value.kind();
          if (kind.kind === StmtKindTag.Interface && kindsHas(kinds, this.tsInterfaceBody)) part = kind.value.bodySpan();
          else if (kind.kind === StmtKindTag.Enum && kindsHas(kinds, this.tsEnumBody)) part = kind.value.bodySpan();
          else part = null;
          break matched;
        }
        case NodeKind.Expr: {
          const e = node.value;
          if (kindsHas(kinds, this.jsxOpeningElement)) {
            const kind = e.kind();
            if (kind.kind === ExprKindTag.Jsx && !kind.value.isFragment()) part = kind.value.openingSpan();
            else part = null;
            break matched;
          }
          break;
        }
      }
      part = null;
    }
    if (part !== null) {
      const found = accepts(part) ? new Found(part, node, /* level */ PART, /* isLeaf */ false) : null;
      if (found !== null) return found;
    }
    const kind = this.kindOf(node);
    if (kindsHas(kinds, kind)) {
      const span = estreeSpan(node);
      const found = accepts(span) ? new Found(span, node, /* level */ ITSELF, /* isLeaf */ kindsHas(this.leaves, kind)) : null;
      if (found !== null) return found;
    }
    if (kindsHas(kinds, this.chainExpression) && node.kind === NodeKind.Expr && isChainRoot(node.value)) {
      const span = estreeSpan(node);
      const found = accepts(span) ? new Found(span, node, /* level */ CHAIN, /* isLeaf */ false) : null;
      if (found !== null) return found;
    }
    // The `: T` of a variable, a parameter, a property or a function's return type.
    if (kindsHas(kinds, this.tsTypeAnnotation) && node.kind === NodeKind.Type) {
      const ty = node.value;
      switch (ty.parent().kind) {
        case NodeKind.Param:
        case NodeKind.VarDecl:
        case NodeKind.Pat:
        case NodeKind.Member:
        case NodeKind.Func: {
          const span = ty.annotationSpan();
          const found = accepts(span) ? new Found(span, node, /* level */ CHAIN, /* isLeaf */ false) : null;
          if (found !== null) return found;
          break;
        }
      }
    }
    if (!kindsHas(kinds, this.exportDeclaration) && !kindsHas(kinds, this.exportDefaultDeclaration)) return null;
    const statement = nodeAsStmt(nodeOwnerOrSelf(node));
    if (statement === null) return null;
    const statementKind = statement.isDefaultExport() ? this.exportDefaultDeclaration : this.exportDeclaration;
    const whole = statement.exportSpan();
    if (!(whole !== null && kindsHas(kinds, statementKind))) return null;
    return accepts(whole) ? new Found(/* span */ whole, node, /* level */ EXPORT, /* isLeaf */ false) : null;
  }
}

/** One bit per index in `table` whose entry is one of `kinds`. */
function bits(table: Bytes, kinds: Lasting<u64[]>): u64 {
  const count = table.length;
  let sum: u64 = 0n;
  for (let i = 0; i < count; i++) {
    if (!kindsHas(kinds, table[i])) continue;
    sum |= wrapU64(1n << u64(i));
  }
  return sum;
}

export function called(kinds: Lasting<u64[]>): Pinned<Called> {
  // All the bits from `first` up to `last`, if the rule is called with `kind`.
  const known = KNOWN.deref();
  const exprs = bits(known.exprs, kinds);
  const stmts = bits(known.stmts, kinds);
  const kind = known.binaryExpression;
  const first = 0 as u32;
  const last = 21 as u32;
  const has2 = kindsHas(kinds, kind);
  const knownKind = known.logicalExpression;
  const first2 = 22 as u32;
  const last2 = 24 as u32;
  const has3 = kindsHas(kinds, knownKind);
  const kind2 = known.sequenceExpression;
  const first3 = 25 as u32;
  const last3 = 25 as u32;
  const has4 = kindsHas(kinds, kind2);
  const kind3 = known.unaryExpression;
  const first4 = 0 as u32;
  const last4 = 6 as u32;
  const has5 = kindsHas(kinds, kind3);
  const kind4 = known.updateExpression;
  const first5 = 7 as u32;
  const last5 = 10 as u32;
  const has6 = kindsHas(kinds, kind4);
  return new Called(
    kinds.slice(),
    exprs,
    /* exprsWithoutJsx */ wrapU64(u64(bitOf(kindsHas(kinds, known.identifierReference))) << u64(1)) |
      wrapU64(u64(bitOf(kindsHas(kinds, known.stringLiteral))) << u64(9)),
    stmts,
    /* binaries */ ((has2 ? ((((1 << ((last + 1) >>> 0)) >>> 0) - 1) & ~(((1 << first) >>> 0) - 1)) >>> 0 : 0) |
      (has3 ? ((((1 << ((last2 + 1) >>> 0)) >>> 0) - 1) & ~(((1 << first2) >>> 0) - 1)) >>> 0 : 0) |
      (has4 ? ((((1 << ((last3 + 1) >>> 0)) >>> 0) - 1) & ~(((1 << first3) >>> 0) - 1)) >>> 0 : 0)) >>>
      0,
    /* unaries */ ((has5 ? ((((1 << ((last4 + 1) >>> 0)) >>> 0) - 1) & ~(((1 << first4) >>> 0) - 1)) >>> 0 : 0) |
      (has6 ? ((((1 << ((last5 + 1) >>> 0)) >>> 0) - 1) & ~(((1 << first5) >>> 0) - 1)) >>> 0 : 0)) >>>
      0,
    /* needsPartLookup */ kindsHasAnyOf(kinds, known.parts),
  );
}

const KNOWN: Pinned<LazyLock<Pinned<Known>, Pinned<Known> | null, Pinned<Known>>> = pinned(
  new LazyLock<Pinned<Known>, Pinned<Known> | null, Pinned<Known>>(null, () => {
    const exprs = repeated(ASK, 38);
    const stmts = repeated(ASK, 31);
    const all: Lasting<[ExprTag, string][]> = [
      [ExprTag.Missing, "JSXEmptyExpression"],
      [ExprTag.PrivateIdentifier, "PrivateIdentifier"],
      [ExprTag.Super, "Super"],
      [ExprTag.Null, "NullLiteral"],
      [ExprTag.True, "BooleanLiteral"],
      [ExprTag.False, "BooleanLiteral"],
      [ExprTag.Number, "NumericLiteral"],
      [ExprTag.BigInt, "BigIntLiteral"],
      [ExprTag.Regex, "RegExpLiteral"],
      [ExprTag.Template, "TemplateLiteral"],
      [ExprTag.TaggedTemplate, "TaggedTemplateExpression"],
      [ExprTag.Index, "ComputedMemberExpression"],
      [ExprTag.Call, "CallExpression"],
      [ExprTag.New, "NewExpression"],
      [ExprTag.Cond, "ConditionalExpression"],
      [ExprTag.Await, "AwaitExpression"],
      [ExprTag.Yield, "YieldExpression"],
      [ExprTag.Satisfies, "TSSatisfiesExpression"],
      [ExprTag.NonNull, "TSNonNullExpression"],
      [ExprTag.Instantiation, "TSInstantiationExpression"],
      [ExprTag.ImportCall, "ImportExpression"],
      [ExprTag.ImportMeta, "ImportMeta"],
      [ExprTag.NewTarget, "NewTarget"],
    ];
    for (const [tag, name] of all) {
      const next = kindNamed(name) ?? NONE;
      exprs[tag] = next;
    }
    const all2: Lasting<[StmtTag, string][]> = [
      [StmtTag.Empty, "EmptyStatement"],
      [StmtTag.Debugger, "DebuggerStatement"],
      [StmtTag.Var, "VariableDeclaration"],
      [StmtTag.Interface, "TSInterfaceDeclaration"],
      [StmtTag.TypeAlias, "TSTypeAliasDeclaration"],
      [StmtTag.Enum, "TSEnumDeclaration"],
      [StmtTag.Module, "TSNamespaceDeclaration"],
      [StmtTag.Return, "ReturnStatement"],
      [StmtTag.If, "IfStatement"],
      [StmtTag.For, "ForStatement"],
      [StmtTag.ForIn, "ForInStatement"],
      [StmtTag.ForOf, "ForOfStatement"],
      [StmtTag.While, "WhileStatement"],
      [StmtTag.DoWhile, "DoWhileStatement"],
      [StmtTag.Block, "BlockStatement"],
      [StmtTag.Switch, "SwitchStatement"],
      [StmtTag.Try, "TryStatement"],
      [StmtTag.Throw, "ThrowStatement"],
      [StmtTag.Break, "BreakStatement"],
      [StmtTag.Continue, "ContinueStatement"],
      [StmtTag.Labeled, "LabeledStatement"],
      [StmtTag.Import, "ImportDeclaration"],
      [StmtTag.ImportEquals, "TSImportEqualsDeclaration"],
      [StmtTag.ExportStar, "ExportAllDeclaration"],
      [StmtTag.ExportDefault, "ExportDefaultDeclaration"],
      [StmtTag.ExportAssign, "TSExportAssignment"],
      [StmtTag.ExportAsNamespace, "TSNamespaceExportDeclaration"],
    ];
    for (const [tag, name] of all2) {
      const next = kindNamed(name) ?? NONE;
      stmts[tag] = next;
    }
    const declarations: Lasting<u64[]> = [0n, 0n, 0n];
    for (const name of ["VariableDeclaration", "VariableDeclarator", "FormalParameter", "CatchParameter"] as const) {
      kindsInsert(declarations, kindNamed(name) ?? NONE);
    }
    const leaves: Lasting<u64[]> = [0n, 0n, 0n];
    const all4: Lasting<string[]> = [
      "IdentifierReference",
      "BindingIdentifier",
      "IdentifierName",
      "PrivateIdentifier",
      "LabelIdentifier",
      "StringLiteral",
      "NumericLiteral",
      "BigIntLiteral",
      "NullLiteral",
      "RegExpLiteral",
      "ThisExpression",
      "ImportMeta",
      "JSXText",
      "DebuggerStatement",
      "BreakStatement",
      "ContinueStatement",
    ];
    for (const name of all4) kindsInsert(leaves, kindNamed(name) ?? NONE);
    const parts: Lasting<u64[]> = [0n, 0n, 0n];
    for (const name of ["FunctionBody", "ClassBody", "JSXOpeningElement", "TSInterfaceBody", "TSEnumBody"] as const) {
      kindsInsert(parts, kindNamed(name) ?? NONE);
    }
    const exprs2 = kept(exprs);
    const stmts2 = kept(stmts);
    const program = kindNamed("Program") ?? NONE;
    const identifierReference = kindNamed("IdentifierReference") ?? NONE;
    const stringLiteral2 = kindNamed("StringLiteral") ?? NONE;
    const staticMemberExpression = kindNamed("StaticMemberExpression") ?? NONE;
    const privateFieldExpression = kindNamed("PrivateFieldExpression") ?? NONE;
    const unaryExpression = kindNamed("UnaryExpression") ?? NONE;
    const updateExpression = kindNamed("UpdateExpression") ?? NONE;
    const binaryExpression = kindNamed("BinaryExpression") ?? NONE;
    const logicalExpression = kindNamed("LogicalExpression") ?? NONE;
    const sequenceExpression = kindNamed("SequenceExpression") ?? NONE;
    const function_ = kindNamed("Function") ?? NONE;
    const arrowFunctionExpression = kindNamed("ArrowFunctionExpression") ?? NONE;
    const class_ = kindNamed("Class") ?? NONE;
    const formalParameter = kindNamed("FormalParameter") ?? NONE;
    const catchParameter = kindNamed("CatchParameter") ?? NONE;
    const variableDeclarator = kindNamed("VariableDeclarator") ?? NONE;
    const bindingIdentifier = kindNamed("BindingIdentifier") ?? NONE;
    const objectPattern = kindNamed("ObjectPattern") ?? NONE;
    const arrayPattern = kindNamed("ArrayPattern") ?? NONE;
    const switchCase = kindNamed("SwitchCase") ?? NONE;
    const chainExpression = kindNamed("ChainExpression") ?? NONE;
    const tsTypeAnnotation = kindNamed("TSTypeAnnotation") ?? NONE;
    const exportDefaultDeclaration = kindNamed("ExportDefaultDeclaration") ?? NONE;
    const exportDeclaration = kindNamed("ExportDeclaration") ?? NONE;
    const functionBody = kindNamed("FunctionBody") ?? NONE;
    const classBody = kindNamed("ClassBody") ?? NONE;
    const jsxOpeningElement = kindNamed("JSXOpeningElement") ?? NONE;
    const tsInterfaceBody = kindNamed("TSInterfaceBody") ?? NONE;
    const tsEnumBody = kindNamed("TSEnumBody") ?? NONE;
    const leafExprs: u64 = bits(exprs, leaves) | 2n | 0x200n;
    const leafStmts = bits(stmts, leaves);
    const methodDefinition = kindNamed("MethodDefinition") ?? NONE;
    const propertyDefinition2 = kindNamed("PropertyDefinition") ?? NONE;
    const accessorProperty = kindNamed("AccessorProperty") ?? NONE;
    const declarations2: Lasting<u64[]> = declarations.slice();
    const leaves2: Lasting<u64[]> = leaves.slice();
    const parts2: Lasting<u64[]> = parts.slice();
    return pinned(
      new Known(
        exprs2.slice(),
        stmts2.slice(),
        program,
        identifierReference,
        stringLiteral2,
        staticMemberExpression,
        privateFieldExpression,
        unaryExpression,
        updateExpression,
        binaryExpression,
        logicalExpression,
        sequenceExpression,
        function_,
        arrowFunctionExpression,
        class_,
        formalParameter,
        catchParameter,
        variableDeclarator,
        bindingIdentifier,
        objectPattern,
        arrayPattern,
        switchCase,
        chainExpression,
        tsTypeAnnotation,
        exportDefaultDeclaration,
        exportDeclaration,
        functionBody,
        classBody,
        jsxOpeningElement,
        tsInterfaceBody,
        tsEnumBody,
        declarations2.slice(),
        leaves2.slice(),
        parts2.slice(),
        leafExprs,
        leafStmts,
        methodDefinition,
        propertyDefinition2,
        accessorProperty,
      ),
    );
  }),
);

/**
 * oxc's name for `node`, derived from its `estreeTypeName`. Covers the nodes that `Known.kindOf` doesn't
 * handle itself. Empty if oxc has a node kind for it that no rule is called with.
 */
function oxcKindName(node: Node): string {
  const name = estreeTypeName(node);
  if (name === "Identifier" && node.kind === NodeKind.Expr) return "IdentifierReference";
  if (name === "Identifier") return "BindingIdentifier";
  if (name === "Literal") return "StringLiteral";
  if (
    name === "FunctionDeclaration" ||
    name === "FunctionExpression" ||
    name === "TSDeclareFunction" ||
    name === "TSEmptyBodyFunctionExpression"
  )
    return "Function";
  if (name === "ClassDeclaration" || name === "ClassExpression") return "Class";
  if (name === "Property" && node.kind === NodeKind.PatProp) return "BindingProperty";
  if (name === "Property" && node.kind === NodeKind.Prop) {
    const prop = node.value;
    const parent = prop.parent();
    if (parent.kind === NodeKind.Expr) {
      const owner = parent.value;
      if (isAssignmentTarget(owner)) {
        if (prop.kind() === PropKind.Shorthand) return "AssignmentTargetPropertyIdentifier";
        return "AssignmentTargetPropertyProperty";
      }
    }
    return "ObjectProperty";
  }
  if (name === "ObjectPattern" && node.kind === NodeKind.Expr) return "ObjectAssignmentTarget";
  if (name === "ArrayPattern" && node.kind === NodeKind.Expr) return "ArrayAssignmentTarget";
  if ((name === "RestElement" || name === "AssignmentPattern") && (node.kind === NodeKind.Expr || node.kind === NodeKind.Prop)) return "";
  if (name === "RestElement") return "BindingRestElement";
  if (name === "ExportNamedDeclaration" && node.kind === NodeKind.Stmt) {
    const kind = node.value.kind();
    if (kind.kind === StmtKindTag.ExportNamed) {
      const export_ = kind.value;
      if (export_.hasFrom()) return "ExportFromDeclaration";
    }
    return "ExportNamedDeclaration";
  }
  if (name === "TSAbstractMethodDefinition") return "MethodDefinition";
  if (name === "TSAbstractPropertyDefinition") return "PropertyDefinition";
  if (name === "TSAbstractAccessorProperty") return "AccessorProperty";
  if (name === "ExpressionStatement" && node.kind === NodeKind.Stmt && node.value.directive() !== null) return "Directive";
  return name;
}

const EXPORT: u8 = 0;

/** A `ChainExpression`, or the annotation around a type. */
const CHAIN: u8 = 1;

const ITSELF: u8 = 2;

/** A body, or the opening tag. */
const PART: u8 = 3;

const LEVELS: u32 = 4;

/** An oxc node. */
class Found implements Value {
  constructor(
    readonly span: Span,
    /** The node that represents it in our tree. */
    readonly node: Node,
    readonly level: u8,
    /** True if it has no child nodes. */
    readonly isLeaf: boolean,
  ) {}
}

/**
 * An oxc node's span. `node` is the node that represents it in our tree, and its level. `node` is `null` for a leaf,
 * since nothing with the same span can be deeper, and for a node that wasn't found, where the diagnostic's span
 * replaces it.
 */
export class CalledNode implements Value {
  constructor(
    readonly span: Span,
    readonly node: [Packed, u8] | null,
  ) {}
}

/**
 * How many oxc nodes enclose the one identified by `node` and `level` and have the same `span`. A pre-order walk
 * enters those first.
 */
export function depth(file: File, given: [Packed, u8], span: Span): u32 {
  const [node, level] = given;
  let at = node.unpack(file);
  let enclosing: u32 = bitOf(level === PART && estreeSpan(at).equals(span));
  while (at.kind !== NodeKind.File) {
    at = estreeParent(at);
    if (!estreeSpan(at).equals(span)) break;
    enclosing = (enclosing + 1) >>> 0;
  }
  return ((Math.imul(enclosing, LEVELS) >>> 0) + level) >>> 0;
}

/** The pattern that declares the variable that the name at `label` refers to, if it is a variable or a parameter. */
function declarationOf(file: File, label: Span): Pat | null {
  const reference = referenceAt(file, label.start);
  if (!(reference !== null && reference.span().equals(label))) return null;
  const referenceSymbol = reference.symbol();
  if (referenceSymbol === null) return null;
  const referenceSymbolFile = referenceSymbol.file;
  const variable = referenceSymbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(referenceSymbolFile).declarationsOf(variable) : [];
  const symbol2 = reference.symbol();
  if (symbol2 === null) return null;
  const file2 = symbol2.file;
  const variable2 = symbol2.variable();
  const decls: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(file2, decl);
    break;
  }
  if (found === null) return null;
  if (found.kind === DeclarationTag.Var || found.kind === DeclarationTag.Param) {
    const pat = found.value;
    return !pat.span().equals(label) ? pat : null;
  }
  return null;
}

/** The value of a node that has a name or key and a value. */
function valueOf(node: Node): Node | null {
  let value: Expr | null;
  switch (node.kind) {
    case NodeKind.Member: {
      const it = node.value;
      const func = it.func();
      if (func !== null) return { kind: NodeKind.Func, value: func };
      value = it.init();
      break;
    }
    case NodeKind.Prop:
      value = node.value.value();
      break;
    case NodeKind.VarDecl:
      value = node.value.init();
      break;
    default:
      value = null;
  }
  if (value === null) return null;
  return normalize({ kind: NodeKind.Expr, value });
}

/** Finds the nodes for a file's diagnostics. */
export class NodeFinder implements Value {
  constructor(
    readonly file: File,
    readonly known: Pinned<Known>,
    readonly hasNoJsx: boolean,
    /** The node where the last search ended, and the start of the span it searched for. */
    public last: Node,
    public lastStart: u32,
    /** Memoized results for each rule that had to walk far up the tree. */
    readonly far: Inline<Pinned<HashMap<u16, Pinned<AncestorMemo<Found>>, typeof OfU162, Records<AncestorMemo<Found>>>>>,
  ) {}

  static new(file: File): NodeFinder {
    "use inline";
    return new NodeFinder(
      file,
      KNOWN.deref(),
      file.hir.jsx.length === 0,
      /* last */ { kind: NodeKind.File, value: file },
      /* lastStart */ 0,
      /* far */ HashMap.default2_2(OfU162),
    );
  }

  /**
   * The fast path of `NodeFinder.of`, which covers most diagnostics: `node`, the node of `it`, is an expression
   * or statement that oxlint calls the rule with. `null` if it isn't, or if a bit test can't tell.
   */
  byBitTest(this: Pinned<NodeFinder>, called: Pinned<Called>, node: Packed, it: Pinned<Diagnostic>): CalledNode | null {
    if (called.needsPartLookup) return null;
    const known = this.known;
    const other = node.unpack(this.file);
    let node2: Packed;
    let level: u8;
    let isLeaf: boolean;
    let span: Span;
    if (other.kind === NodeKind.Expr) {
      const e = other.value;
      const tag = e.tag();
      const tags: u64 = called.exprs | (this.hasNoJsx ? called.exprsWithoutJsx : 0n);
      let isCalledWith: boolean = ((tags >> u64(tag)) & 1n) !== 0n;
      if (!isCalledWith) {
        switch (tag) {
          case ExprTag.Binary: {
            const binaryOp = e.binaryOp();
            if (binaryOp === null) return null;
            isCalledWith = ((called.binaries >>> binaryOp) & 1) !== 0;
            break;
          }
          case ExprTag.Unary: {
            const unaryOp = e.unaryOp();
            if (unaryOp === null) return null;
            isCalledWith = ((called.unaries >>> unaryOp) & 1) !== 0;
            break;
          }
          case ExprTag.Fn:
          case ExprTag.Class:
            // Functions and classes are separate nodes.
            return null;
          default:
            isCalledWith = tag < 38 && known.exprs[tag] === ASK && kindsHas(called.kinds, known.kindOf({ kind: NodeKind.Expr, value: e }));
        }
      }
      let level2: u8;
      if (isCalledWith) level2 = ITSELF;
      else if (!isCalledWith && kindsHas(called.kinds, known.chainExpression) && isChainRoot(e)) level2 = CHAIN;
      else return null;
      const span2 = it.hasExplicitNode ? e.span() : it.span;
      const isLeaf2 = level2 === ITSELF && ((known.leafExprs >> u64(tag)) & 1n) !== 0n;
      node2 = node;
      level = level2;
      isLeaf = isLeaf2;
      span = span2;
    } else if (other.kind === NodeKind.Stmt) {
      const statement = other.value;
      const tag = statement.tag();
      // An exported statement is inside another oxc node, which starts at the `export`.
      if (((called.stmts >> u64(tag)) & 1n) === 0n || statement.isExported() || statement.isWith()) return null;
      const span2 = it.hasExplicitNode ? statement.span() : it.span;
      node2 = node;
      level = ITSELF;
      isLeaf = ((known.leafStmts >> u64(tag)) & 1n) !== 0n;
      span = span2;
    } else {
      const other2 = normalize(other);
      const kind = known.kindOf(other2);
      if (!kindsHas(called.kinds, kind)) return null;
      node2 = nodePacked(other2);
      level = ITSELF;
      isLeaf = kindsHas(known.leaves, kind);
      span = estreeSpan(other2);
    }
    return new CalledNode(span, !isLeaf ? [node2, level] : null);
  }

  /**
   * The innermost node around `label`.
   *
   * It walks up from `last`, then down. `last` is where the previous search ended, or a node that starts after the
   * previous search's span and no later than `label`. Searches come sorted by start, longer first, which is
   * pre-order. So a node that has been left is never visited again, and all the searches together traverse each edge
   * of the tree once up and once down.
   */
  innermostEnclosing(this: Pinned<NodeFinder>, label: Span): Node {
    let at = this.last;
    while (at.kind !== NodeKind.File) {
      const span = nodeSpan(at);
      if (!!(span.containsOffset(label.start) && label.end <= span.end)) break;
      at = nodeParent(at);
    }
    for (;;) {
      let inner: Node | null = null as Node | null;
      nodeForEachChildNear(at, label.start, child => {
        if (inner === null) {
          const span = nodeSpan(child);
          if (span.containsOffset(label.start) && label.end <= span.end) {
            inner = child;
            return;
          }
        }
      });
      const child = inner;
      if (child !== null) at = child;
      else return at;
    }
  }

  /** `from` is the innermost node around `label`, or without a `label`, the reported node. */
  find(this: Pinned<NodeFinder>, rule: u16, kinds: Lasting<u64[]>, from: Node, label: Span | null): CalledNode {
    const known = this.known;
    // Normalize to a single node where oxc has a single node.
    let from2: Node;
    done: {
      if (from.kind === NodeKind.Expr) {
        const tag = from.value.tag();
        if (!(tag === ExprTag.Fn || tag === ExprTag.Class)) {
          from2 = from;
          break done;
        }
      }
      done2: {
        if (from.kind === NodeKind.Stmt) {
          const tag = from.value.tag();
          if (!(tag === StmtTag.Fn || tag === StmtTag.Class)) {
            from2 = from;
            break done2;
          }
        }
        from2 = normalize(from);
      }
    }
    // Most rules report the node they're called with.
    const kind = known.kindOf(from2);
    const own = estreeSpan(from2);
    if (label === null && kindsHas(kinds, kind) && !kindsHasAnyOf(kinds, known.parts)) {
      const found = new Found(/* span */ own, /* node */ from2, /* level */ ITSELF, /* isLeaf */ kindsHas(known.leaves, kind));
      return new CalledNode(found.span, !found.isLeaf ? [nodePacked(found.node), found.level] : null);
    }
    // Or they're called with a part of it: an element's opening tag, a function's body.
    if (label === null) {
      const found = known.innermostMatch(from2, kinds, given => true);
      if (found !== null) return new CalledNode(found.span, !found.isLeaf ? [nodePacked(found.node), found.level] : null);
    }
    const label2 = label ?? own;
    const notFound = new CalledNode(label2, null);
    const containsLabel = (it: Span): boolean => it.contains(label2);
    const followsLabel = (it: Span): boolean => it.start >= label2.end;
    const found = known.innermostMatch(from2, kinds, containsLabel);
    if (found !== null) return new CalledNode(found.span, !found.isLeaf ? [nodePacked(found.node), found.level] : null);
    if (kindsIsSubsetOf(kinds, known.leaves)) return notFound;
    // The rule may report a name or a key but be called with the value, like a method's function.
    const parent = estreeParent(from2);
    const f = (node: Node): Found | null => {
      const nodeValueOf = valueOf(node);
      if (nodeValueOf === null) return null;
      return known.innermostMatch(nodeValueOf, kinds, followsLabel);
    };
    const innermostMatch = f(from2) ?? known.innermostMatch(parent, kinds, containsLabel);
    let found2: Found | null;
    if (innermostMatch !== null) {
      found2 = innermostMatch;
    } else {
      const f2 = (node: Node): Found | null => {
        const nodeValueOf = valueOf(node);
        if (nodeValueOf === null) return null;
        return known.innermostMatch(nodeValueOf, kinds, followsLabel);
      };
      found2 = f2(parent);
    }
    let found3: Found | null;
    if (found2 !== null) {
      found3 = found2;
    } else {
      const far = this.far.getOrInsertWith(rule, () => AncestorMemo.default());
      found3 = far.findWith(parent, estreeParent, (child, node) => known.innermostMatch(node, kinds, it => it.contains(estreeSpan(child))));
    }
    if (found3 !== null) {
      const found = found3;
      return new CalledNode(found.span, !found.isLeaf ? [nodePacked(found.node), found.level] : null);
    }
    return notFound;
  }

  /**
   * The node that oxlint calls the rule with index `rule` with when it reports `label`. `kinds` are the kinds it
   * calls the rule with. `node` is the reported node, if a node was reported, or the node the rule stated. Returns
   * `null` if `NodeFinder.search` is needed.
   */
  of(this: Pinned<NodeFinder>, rule: u16, kinds: Lasting<u64[]>, label: Span, node: Packed | null): CalledNode | null {
    // A rule that's only called with declarations but reports a name elsewhere is reporting a use of that variable.
    if (kindsIsSubsetOf(kinds, this.known.declarations) && !kindsIsEmpty(kinds)) {
      const pat = declarationOf(this.file, label);
      if (pat !== null) return this.find(rule, kinds, { kind: NodeKind.Pat, value: pat }, null);
    }
    if (node === null) return null;
    const node2 = node.unpack(this.file);
    return this.find(rule, kinds, node2, null);
  }

  /**
   * `NodeFinder.of` for a token, a name or a span. Calls must come sorted by start, longer first. `near` is a
   * node that starts no later than `label`, with its start.
   */
  search(this: Pinned<NodeFinder>, rule: u16, kinds: Lasting<u64[]>, label: Span, near: [u32, Packed] | null): CalledNode {
    if (near !== null) {
      const [start, node] = near;
      if (start > this.lastStart) this.last = node.unpack(this.file);
    }
    const from = this.innermostEnclosing(label);
    this.last = from;
    this.lastStart = label.start;
    return this.find(rule, kinds, from, label);
  }
}
