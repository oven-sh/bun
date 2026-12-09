"use on demand";
"use among threads";
import { type Bytes, cut, endsWithText, isAsciiUpper, isSame, isText } from "../../../rust/bytes.ts";
import { failureOf, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { Records } from "../../../rust/records.ts";
import { Vec, partitionPoint, pinned, reversePart, sortPart } from "../../../rust/vec.ts";
import { letters, subarray } from "dough";
import { contains } from "../../bun-core/string/immutable.ts";
import {
  Class,
  ExportSpec,
  FnBodyKind,
  Func,
  ImportSpec,
  type Key,
  KeyKindTag,
  Member,
  Modifier,
  Param,
  Prop,
  getValueOfFnBody,
} from "../ast/decl.ts";
import { type Call, Expr, ExprKindTag, type Jsx } from "../ast/expr.ts";
import { type Iter, type List, body, slice } from "../ast/index.ts";
import type { Name } from "../ast/name.ts";
import { type FromFrom, astNodeNodeFrom, nodeFromAstStmtStmt, nodeFromExprExpr, nodeParent } from "../ast/node.ts";
import { type Pat, PatElem, PatKindTag, PatProp } from "../ast/pat.ts";
import { Case, Stmt, StmtKindTag, StmtTag, VarDecl, getValueOfStmtKind_4 } from "../ast/stmt.ts";
import { TypeKindTag, TypeNode } from "../ast/ty.ts";
import { type Node, NodeKind, nodeForEachChild } from "../ast/walk.ts";
import { Compiler, Flavor } from "./compile.ts";
import { Finding } from "./finding.ts";
import { ThrownVecFindingFinding } from "./records.ts";
import { ProgramSuppressions, findProgramSuppressions, removeFlowSuppressed, suppressionsToDiagnostics } from "./suppression.ts";
import { type File, groupedExpr } from "../runner.ts";
import { mentionsBit, mentionsHookName } from "../source.ts";
import { Span } from "../span.ts";
import { MEMO_OR_FORWARD_REF_BITS } from "../tables.ts";
import { bitOfName, bitsOfNames } from "../../model/lint/source.ts";
import { ErrorCategory } from "../../react-compiler/diagnostics/index.ts";
import { isHookName } from "../../react-compiler/hir/environment.ts";
import { ReactFunctionType } from "../../react-compiler/hir/index.ts";
import type { Categories } from "../../react-compiler/lint.ts";
import {
  Chain,
  EMPTY_ID_LIST,
  ExprTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_DEFINITE,
  FLAGS_OPTIONAL,
  FLAGS_OVERRIDE,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_PUBLIC,
  FLAGS_READONLY,
  FnKind,
  Keyword,
  MemberKind,
  PropKind,
  UnOp,
  VarKind,
} from "../../sema/hir.ts";

const USING_BIT: u32 = bitOfName("using");

/** oxlint's `eslint_suppression_rules`: the compiler's defaults, plus oxlint's names for the same rules. */
const ESLINT_SUPPRESSION_RULES: [string, string, string, string] = [
  "react-hooks/exhaustive-deps",
  "react-hooks/rules-of-hooks",
  "react/exhaustive-deps",
  "react/rules-of-hooks",
];

const COMPILE_PROGRAM_TABLE: Lasting<string[]> = [
  ESLINT_SUPPRESSION_RULES[0],
  ESLINT_SUPPRESSION_RULES[1],
  ESLINT_SUPPRESSION_RULES[2],
  ESLINT_SUPPRESSION_RULES[3],
];

/** Directives that opt a function out of memoization */
const OPT_OUT_DIRECTIVES: [string, string] = ["use no forget", "use no memo"];

const FIND_DIRECTIVE_DISABLING_MEMOIZATION_TABLE: Lasting<string[]> = [OPT_OUT_DIRECTIVES[0], OPT_OUT_DIRECTIVES[1]];

const NAMES: [string, string] = ["forwardRef", "memo"];

const GET_CALLEE_NAME_IF_REACT_API_TABLE: Lasting<string[]> = [NAMES[0], NAMES[1]];

/** Directives that opt a function into memoization */
const OPT_IN_DIRECTIVES: [string, string] = ["use forget", "use memo"];

const MAY_HAVE_REACT_CODE_TABLE: Lasting<string[]> = [OPT_IN_DIRECTIVES[0], OPT_IN_DIRECTIVES[1]];

const MAY_HAVE_REACT_CODE_TABLE_BITS: Lasting<u32[]> = bitsOfNames(MAY_HAVE_REACT_CODE_TABLE);

/** oxc's `getReactCompilerRuntimeModule` */
const REACT_COMPILER_RUNTIME_MODULE: string = "react/compiler-runtime";

/** A function found in the program that should be compiled. */
class CompileSource implements Value {
  constructor(
    readonly fnType: ReactFunctionType,
    readonly fnNode: Func,
  ) {}
}

/**
 * True if one of the string statements at the start of the function's body is one of `directives`. oxc compares their
 * values. Babel's `DirectiveLiteral.value` is the raw text between the quotes.
 */
function hasBodyDirective(func: Func, flavor: Flavor, directives: Lasting<string[]>): boolean {
  const bodyStatements = func.bodyStatements();
  const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
  let found: boolean = false;
  outer: for (const part of all) {
    for (const stmt of part.each(Stmt)) {
      const f = (statement: Stmt): [Expr, Name] | null => {
        const kind = statement.kind();
        if (kind.kind === StmtKindTag.Expr) {
          const expression = kind.value;
          if (!expression.isParenthesized()) {
            const expressionString = expression.asString();
            if (expressionString === null) return null;
            return [expression, expressionString];
          }
        }
        return null;
      };
      const expr = f(stmt);
      if (expr === null) break outer;
      const [expression, value] = expr;
      let holds: boolean;
      if (flavor === Flavor.Oxlint) {
        holds = value.isAny(directives);
      } else {
        const text = expression.text();
        if (text.length >= 2) {
          const rawText = cut(text, 1, text.length - 1);
          holds = directives.some(x => isText(rawText, x));
        } else {
          holds = false;
        }
      }
      if (holds) {
        found = true;
        break outer;
      }
    }
  }
  return found;
}

function tryFindDirectiveEnablingMemoization(func: Func, flavor: Flavor): boolean {
  return hasBodyDirective(func, flavor, MAY_HAVE_REACT_CODE_TABLE);
}

function findDirectiveDisablingMemoization(func: Func, flavor: Flavor): boolean {
  return hasBodyDirective(func, flavor, FIND_DIRECTIVE_DISABLING_MEMOIZATION_TABLE);
}

/** Check if a name looks like a React component (starts with uppercase letter). */
function isComponentName(name: Bytes): boolean {
  return name.length > 0 && isAsciiUpper(name[0]);
}

/**
 * True if `expr` is in a `ParenthesizedExpression`. oxc's tree has these nodes, and a match on an expression's kind
 * doesn't see through them. Babel's tree doesn't have them.
 */
function isParenthesizedExpression(expr: Expr, flavor: Flavor): boolean {
  "use inline";
  return flavor === Flavor.Oxlint && expr.isParenthesized();
}

/**
 * Check if an expression is a hook call (identifier with hook name, or member expression `PascalCase.useHook`). The
 * `Foo?.useHook` in `(Foo?.useHook)()` doesn't count: Babel has a different node type for it, and oxc sees the
 * parentheses.
 */
function exprIsHook(expr: Expr, flavor: Flavor): boolean {
  if (isParenthesizedExpression(expr, flavor)) return false;
  const kind = expr.kind();
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    return isHookName(name.bytes());
  }
  if (kind.kind === ExprKindTag.Dot && kind.chain === Chain.No) {
    const obj = kind.obj;
    if (!(isHookName(kind.name.bytes()) && !isParenthesizedExpression(obj, flavor))) return false;
    const ident = obj.asIdent();
    return ident !== null && isComponentName(ident.bytes());
  }
  return false;
}

/**
 * True if neither the call nor its callee has a `?.`. That's Babel's `CallExpression`, as opposed to its
 * `OptionalCallExpression`. oxc's `expr_contains_optional` stops at parentheses and at `!`, which makes no difference
 * for a callee that `exprIsHook` accepts.
 */
function isRegularCall(call: Call): boolean {
  return call.chain() === Chain.No;
}

/**
 * Babel's `FunctionDeclaration`, `FunctionExpression` and `ArrowFunctionExpression`. These can be compiled, and a
 * search inside a function doesn't descend into them. A method is none of these.
 */
function isFunction(func: Func): boolean {
  "use inline";
  const kind = func.kind();
  if (kind === FnKind.Decl || kind === FnKind.Expr || kind === FnKind.Arrow) return true;
  return false;
}

/** Check if an expression is a "non-node" return value (indicating the function is not a React component). */
function isNonNode(expr: Expr): boolean {
  "use inline";
  switch (expr.tag()) {
    case ExprTag.Object:
    case ExprTag.Fn:
    case ExprTag.BigInt:
    case ExprTag.Class:
    case ExprTag.New:
      return true;
    default:
      return false;
  }
}

/** Worklist for the searches inside a function: the nodes still to visit, in no particular order. */
class Search implements Value {
  constructor(
    readonly flavor: Flavor,
    readonly pending: Inline<Pinned<Vec<Node>>>,
  ) {}

  moved(): Search {
    return new Search(this.flavor, this.pending.moved());
  }

  static new(flavor: Flavor): Search {
    return new Search(flavor, new Vec<Node>());
  }

  look<U extends FromFrom>(this: Pinned<Search>, node: U): void {
    this.pending.push(astNodeNodeFrom(node));
  }

  lookAllList<
    T_ extends { isSynthetic(): boolean; span(): Span } & FromFrom,
    U extends { intoIter(): Iter<T_> },
    TClass extends { fromRaw(file: File, id: u32): T_ },
  >(this: Pinned<Search>, nodes: U, classOfT: TClass): void {
    const iterator: Pinned<Iter<T_>> = nodes.intoIter();
    for (let next: T_ | null = iterator.next(classOfT); next !== null; next = iterator.next(classOfT)) {
      this.pending.push(astNodeNodeFrom(next));
    }
  }

  lookAll<U extends FromFrom>(this: Pinned<Search>, nodes: U | null): void {
    "use inline";
    const all: Lasting<U[]> = nodes !== null ? [nodes] : [];
    for (const item of all) this.pending.push(astNodeNodeFrom(item));
  }

  /**
   * Queues all of `node`'s children, like Babel's `traverse`, except types. There's nothing to find in a type,
   * unless a member's name is computed from something that TypeScript doesn't allow there.
   */
  lookInto(this: Pinned<Search>, node: Node): void {
    "use inline";
    const pending = this.pending;
    nodeForEachChild(node, child => {
      if (!(child.kind === NodeKind.Type || child.kind === NodeKind.TypeParam)) {
        pending.push(child);
        return;
      }
    });
  }

  /**
   * Check if a function returns non-node values. The `return` statements are visited in source order, and the last
   * one visited decides.
   */
  returnsNonNodeFn(this: Pinned<Search>, func: Func): boolean {
    const flavor = this.flavor;
    const body = func.body();
    if (flavor === Flavor.Oxlint && body.kind === FnBodyKind.Expr) {
      const expr = body.value;
      return isNonNode(expr);
    }
    let last: Stmt | null;
    if (flavor === Flavor.Eslint && func.file.hasClasses()) {
      last = this.lastReturnStatement(func);
    } else {
      const { file, id: at } = func;
      const [from, to]: [usize, usize] = (at < file.bound.fns.length ? file.bound.fns[at].returns : EMPTY_ID_LIST).range();
      const ids: Lasting<u32[]> = from <= to && to <= file.bound.ids.length ? subarray(file.bound.ids, from, to) : [];
      let best: Stmt | null = null;
      let top: u32 | null = null;
      for (const id of ids) {
        const item = Stmt.new(file, id);
        const key = item.span().start;
        if (top === null || orderOf(key, top) >= 0) {
          best = item;
          top = key;
        }
      }
      last = best;
    }
    const stmtKind = last !== null ? last.kind() : null;
    const funcBody = func.body();
    if (
      (stmtKind !== null && stmtKind.kind === StmtKindTag.Return && stmtKind.value !== null) ||
      (stmtKind === null && funcBody.kind === FnBodyKind.Expr)
    ) {
      const arg =
        stmtKind !== null && stmtKind.kind === StmtKindTag.Return && stmtKind.value !== null
          ? getValueOfStmtKind_4(stmtKind)!
          : stmtKind === null && funcBody.kind === FnBodyKind.Expr
            ? getValueOfFnBody(funcBody)
            : unreachable();
      return isNonNode(arg);
    }
    if (stmtKind !== null) return true;
    return false;
  }

  /**
   * The plugin's `returnsNonNode` skips nested functions and object methods, but not class methods, so their
   * `return` statements count as the function's.
   */
  lastReturnStatement(this: Pinned<Search>, func: Func): Stmt | null {
    let last: Stmt | null = null;
    this.pending.length = 0;
    this.lookInto({ kind: NodeKind.Func, value: func });
    while (this.pending.length > 0) {
      const node = this.pending.pop();
      if (node.kind === NodeKind.Func) {
        const nested = node.value;
        if (nested.owner().kind !== NodeKind.Member) continue;
      }
      if (node.kind === NodeKind.Stmt) {
        const statement = node.value;
        if (statement.tag() === StmtTag.Return) {
          if (last === null || last.span().start < statement.span().start) last = statement;
        }
      }
      this.lookInto(node);
    }
    return last;
  }

  /** Check if a function calls hooks or creates JSX, in its parameters or its body, not in nested functions. */
  callsHooksOrCreatesJsx(this: Pinned<Search>, func: Func): boolean {
    this.pending.length = 0;
    if (this.flavor === Flavor.Eslint) return this.callsHooksOrCreatesJsxAnywhere(func);
    this.callsHooksOrCreatesJsxInParams(func);
    const body = func.body();
    switch (body.kind) {
      case FnBodyKind.Block: {
        const statements = body.value;
        this.lookAllList<Stmt, List<Stmt>, typeof Stmt>(statements, Stmt);
        break;
      }
      case FnBodyKind.Expr: {
        const expr = body.value;
        this.look(expr);
        break;
      }
      case FnBodyKind.None:
        break;
    }
    while (this.pending.length > 0) {
      const node = this.pending.pop();
      switch (node.kind) {
        case NodeKind.Stmt: {
          const stmt = node.value;
          this.callsHooksOrCreatesJsxInStmt(stmt);
          break;
        }
        case NodeKind.Expr: {
          const expr = node.value;
          if (this.callsHooksOrCreatesJsxInExpr(expr)) return true;
          break;
        }
        case NodeKind.Pat: {
          const pattern = node.value;
          this.callsHooksOrCreatesJsxInBinding(pattern);
          break;
        }
      }
    }
    return false;
  }

  /**
   * The plugin's `callsHooksOrCreatesJsx`: everywhere except in nested functions. Object and class methods don't
   * count as nested functions.
   */
  callsHooksOrCreatesJsxAnywhere(this: Pinned<Search>, func: Func): boolean {
    this.lookInto({ kind: NodeKind.Func, value: func });
    while (this.pending.length > 0) {
      const node = this.pending.pop();
      if (node.kind === NodeKind.Func) {
        const nested = node.value;
        if (isFunction(nested)) continue;
      }
      if (node.kind === NodeKind.Expr) {
        const expr = node.value;
        const kind = expr.kind();
        if (kind.kind === ExprKindTag.Jsx) {
          return true;
        } else if (kind.kind === ExprKindTag.Call) {
          const call = kind.value;
          if (isRegularCall(call) && exprIsHook(call.callee(), this.flavor)) return true;
        }
      }
      this.lookInto(node);
    }
    return false;
  }

  callsHooksOrCreatesJsxInStmt(this: Pinned<Search>, stmt: Stmt): void {
    const kind = stmt.kind();
    let test: Expr;
    let body: Stmt;
    let expr: Expr;
    let body2: Stmt;
    arm2: {
      switch (kind.kind) {
        case StmtKindTag.Expr: {
          const expr = kind.value;
          this.look(expr);
          return;
        }
        case StmtKindTag.Throw: {
          const expr = kind.value;
          this.look(expr);
          return;
        }
        case StmtKindTag.Return: {
          const arg = kind.value;
          this.lookAll(arg);
          return;
        }
        case StmtKindTag.Var: {
          const declarations = kind.value;
          for (const declaration of declarations.each(VarDecl)) {
            const init = declaration.init();
            if (init === null) continue;
            this.pending.push(nodeFromExprExpr(init));
          }
          return;
        }
        case StmtKindTag.Block: {
          const statements = kind.value;
          this.lookAllList<Stmt, List<Stmt>, typeof Stmt>(statements, Stmt);
          return;
        }
        case StmtKindTag.If: {
          const { test, yes } = kind;
          const no = kind.no;
          this.look(test);
          this.look(yes);
          this.lookAll(no);
          return;
        }
        case StmtKindTag.For: {
          const init = kind.init;
          const test = kind.test;
          const update = kind.update;
          const body = kind.body;
          this.lookAll(init);
          this.lookAll(test);
          this.lookAll(update);
          this.look(body);
          return;
        }
        case StmtKindTag.While: {
          const { test: test2, body: body2 } = kind;
          test = test2;
          body = body2;
          break;
        }
        case StmtKindTag.DoWhile: {
          const body2 = kind.body;
          test = kind.test;
          body = body2;
          break;
        }
        case StmtKindTag.ForIn: {
          const { expr: expr2, body } = kind;
          expr = expr2;
          body2 = body;
          break arm2;
        }
        case StmtKindTag.ForOf: {
          const { expr: expr2, body } = kind;
          expr = expr2;
          body2 = body;
          break arm2;
        }
        case StmtKindTag.Switch: {
          const { expr, cases } = kind;
          this.look(expr);
          for (const case_ of cases.each(Case)) {
            this.lookAll(case_.test());
            this.lookAllList<Stmt, List<Stmt>, typeof Stmt>(case_.body(), Stmt);
          }
          return;
        }
        case StmtKindTag.Try: {
          const block = kind.block;
          const handler = kind.handler;
          const finalizer = kind.finalizer;
          this.look(block);
          this.lookAll(handler);
          this.lookAll(finalizer);
          return;
        }
        case StmtKindTag.Labeled:
          this.look(kind.body);
          return;
        case StmtKindTag.With: {
          const { object, body } = kind;
          this.look(object);
          this.look(body);
          // Nested functions, classes, and TypeScript-only statements.
          return;
        }
        default:
          return;
      }
      this.look(test);
      this.look(body);
      return;
    }
    this.look(expr);
    this.look(body2);
  }

  /** True if `expr` itself is JSX or a hook call. Its children are queued. */
  callsHooksOrCreatesJsxInExpr(this: Pinned<Search>, expr: Expr): boolean {
    // Nested functions, classes, `import()`, and expressions without children.
    const kind = expr.kind();
    switch (kind.kind) {
      case ExprKindTag.Jsx:
        return true;
      case ExprKindTag.Call: {
        const call = kind.value;
        if (isRegularCall(call) && exprIsHook(call.callee(), this.flavor)) return true;
        this.look(call.callee());
        this.lookAllList<Expr, List<Expr>, typeof Expr>(call.args(), Expr);
        break;
      }
      case ExprKindTag.Binary: {
        const { left, right } = kind;
        this.look(left);
        this.look(right);
        break;
      }
      case ExprKindTag.Cond: {
        const { test, yes, no } = kind;
        this.look(test);
        this.look(yes);
        this.look(no);
        break;
      }
      case ExprKindTag.Assign:
        this.look(kind.value);
        break;
      case ExprKindTag.Unary: {
        if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
          const operand = kind.operand;
          const tag = operand.tag();
          if (tag === ExprTag.Dot || tag === ExprTag.Index) this.look(operand);
          break;
        }
        const inner = kind.operand;
        this.look(inner);
        break;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        this.look(obj);
        this.look(index);
        break;
      }
      case ExprKindTag.Yield: {
        const value = kind.value;
        this.lookAll(value);
        break;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        this.look(call.callee());
        this.lookAll(call.template());
        break;
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        this.lookAllList<Expr, List<Expr>, typeof Expr>(template.getExprs(), Expr);
        break;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        this.lookAllList<Expr, List<Expr>, typeof Expr>(elements, Expr);
        break;
      }
      case ExprKindTag.Object: {
        const properties = kind.value;
        for (const property of properties.each(Prop)) {
          switch (property.kind()) {
            case PropKind.Method:
            case PropKind.Getter:
            case PropKind.Setter: {
              // Keys aren't checked, and neither are a method's parameters.
              const func = property.func();
              const list = func !== null ? func.bodyStatements() : null;
              const all: Lasting<List<Stmt>[]> = list !== null ? [list] : [];
              for (const part of all) {
                for (const stmt of part.each(Stmt)) this.pending.push(nodeFromAstStmtStmt(stmt));
              }
              break;
            }
            default:
              this.lookAll(property.value());
              break;
          }
        }
        break;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        this.look(call.callee());
        this.lookAllList<Expr, List<Expr>, typeof Expr>(call.args(), Expr);
        break;
      }
      case ExprKindTag.Dot: {
        const inner = kind.obj;
        this.look(inner);
        break;
      }
      case ExprKindTag.Await: {
        const inner = kind.value;
        this.look(inner);
        break;
      }
      case ExprKindTag.Spread: {
        const inner = kind.value;
        this.look(inner);
        break;
      }
      case ExprKindTag.As: {
        const inner = kind.expr;
        this.look(inner);
        break;
      }
      case ExprKindTag.Satisfies: {
        const inner = kind.expr;
        this.look(inner);
        break;
      }
      case ExprKindTag.AsConst: {
        const inner = kind.value;
        this.look(inner);
        break;
      }
      case ExprKindTag.NonNull: {
        const inner = kind.value;
        this.look(inner);
        break;
      }
      case ExprKindTag.Instantiation: {
        const inner = kind.expr;
        this.look(inner);
        break;
      }
    }
    return false;
  }

  /** Queues the parameters' defaults, including those inside their patterns. */
  callsHooksOrCreatesJsxInParams(this: Pinned<Search>, func: Func): void {
    for (const param of func.params().each(Param)) {
      this.lookAll(param.default());
      this.look(param.pat());
    }
  }

  callsHooksOrCreatesJsxInBinding(this: Pinned<Search>, pattern: Pat): void {
    const kind = pattern.kind();
    switch (kind.kind) {
      case PatKindTag.Missing:
      case PatKindTag.Ident:
        return;
      case PatKindTag.Object: {
        const properties = kind.value;
        for (const property of properties.each(PatProp)) {
          this.lookAll(property.default());
          this.look(property.value());
        }
        return;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        for (const element of elements.each(PatElem)) {
          this.lookAll(element.default());
          this.lookAll(element.pat());
        }
        return;
      }
    }
  }
}

/**
 * Check if a parameter's type annotation is valid for a React component prop. Returns false for primitive type
 * annotations that indicate this is NOT a component. Both oxc and Babel have a separate node for a parenthesized type,
 * and it isn't one of them. For Babel, a template with substitutions is a `TSLiteralType`.
 */
function isValidPropsAnnotation(typeAnnotation: TypeNode | null, flavor: Flavor): boolean {
  if (typeAnnotation === null) return true;
  let isPrimitive: boolean = typeAnnotation.kind().kind === TypeKindTag.Template && flavor === Flavor.Eslint;
  if (!isPrimitive) {
    const kind = typeAnnotation.kind();
    matched: {
      switch (kind.kind) {
        case TypeKindTag.Array:
          isPrimitive = true;
          break matched;
        case TypeKindTag.Keyword:
          switch (kind.value) {
            case Keyword.BigInt:
            case Keyword.Boolean:
            case Keyword.Never:
            case Keyword.Number:
            case Keyword.String:
            case Keyword.Symbol:
              isPrimitive = true;
              break matched;
          }
          break;
        case TypeKindTag.Fn:
        case TypeKindTag.StringLit:
        case TypeKindTag.NumberLit:
        case TypeKindTag.BigIntLit:
        case TypeKindTag.BoolLit:
        case TypeKindTag.Tuple:
          isPrimitive = true;
          break matched;
      }
      isPrimitive = false;
    }
  }
  return !isPrimitive || typeAnnotation.isParenthesized();
}

/**
 * Check if the function parameters are valid for a React component. Components can have 0 params, 1 param (props), or 2 params
 * (props + ref).
 *
 * In Babel's tree `this: T` is the first parameter, and a parameter with a default is an `AssignmentPattern`, which
 * has no annotation and isn't an identifier.
 */
function isValidComponentParams(func: Func, flavor: Flavor): boolean {
  const thisParam = flavor === Flavor.Oxlint ? null : func.thisParam();
  const all: Lasting<Param[]> = thisParam !== null ? [thisParam] : [];
  const iterator: Pinned<Iter<Param>> = func.params().intoIter();
  const vec = pinned(new Vec<Param>());
  vec.add(all);
  for (let next: Param | null = iterator.next(Param); next !== null; next = iterator.next(Param)) vec.push(next);
  let params: Lasting<Param[]> = vec.all();
  const left = params;
  if (left.length > 0) params = subarray(left, 1);
  if (left.length === 0) return true;
  const first = left[0];
  const left2 = params;
  if (left2.length > 0) params = subarray(left2, 1);
  const second: Param | null = left2.length > 0 ? left2[0] : null;
  const left3 = params;
  if (left3.length > 0) params = subarray(left3, 1);
  const third = left3.length > 0 ? left3[0] : null;
  const annotation: TypeNode | null = flavor === Flavor.Eslint && first.default() !== null ? null : first.ty();
  if (third !== null || first.isRest() || !isValidPropsAnnotation(annotation, flavor)) return false;
  if (second === null) return true;
  if (!(!second.isRest() && !(flavor === Flavor.Eslint && second.default() !== null))) return false;
  const name = second.pat().asIdent();
  return name !== null && (contains(name.bytes(), letters("ref")) || contains(name.bytes(), letters("Ref")));
}

/** Determine the React function type for a function, given its name and context. */
function getReactFunctionType(
  name: Name | null,
  func: Func,
  parentCalleeName: Name | null,
  search: Pinned<Search>,
): ReactFunctionType | null {
  "use inline";
  const componentOrHookLike = getComponentOrHookLike(name, func, parentCalleeName, search);
  if (tryFindDirectiveEnablingMemoization(func, search.flavor)) return componentOrHookLike ?? ReactFunctionType.Other;
  return componentOrHookLike;
}

/** Determine if a function looks like a React component or hook based on naming conventions and code patterns. */
function getComponentOrHookLike(
  name: Name | null,
  func: Func,
  parentCalleeName: Name | null,
  search: Pinned<Search>,
): ReactFunctionType | null {
  if (name !== null) {
    if (isComponentName(name.bytes())) {
      const isComponent =
        isValidComponentParams(func, search.flavor) && !search.returnsNonNodeFn(func) && search.callsHooksOrCreatesJsx(func);
      // Hooks have hook invocations or JSX, but can take any # of arguments
      return isComponent ? ReactFunctionType.Component : null;
    }
    if (isHookName(name.bytes())) return search.callsHooksOrCreatesJsx(func) ? ReactFunctionType.Hook : null;
  }
  // For unnamed functions, check if they are forwardRef/memo callbacks
  if (parentCalleeName !== null) return search.callsHooksOrCreatesJsx(func) ? ReactFunctionType.Component : null;
  return null;
}

/**
 * Extract the callee name from a CallExpression if it's a React API call (forwardRef, memo, React.forwardRef, React.memo).
 *
 * The plugin's `isReactAPI` doesn't check whether the property is computed, so `React[memo]` counts too. `React?.memo`
 * doesn't count there, because it's an `OptionalMemberExpression`.
 */
function getCalleeNameIfReactApi(callee: Expr, flavor: Flavor): Name | null {
  if (isParenthesizedExpression(callee, flavor)) return null;
  const kind = callee.kind();
  let obj: Expr;
  let name: Name;
  switch (kind.kind) {
    case ExprKindTag.Ident: {
      const name = kind.value;
      return name.isAny(GET_CALLEE_NAME_IF_REACT_API_TABLE) ? name : null;
    }
    case ExprKindTag.Dot: {
      const { obj: obj2, name: name2 } = kind;
      const chain = kind.chain;
      if (flavor === Flavor.Oxlint || chain === Chain.No) {
        obj = obj2;
        name = name2.name;
        break;
      }
      return null;
    }
    case ExprKindTag.Index:
      if (kind.chain === Chain.No) {
        const { obj: obj2, index } = kind;
        if (flavor === Flavor.Eslint) {
          const ident = index.asIdent();
          if (ident === null) return null;
          obj = obj2;
          name = ident;
          break;
        }
      }
      return null;
    default:
      return null;
  }
  return name.isAny(GET_CALLEE_NAME_IF_REACT_API_TABLE) && obj.isIdent("React") && !isParenthesizedExpression(obj, flavor) ? name : null;
}

/** The plugin's `isMemoCallback` and `isForwardRefCallback`: the function is a direct argument of the call. */
function getCalleeNameIfReactApiCallback(func: Func): Name | null {
  const node = nodeParent(func.owner());
  if (node.kind !== NodeKind.Expr) return null;
  const parent = node.value;
  const call = parent.asCall();
  if (!(call !== null && isRegularCall(call))) return null;
  return getCalleeNameIfReactApi(call.callee(), Flavor.Eslint);
}

/**
 * oxc's `FunctionNode.diagnosticSpan`: the function's own name if it has one. Otherwise its head, through the body's
 * `{` or up to the start of the body expression.
 */
export function diagnosticSpan(func: Func): Span {
  const id = func.getName();
  if (id !== null) return id.span();
  const span = func.estreeSpan();
  const body = func.body();
  let end: u32;
  if (body.kind === FnBodyKind.Expr) {
    end = body.value.outerSpan().start;
  } else {
    const bodySpan = func.bodySpan();
    end = bodySpan !== null ? saturatingAddU32(bodySpan.start, 1) : span.end;
  }
  return Span.new(span.start, Math.min(end, span.end));
}

/**
 * Push a failed compilation attempt's diagnostics onto the accumulator. oxc's `with_fallback_label` is left to the
 * renderer.
 */
function logError(err: Pinned<Records<Finding>>, fnSpan: Span | null, diagnostics: Pinned<Records<Finding>>): void {
  "use inline";
  for (const item of err.all()) {
    diagnostics.push(
      new Finding(
        item.category,
        item.reason,
        item.description,
        item.details.moved(),
        item.suggestions.moved(),
        item.isErrorDetail,
        /* functionSpan */ fnSpan,
      ),
    );
  }
}

/** With `panicThreshold: none`, only a configuration error ends the run. */
function shouldPanic(diagnostics: Lasting<Finding[]>): boolean {
  return diagnostics.some(x => x.category === ErrorCategory.Config);
}

function handleError(err: Pinned<Records<Finding>>, fnSpan: Span | null, diagnostics: Pinned<Records<Finding>>): void {
  const isFatal = shouldPanic(err.all());
  logError(err, fnSpan, diagnostics);
  if (isFatal) throw new ThrownProgramFatal(true);
}

/** The parts of oxc's `ProgramContext` that are used when nothing is emitted. */
class ProgramContext implements Value {
  constructor(
    readonly flavor: Flavor,
    readonly compiler: Inline<Pinned<Compiler>>,
    readonly suppressions: ProgramSuppressions,
    readonly diagnostics: Inline<Pinned<Records<Finding>>>,
  ) {}
}

/** Attempt to compile a single function. `Err` has the failed attempt's diagnostics. */
function tryCompileFunction(source: CompileSource, context: Pinned<ProgramContext>): void {
  // Check for suppressions that affect this function before entering the pipeline.
  const span = source.fnNode.estreeSpan();
  const affecting = pinned(context.suppressions.filterSuppressionsThatAffectFunction(span.start, span.end));
  if (affecting.length !== 0) throw new ThrownVecFindingFinding(suppressionsToDiagnostics(affecting.all()));
  context.compiler.compileFn(source.fnNode, source.fnType, context.diagnostics);
}

/**
 * Process a single function: check directives, attempt compilation, handle results. When nothing is emitted, the only
 * effect of `"use no memo"` is that a configuration error doesn't end the run. The function's diagnostics are reported
 * like any other's.
 */
function processFn(source: CompileSource, context: Pinned<ProgramContext>): void {
  // The plugin drops a diagnostic that has no location.
  const contextDiagnosticSpan = context.flavor === Flavor.Oxlint ? diagnosticSpan(source.fnNode) : null;
  const optOut = findDirectiveDisablingMemoization(source.fnNode, context.flavor);
  const result = failureOf(() => tryCompileFunction(source, context), ThrownVecFindingFinding);
  if (result instanceof ThrownVecFindingFinding) {
    const err = result.error;
    if (optOut) {
      logError(err, contextDiagnosticSpan, context.diagnostics);
      return;
    }
  }
  if (result instanceof ThrownVecFindingFinding) {
    const err = result.error;
    handleError(err, contextDiagnosticSpan, context.diagnostics);
  }
}

/** Try to create a `CompileSource` from a function declaration, a function expression or an arrow function. */
function tryMakeCompileSource(
  fnNode: Func,
  name: Name | null,
  parentCalleeName: Name | null,
  search: Pinned<Search>,
): CompileSource | null {
  // `declare function`, overload signatures
  if (!fnNode.hasBody()) return null;
  const fnType = getReactFunctionType(name, fnNode, parentCalleeName, search);
  if (fnType === null) return null;
  return new CompileSource(fnType, fnNode);
}

/** Get the variable declarator name (for inferring function names from `const Foo = () => {}`). */
function getDeclaratorName(decl: VarDecl): Name | null {
  return decl.pat().asIdent();
}

/** The expression of a key that's computed from more than a literal. */
function computedKey(key: Key | null): Expr | null {
  "use inline";
  if (key === null) return null;
  const kind = key.kind;
  if (kind.kind === KeyKindTag.Computed) return kind.value;
  return null;
}

/** A `DiscoveryWalker`'s next step. */
const enum StepKind {
  /** A statement, an expression or a binding pattern. */
  Walk,
  /** A function that's a declarator's initializer, and the declarator's name. */
  WalkFunction,
  PopParentCallee,
}
type Step =
  | { readonly kind: StepKind.Walk; readonly value: Node }
  | { readonly kind: StepKind.WalkFunction; readonly first: Func; readonly second: Name | null }
  | { readonly kind: StepKind.PopParentCallee };

/**
 * Walks the file to find compilable functions, in source order.
 *
 * Compiled functions have their bodies skipped. Other functions are descended to find nested components and hooks. Not
 * walked: classes, namespaces, enums, `export =`, `import()`, the targets of assignments and of `for`-`in` and
 * `for`-`of`, and the patterns of declarators and of `catch`. Of these, the plugin only skips classes: see
 * `DiscoveryWalker.traverse`.
 */
class DiscoveryWalker implements Value {
  constructor(
    readonly search: Inline<Pinned<Search>>,
    readonly queue: Inline<Pinned<Vec<CompileSource>>>,
    /**
     * One entry per call and function enclosing the current node: the callee's name if it's a `memo` or `forwardRef`
     * call.
     */
    readonly parentCalleeStack: Inline<Pinned<Vec<Name | null>>>,
    /** A stack: the next step is the last. */
    readonly steps: Inline<Pinned<Vec<Step>>>,
  ) {}

  static new(search: Pinned<Search>): DiscoveryWalker {
    "use inline";
    return new DiscoveryWalker(
      search.moved(),
      /* queue */ new Vec<CompileSource>(),
      /* parentCalleeStack */ new Vec<Name | null>(),
      /* steps */ new Vec<Step>(),
    );
  }

  currentParentCallee(this: Pinned<DiscoveryWalker>): Name | null {
    "use inline";
    return this.parentCalleeStack.length > 0 ? this.parentCalleeStack.room[this.parentCalleeStack.length - 1] : null;
  }

  /** Queues `node` after whatever this step has already queued. */
  walk<U extends FromFrom>(this: Pinned<DiscoveryWalker>, node: U): void {
    this.steps.push({ kind: StepKind.Walk, value: astNodeNodeFrom(node) });
  }

  walkAllList<
    T_ extends { isSynthetic(): boolean; span(): Span } & FromFrom,
    U extends { intoIter(): Iter<T_> },
    TClass extends { fromRaw(file: File, id: u32): T_ },
  >(this: Pinned<DiscoveryWalker>, nodes: U, classOfT: TClass): void {
    const iterator: Pinned<Iter<T_>> = nodes.intoIter();
    for (let next: T_ | null = iterator.next(classOfT); next !== null; next = iterator.next(classOfT)) {
      this.steps.push({ kind: StepKind.Walk, value: astNodeNodeFrom(next) });
    }
  }

  walkAll<U extends FromFrom>(this: Pinned<DiscoveryWalker>, nodes: U | null): void {
    "use inline";
    const all: Lasting<U[]> = nodes !== null ? [nodes] : [];
    for (const item of all) this.steps.push({ kind: StepKind.Walk, value: astNodeNodeFrom(item) });
  }

  walkProgram(this: Pinned<DiscoveryWalker>, file: File): void {
    this.walkAllList<Stmt, List<Stmt>, typeof Stmt>(body(file), Stmt);
    reversePart(this.steps.room, 0, this.steps.length);
    while (this.steps.length > 0) {
      const step = this.steps.pop();
      const added = this.steps.length;
      matched: {
        switch (step.kind) {
          case StepKind.Walk: {
            const node = step.value;
            if (this.search.flavor === Flavor.Eslint) {
              this.traverse(node);
              break matched;
            }
            switch (node.kind) {
              case NodeKind.Stmt: {
                const stmt = node.value;
                this.walkStatement(stmt);
                break matched;
              }
              case NodeKind.Expr: {
                const expr = node.value;
                this.walkExpression(expr);
                break matched;
              }
              case NodeKind.Pat: {
                const pattern = node.value;
                this.walkBindingPattern(pattern);
                break matched;
              }
            }
            break matched;
          }
          case StepKind.WalkFunction: {
            const { first: func, second: inferredName } = step;
            this.walkFunction(func, inferredName);
            break;
          }
          case StepKind.PopParentCallee:
            this.parentCalleeStack.length > 0 ? this.parentCalleeStack.pop() : undefined;
            break;
        }
      }
      if (added <= this.steps.length) {
        const added2 = subarray(this.steps.room, added, this.steps.length);
        reversePart(added2, 0, added2.length);
      }
    }
  }

  /**
   * The plugin's `findFunctionsToCompile`. Babel's `traverse` goes everywhere except into classes and into queued
   * functions. Types are skipped too, because they can't contain a function.
   */
  traverse(this: Pinned<DiscoveryWalker>, node: Node): void {
    if (node.kind === NodeKind.Class || node.kind === NodeKind.Type || node.kind === NodeKind.TypeParam) {
      return;
    } else if (node.kind === NodeKind.Stmt) {
      const stmt = node.value;
      const tag = stmt.tag();
      if (tag === StmtTag.Interface || tag === StmtTag.TypeAlias) return;
    }
    if (node.kind === NodeKind.Func) {
      const func = node.value;
      if (isFunction(func)) {
        this.walkFunction(func, declaratorNameFor(func));
        return;
      }
    }
    this.traverseChildren(node);
  }

  traverseChildren(this: Pinned<DiscoveryWalker>, node: Node): void {
    "use inline";
    const steps = this.steps;
    nodeForEachChild(node, child => {
      steps.push({ kind: StepKind.Walk, value: child });
    });
  }

  walkFormalParameters(this: Pinned<DiscoveryWalker>, func: Func): void {
    for (const param of func.params().each(Param)) {
      for (const modifier of param.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        this.steps.push({ kind: StepKind.Walk, value: nodeFromExprExpr(decorator) });
      }
      this.walk(param.pat());
      this.walkAll(param.default());
    }
  }

  walkBindingPattern(this: Pinned<DiscoveryWalker>, pattern: Pat): void {
    const kind = pattern.kind();
    switch (kind.kind) {
      case PatKindTag.Missing:
      case PatKindTag.Ident:
        return;
      case PatKindTag.Object: {
        const properties = kind.value;
        for (const property of properties.each(PatProp)) {
          this.walkAll(computedKey(property.key()));
          this.walk(property.value());
          this.walkAll(property.default());
        }
        return;
      }
      case PatKindTag.Array: {
        const elements = kind.value;
        for (const element of elements.each(PatElem)) {
          this.walkAll(element.pat());
          this.walkAll(element.default());
        }
        return;
      }
    }
  }

  walkStatement(this: Pinned<DiscoveryWalker>, stmt: Stmt): void {
    const kind = stmt.kind();
    let left: Stmt;
    let expr: Expr;
    let body: Stmt;
    switch (kind.kind) {
      case StmtKindTag.Block: {
        const statements = kind.value;
        this.walkAllList<Stmt, List<Stmt>, typeof Stmt>(statements, Stmt);
        return;
      }
      case StmtKindTag.Return: {
        const arg = kind.value;
        this.walkAll(arg);
        return;
      }
      case StmtKindTag.Expr: {
        const expr = kind.value;
        this.walk(expr);
        return;
      }
      case StmtKindTag.Throw: {
        const expr = kind.value;
        this.walk(expr);
        return;
      }
      case StmtKindTag.ExportDefault: {
        const expr = kind.value;
        this.walk(expr);
        return;
      }
      case StmtKindTag.If: {
        const { test, yes } = kind;
        const no = kind.no;
        this.walk(test);
        this.walk(yes);
        this.walkAll(no);
        return;
      }
      case StmtKindTag.For: {
        const init = kind.init;
        const test = kind.test;
        const update = kind.update;
        const body = kind.body;
        this.walkAll(init);
        this.walkAll(test);
        this.walkAll(update);
        this.walk(body);
        return;
      }
      case StmtKindTag.While: {
        const { test, body } = kind;
        this.walk(test);
        this.walk(body);
        return;
      }
      case StmtKindTag.DoWhile: {
        const { body, test } = kind;
        this.walk(body);
        this.walk(test);
        return;
      }
      case StmtKindTag.ForIn: {
        const { left: left2, expr: expr2, body: body2 } = kind;
        left = left2;
        expr = expr2;
        body = body2;
        break;
      }
      case StmtKindTag.ForOf: {
        const { left: left2, expr: expr2, body: body2 } = kind;
        left = left2;
        expr = expr2;
        body = body2;
        break;
      }
      case StmtKindTag.Switch: {
        const { expr, cases } = kind;
        this.walk(expr);
        for (const case_ of cases.each(Case)) {
          this.walkAll(case_.test());
          this.walkAllList<Stmt, List<Stmt>, typeof Stmt>(case_.body(), Stmt);
        }
        return;
      }
      case StmtKindTag.Try: {
        const block = kind.block;
        const handler = kind.handler;
        const finalizer = kind.finalizer;
        this.walk(block);
        this.walkAll(handler);
        this.walkAll(finalizer);
        return;
      }
      case StmtKindTag.Labeled:
        this.walk(kind.body);
        return;
      case StmtKindTag.Var: {
        const declarations = kind.value;
        this.walkVariableDeclaration(declarations);
        return;
      }
      case StmtKindTag.Fn: {
        const func = kind.value;
        this.walkFunction(func, null);
        return;
      }
      case StmtKindTag.With: {
        const { object, body } = kind;
        this.walk(object);
        this.walk(body);
        return;
      }
      default:
        return;
    }
    if (left.tag() === StmtTag.Var) this.walk(left);
    this.walk(expr);
    this.walk(body);
  }

  walkVariableDeclaration(this: Pinned<DiscoveryWalker>, declarations: List<VarDecl>): void {
    for (const declarator of declarations.each(VarDecl)) {
      const init = declarator.init();
      if (init === null) continue;
      // The declarator's name only applies if the function is the whole initializer, parenthesized or not.
      const func = init.asFn();
      if (func !== null) this.steps.push({ kind: StepKind.WalkFunction, first: func, second: getDeclaratorName(declarator) });
      else this.walk(init);
    }
  }

  /**
   * oxc's `walkFunction` and `walk_arrow`. `inferredName` is the name from the enclosing variable declarator. A
   * function declaration uses its own name, a function expression never does.
   */
  walkFunction(this: Pinned<DiscoveryWalker>, func: Func, inferredName: Name | null): void {
    const kind = func.kind();
    let name: Name | null;
    if (kind === FnKind.Decl) {
      const funcName = func.getName();
      name = funcName !== null ? funcName.name : null;
    } else {
      name = inferredName;
    }
    const parentCallee = this.search.flavor === Flavor.Oxlint ? this.currentParentCallee() : getCalleeNameIfReactApiCallback(func);
    const source = tryMakeCompileSource(func, name, parentCallee, this.search);
    if (source !== null) {
      this.queue.push(source);
      return;
    }
    if (this.search.flavor === Flavor.Eslint) {
      this.traverseChildren({ kind: NodeKind.Func, value: func });
      return;
    }
    // The enclosing call identifies only its direct function argument; nested functions must not inherit `memo` /
    // `forwardRef` context.
    this.parentCalleeStack.push(null);
    this.walkFormalParameters(func);
    const body = func.body();
    switch (body.kind) {
      case FnBodyKind.Block: {
        const statements = body.value;
        this.walkAllList<Stmt, List<Stmt>, typeof Stmt>(statements, Stmt);
        break;
      }
      case FnBodyKind.Expr: {
        const expression = body.value;
        this.walk(expression);
        break;
      }
      case FnBodyKind.None:
        break;
    }
    this.steps.push({ kind: StepKind.PopParentCallee });
  }

  walkExpression(this: Pinned<DiscoveryWalker>, expr: Expr): void {
    const kind = expr.kind();
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const func = kind.value;
        this.walkFunction(func, null);
        return;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        // oxc's `walk_chain_element`: a call that's a whole optional chain pushes no callee, so its arguments
        // are treated as those of the enclosing call.
        const isChainElement = call.chain() !== Chain.No && expr.isChainRoot();
        if (!isChainElement) this.parentCalleeStack.push(getCalleeNameIfReactApi(call.callee(), Flavor.Oxlint));
        this.walk(call.callee());
        this.walkAllList<Expr, List<Expr>, typeof Expr>(call.args(), Expr);
        if (!isChainElement) {
          this.steps.push({ kind: StepKind.PopParentCallee });
          return;
        }
        return;
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        this.walk(obj);
        this.walk(index);
        return;
      }
      case ExprKindTag.Binary: {
        const { left, right } = kind;
        this.walk(left);
        this.walk(right);
        return;
      }
      case ExprKindTag.Unary: {
        if (kind.op === UnOp.PreInc || kind.op === UnOp.PreDec || kind.op === UnOp.PostInc || kind.op === UnOp.PostDec) {
          const operand = kind.operand;
          const tag = operand.tag();
          if (tag === ExprTag.Dot || tag === ExprTag.Index) {
            this.walk(operand);
            return;
          }
          return;
        }
        const inner = kind.operand;
        this.walk(inner);
        return;
      }
      case ExprKindTag.Cond: {
        const { test, yes, no } = kind;
        this.walk(test);
        this.walk(yes);
        this.walk(no);
        return;
      }
      case ExprKindTag.Assign:
        this.walk(kind.value);
        return;
      case ExprKindTag.Object: {
        const properties = kind.value;
        for (const property of properties.each(Prop)) this.walkObjectProperty(property);
        return;
      }
      case ExprKindTag.Array: {
        const elements = kind.value;
        this.walkAllList<Expr, List<Expr>, typeof Expr>(elements, Expr);
        return;
      }
      case ExprKindTag.New: {
        const call = kind.value;
        this.walk(call.callee());
        this.walkAllList<Expr, List<Expr>, typeof Expr>(call.args(), Expr);
        return;
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        this.walkAllList<Expr, List<Expr>, typeof Expr>(template.getExprs(), Expr);
        return;
      }
      case ExprKindTag.TaggedTemplate: {
        const call = kind.value;
        this.walk(call.callee());
        this.walkAll(call.template());
        return;
      }
      case ExprKindTag.Yield: {
        const value = kind.value;
        this.walkAll(value);
        return;
      }
      case ExprKindTag.Jsx: {
        const jsx = kind.value;
        this.walkJsxElement(jsx);
        return;
      }
      case ExprKindTag.Dot: {
        const inner = kind.obj;
        this.walk(inner);
        return;
      }
      case ExprKindTag.Await: {
        const inner = kind.value;
        this.walk(inner);
        return;
      }
      case ExprKindTag.Spread: {
        const inner = kind.value;
        this.walk(inner);
        return;
      }
      case ExprKindTag.As: {
        const inner = kind.expr;
        this.walk(inner);
        return;
      }
      case ExprKindTag.Satisfies: {
        const inner = kind.expr;
        this.walk(inner);
        return;
      }
      case ExprKindTag.AsConst: {
        const inner = kind.value;
        this.walk(inner);
        return;
      }
      case ExprKindTag.NonNull: {
        const inner = kind.value;
        this.walk(inner);
        return;
      }
      case ExprKindTag.Instantiation: {
        const inner = kind.expr;
        this.walk(inner);
        return;
      }
      default:
        return;
    }
  }

  walkObjectProperty(this: Pinned<DiscoveryWalker>, prop: Prop): void {
    this.walkAll(computedKey(prop.key()));
    const func = prop.func();
    if (func !== null) {
      // A method or accessor isn't queued itself, and it isn't a boundary for `memo` / `forwardRef` context.
      this.walkFormalParameters(func);
      const bodyStatements = func.bodyStatements();
      const all: Lasting<List<Stmt>[]> = bodyStatements !== null ? [bodyStatements] : [];
      for (const part of all) {
        for (const stmt of part.each(Stmt)) this.steps.push({ kind: StepKind.Walk, value: nodeFromAstStmtStmt(stmt) });
      }
      return;
    }
    this.walkAll(prop.value());
  }

  /** Also oxc's `walk_jsx_children` and `walk_jsx_container`. */
  walkJsxElement(this: Pinned<DiscoveryWalker>, jsx: Jsx): void {
    for (const attr of jsx.attrs().each(Prop)) {
      const expr = attr.value();
      if (expr === null) continue;
      this.steps.push({ kind: StepKind.Walk, value: nodeFromExprExpr(expr) });
    }
    this.walkAllList<Expr, List<Expr>, typeof Expr>(jsx.children(), Expr);
  }
}

/** Find all functions in the program that should be compiled. */
function findFunctionsToCompile(file: File, search: Pinned<Search>): Vec<CompileSource> {
  "use inline";
  const walker = pinned(DiscoveryWalker.new(search));
  walker.walkProgram(file);
  return walker.queue.moved();
}

/**
 * A function is queued because of a directive, a hook call or JSX. Returns false if the file has none of these, or if
 * the plugin never gets to compile it.
 */
export function mayHaveReactCode(file: File, flavor: Flavor): boolean {
  const hasReactCode =
    mentionsHookName(file) || file.hasExprs([ExprTag.Jsx]) || MAY_HAVE_REACT_CODE_TABLE_BITS.some(x => mentionsBit(file, x));
  const path = file.path;
  let holds = hasReactCode;
  if (holds) {
    if (flavor === Flavor.Oxlint) {
      holds = true;
    } else {
      // The plugin's `sources` option. It also parses the whole text as a program, and in these files the scripts
      // are only a part of the text.
      holds = !contains(path, letters("node_modules"));
      if (holds) {
        const all: Lasting<string[]> = [".vue", ".svelte", ".astro"];
        holds = !all.some(x => endsWithText(path, x));
      }
    }
  }
  return holds;
}

/**
 * The plugin's `mayContainReactCode`, without which it does nothing. It only looks at top-level statements, so it
 * misses a file whose components are all nested, wrapped in `memo()` or opted in by a directive.
 */
function mayContainReactCode(file: File): boolean {
  let found: boolean = false;
  for (const node of body(file).each(Stmt)) {
    const kind = node.kind();
    let holds: boolean;
    switch (kind.kind) {
      case StmtKindTag.Fn: {
        const func = kind.value;
        if (func.hasBody()) {
          // Without a body it's a `TSDeclareFunction`.
          const id = func.getName();
          if (id !== null) {
            const name = id.name;
            holds = isComponentName(name.bytes()) || isHookName(name.bytes());
          } else {
            holds = true;
          }
          break;
        }
        holds = false;
        break;
      }
      case StmtKindTag.Var: {
        const declarations = kind.value;
        let holds2: boolean = false;
        for (const decl of declarations.each(VarDecl)) {
          const init = decl.init();
          if (init !== null && init.tag() === ExprTag.Fn) {
            const name = getDeclaratorName(decl);
            if (name !== null && (isComponentName(name.bytes()) || isHookName(name.bytes()))) {
              holds2 = true;
              break;
            }
          }
        }
        holds = holds2;
        break;
      }
      case StmtKindTag.ExportDefault: {
        const declaration = kind.value;
        holds = declaration.tag() === ExprTag.Fn;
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

/**
 * Cheap, sound pre-check for [`findFunctionsToCompile`]: `false` means the discovery walk cannot queue anything.
 * Over-approximation is fine (the walk then finds an empty queue); a missed witness is not.
 */
function mayHaveFunctionsToCompile(file: File, search: Pinned<Search>): boolean {
  const flavor = search.flavor;
  if (!mayHaveReactCode(file, flavor)) return false;
  // forwardRef/memo wrappers. Discovery matches callee names, not bindings.
  let some = MEMO_OR_FORWARD_REF_BITS.some(x => mentionsBit(file, x));
  if (some) {
    some = file.exprsOf(ExprTag.Call).some(x => {
      const call = groupedExpr(file, x);
      const callee = call.callee();
      return callee !== null && getCalleeNameIfReactApi(callee, flavor) !== null;
    });
  }
  if (some) return true;
  // Named components/hooks and directive opt-ins, with the name that discovery would infer.
  const end = file.hir.fns.length;
  let found: boolean = false;
  for (let i = 0; i < end; i++) {
    const func = Func.fromRaw(file, i >>> 0);
    if (!func.isInTree()) continue;
    const kind = func.kind();
    let name: Name | null;
    if (kind === FnKind.Decl) {
      const funcName = func.getName();
      name = funcName !== null ? funcName.name : null;
    } else if (kind === FnKind.Expr || kind === FnKind.Arrow) {
      name = declaratorNameFor(func);
    } else {
      continue;
    }
    if (tryMakeCompileSource(func, name, null, search) !== null) {
      found = true;
      break;
    }
  }
  return found;
}

/** The `const Foo = <fn>` name for a function expression or an arrow function. */
function declaratorNameFor(func: Func): Name | null {
  const node = nodeParent(func.owner());
  if (node.kind === NodeKind.VarDecl) {
    const decl = node.value;
    return getDeclaratorName(decl);
  }
  return null;
}

/**
 * The plugin doesn't compile ESLint's tree. It parses the text again, a `.ts` or `.tsx` file with Babel and its
 * `typescript` and `jsx` plugins, anything else with hermes-parser, and reports nothing if that throws.
 *
 * This covers the syntax that a valid program can have and these parsers reject: @babel/parser 7.29, hermes-parser
 * 0.25. TypeScript-only syntax, which hermes-parser gets in a `.mts` or `.cts` file and reads as Flow, is only partly
 * covered.
 */
function secondParserRejects(file: File): boolean {
  const path = file.path;
  const parser = endsWithText(path, ".ts") || endsWithText(path, ".tsx") ? ParserRejectsParser.Babel : ParserRejectsParser.Hermes;
  const parser2 = parser as ParserRejectsParser;
  const rejectedModifiers =
    parser2 === ParserRejectsParser.Babel
      ? FLAGS_ACCESSOR
      : FLAGS_ACCESSOR |
        FLAGS_ABSTRACT |
        FLAGS_READONLY |
        FLAGS_OPTIONAL |
        FLAGS_DEFINITE |
        FLAGS_PRIVATE |
        FLAGS_PROTECTED |
        FLAGS_PUBLIC |
        FLAGS_OVERRIDE;
  if (file.hasClasses()) {
    const end = file.hir.classes.length;
    let found: boolean = false;
    for (let i = 0; i < end; i++) {
      const class_ = Class.fromRaw(file, i >>> 0);
      if (!class_.isInTree()) continue;
      const iterator = class_.modifiers().iter();
      let expr: Expr | null = null;
      for (const modifier of class_.modifiers().each(Modifier)) {
        const decorator = modifier.decorator();
        if (decorator === null) continue;
        expr = decorator;
        break;
      }
      let holds: boolean = expr !== null || (class_.flags() & rejectedModifiers) !== 0;
      if (!holds) {
        let holds2: boolean = false;
        for (const member of class_.members().each(Member)) {
          const iterator = member.modifiers().iter();
          let expr: Expr | null = null;
          for (const modifier of member.modifiers().each(Modifier)) {
            const decorator = modifier.decorator();
            if (decorator === null) continue;
            expr = decorator;
            break;
          }
          const expr2 = expr;
          let holds: boolean =
            expr2 !== null ||
            (member.flags() & rejectedModifiers) !== 0 ||
            ((parser as ParserRejectsParser) === ParserRejectsParser.Hermes && member.kind() === MemberKind.StaticBlock);
          if (!holds) {
            const func = member.func();
            if (func !== null) {
              let holds2: boolean = false;
              for (const param of func.params().each(Param)) {
                const iterator = param.modifiers().iter();
                let expr: Expr | null = null;
                for (const modifier of param.modifiers().each(Modifier)) {
                  const decorator = modifier.decorator();
                  if (decorator === null) continue;
                  expr = decorator;
                  break;
                }
                if (expr !== null) {
                  holds2 = true;
                  break;
                }
              }
              holds = holds2;
            } else {
              holds = false;
            }
          }
          if (holds) {
            holds2 = true;
            break;
          }
        }
        holds = holds2;
      }
      if (holds) {
        found = true;
        break;
      }
    }
    if (found) return true;
  }
  // Babel accepts `with { .. }` after a module specifier but not the older `assert { .. }`. hermes-parser is the
  // other way round.
  const rejectedKeyword = (parser as ParserRejectsParser) === ParserRejectsParser.Babel ? letters("assert") : letters("with");
  let found: boolean = false;
  for (const stmt of body(file).each(Stmt)) {
    const importAttributes = stmt.importAttributes();
    let holds: boolean = importAttributes !== null && isSame(slice(file, importAttributes.keywordSpan()), rejectedKeyword);
    if (!holds) {
      const kind = stmt.kind();
      switch (kind.kind) {
        case StmtKindTag.Import: {
          const import_ = kind.value;
          holds =
            import_.phase() !== null ||
            import_
              .named()
              .some(
                ImportSpec,
                importSpec => (parser as ParserRejectsParser) === ParserRejectsParser.Hermes && importSpec.imported().isString(),
              );
          break;
        }
        case StmtKindTag.ExportNamed: {
          const export_ = kind.value;
          const found = export_
            .items()
            .some(
              ExportSpec,
              it =>
                ((parser as ParserRejectsParser) === ParserRejectsParser.Hermes && it.local().isString()) ||
                ((parser as ParserRejectsParser) === ParserRejectsParser.Hermes && it.exported().isString()),
            );
          holds = found;
          break;
        }
        case StmtKindTag.ExportStar: {
          const alias = kind.alias;
          holds = alias !== null && (parser as ParserRejectsParser) === ParserRejectsParser.Hermes && alias.isString();
          break;
        }
        default:
          holds = false;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  if (found) return true;
  const end = file.hir.fns.length;
  const outermost = pinned(new Vec<Span>());
  for (let i = 0; i < end; i++) {
    const func = Func.fromRaw(file, i >>> 0);
    if (!func.isInTree()) continue;
    if (!(func.hasBody() && func.enclosing() === null)) continue;
    outermost.push(func.span());
  }
  sortPart(outermost.room, 0, outermost.length, (x, y) => x.cmp(y));
  // With `jsx`, a `<` where an expression starts is an element or the type parameters of an arrow function.
  const exprsOf = file.exprsOf(ExprTag.As);
  const fileExprsOf = file.exprsOf(ExprTag.AsConst);
  let holds: boolean = false;
  outer: {
    for (const item of exprsOf) {
      if (groupedExpr(file, item).isAngleBracketAssertion()) {
        holds = true;
        break outer;
      }
    }
    for (const item of fileExprsOf) {
      if (groupedExpr(file, item).isAngleBracketAssertion()) {
        holds = true;
        break outer;
      }
    }
  }
  if (holds) return true;
  const fileFound = file.stmtsOf(StmtTag.Return).some(item => {
    const at = Stmt.fromRaw(file, item).span();
    const after = partitionPoint(outermost.room, 0, outermost.length, span => span.start <= at.start);
    let before: Span | null;
    if (after >= 1) {
      const at = after - 1;
      before = at < outermost.length ? outermost.room[at] : null;
    } else {
      before = null;
    }
    return before === null || before.end <= at.start;
  });
  if (fileFound) return true;
  if ((parser as ParserRejectsParser) === ParserRejectsParser.Babel) return false;
  // `a=<b />`
  if (mentionsBit(file, USING_BIT)) {
    const stmtsOf = file.stmtsOf(StmtTag.Var);
    let holds: boolean = false;
    for (const item of stmtsOf) {
      const stmt = Stmt.fromRaw(file, item);
      const kind = stmt.kind();
      if (kind.kind === StmtKindTag.Var) {
        const declarations = kind.value;
        const it = declarations.first(VarDecl);
        if (it !== null && holdsFor(it.varKind(), varKind => varKind === VarKind.Using || varKind === VarKind.AwaitUsing)) {
          holds = true;
          break;
        }
      }
    }
    if (holds) return true;
  }
  const found2 = file.exprsOf(ExprTag.Jsx).some(item => {
    const element = groupedExpr(file, item);
    const parent = element.parent();
    return parent.kind === NodeKind.Prop && parent.value.isJsxAttribute() && element.jsxContainerSpan() === null;
  });
  if (found2) return true;
  const found3 = file.exprsOf(ExprTag.Await).some(item => {
    const at = groupedExpr(file, item).span();
    const after = partitionPoint(outermost.room, 0, outermost.length, span => span.start <= at.start);
    let before: Span | null;
    if (after >= 1) {
      const at = after - 1;
      before = at < outermost.length ? outermost.room[at] : null;
    } else {
      before = null;
    }
    return before === null || before.end <= at.start;
  });
  if (found3) return true;
  const stmtsOf = file.stmtsOf(StmtTag.ForOf);
  let holds2: boolean = false;
  for (const item of stmtsOf) {
    const stmt = Stmt.fromRaw(file, item);
    const kind = stmt.kind();
    if (kind.kind === StmtKindTag.ForOf && kind.isAwait) {
      const at = stmt.span();
      const after = partitionPoint(outermost.room, 0, outermost.length, span => span.start <= at.start);
      let before: Span | null;
      if (after >= 1) {
        const at = after - 1;
        before = at < outermost.length ? outermost.room[at] : null;
      } else {
        before = null;
      }
      if (before === null || before.end <= at.start) {
        holds2 = true;
        break;
      }
    }
  }
  if (holds2) return true;
  if (file.isJs) return false;
  let fileHolds: boolean =
    file.hasExprs_3([ExprTag.NonNull, ExprTag.Satisfies, ExprTag.Instantiation]) ||
    file.hasStmts_4([StmtTag.ImportEquals, StmtTag.ExportAssign, StmtTag.ExportAsNamespace, StmtTag.Module]);
  if (!fileHolds) {
    fileHolds = file.exprsOf(ExprTag.New).some(x => {
      const expr = groupedExpr(file, x);
      const callLike = expr.asCallLike();
      return callLike !== null && !callLike.typeArgs().isEmpty(TypeNode);
    });
  }
  return fileHolds;
}

const enum ParserRejectsParser {
  Babel,
  Hermes,
}

/**
 * True if the program already imports the `c` memo-cache helper from `moduleName`, which means the file has already
 * been compiled and must be skipped. The plugin also counts a type-only import, and one inside a `declare module`.
 */
function hasMemoCacheFunctionImport(file: File, moduleName: string, flavor: Flavor): boolean {
  const skipsTypes = flavor === Flavor.Oxlint;
  let bit = mentionsBit(file, bitOfName(moduleName));
  if (bit) {
    if (flavor === Flavor.Oxlint) {
      let found: boolean = false;
      for (const stmt of body(file).each(Stmt)) {
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.Import) {
          const import_ = kind.value;
          const holds =
            import_.spec().is(moduleName) &&
            !(skipsTypes && import_.isTypeOnly()) &&
            import_.named().some(ImportSpec, specifier => !(skipsTypes && specifier.isTypeOnly()) && specifier.imported().name.is("c"));
          if (holds) {
            found = true;
            break;
          }
        }
      }
      bit = found;
    } else {
      const all = file.stmtsOf(StmtTag.Import);
      let found: boolean = false;
      for (const item of all) {
        const stmt = Stmt.fromRaw(file, item);
        const kind = stmt.kind();
        if (kind.kind === StmtKindTag.Import) {
          const import_ = kind.value;
          const holds =
            import_.spec().is(moduleName) &&
            !(skipsTypes && import_.isTypeOnly()) &&
            import_.named().some(ImportSpec, specifier => !(skipsTypes && specifier.isTypeOnly()) && specifier.imported().name.is("c"));
          if (holds) {
            found = true;
            break;
          }
        }
      }
      bit = found;
    }
  }
  return bit;
}

/**
 * oxc's `lint()`, i.e. `run_compiler` and `compileProgram`: all of the file's diagnostics, in oxc's order. For
 * `Flavor.Eslint`, the `CompileError` events from the plugin's `runReactCompiler` that its rules don't drop because
 * of a comment.
 *
 * A `"use no memo"` at the top of the file has no effect when nothing is emitted.
 */
export function compileProgram(file: File, flavor: Flavor, wanted: Categories): Records<Finding> {
  if (hasMemoCacheFunctionImport(file, REACT_COMPILER_RUNTIME_MODULE, flavor)) return new Records<Finding>();
  const search = pinned(Search.new(flavor));
  if (!mayHaveFunctionsToCompile(file, search) || (flavor === Flavor.Eslint && !mayContainReactCode(file))) return new Records<Finding>();
  const queue = pinned(findFunctionsToCompile(file, search));
  if (queue.length === 0 || (flavor === Flavor.Eslint && secondParserRejects(file))) return new Records<Finding>();
  // The plugin validates hooks and memoization dependencies itself, and in that mode the compiler doesn't look
  // for suppression comments.
  const context = pinned(
    new ProgramContext(
      flavor,
      Compiler.new(file, flavor, wanted),
      flavor === Flavor.Oxlint ? findProgramSuppressions(file, COMPILE_PROGRAM_TABLE) : ProgramSuppressions.default(),
      /* diagnostics */ new Records<Finding>(),
    ),
  );
  for (const source of queue.all()) {
    if (failureOf(() => processFn(source, context), ThrownProgramFatal) instanceof ThrownProgramFatal) break;
  }
  if (flavor === Flavor.Eslint) removeFlowSuppressed(file, context.diagnostics);
  return context.diagnostics.moved();
}

class ThrownProgramFatal {
  constructor(readonly error: true) {}
}

// From src/lint/react_compiler/program.rs:
// [`Flavor::Eslint`] is what `eslint-plugin-react-hooks` does with the same options, which are its defaults. That's
// the `Program.ts` that oxc's file is a port of, running on Babel's tree, with the plugin's `RunReactCompiler.ts`
// around it. The two differ where oxc's tree isn't Babel's (parentheses, parameters, directives), where oxc lists what
// to walk and Babel's `traverse` goes everywhere, and in which files they look at in the first place.
