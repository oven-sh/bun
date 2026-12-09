"use on demand";
"use among threads";
import { concat } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, cut, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize } from "../../../rust/lists.ts";
import { Vec, pinned, vecOf } from "../../../rust/vec.ts";
import { bitOf, letters, subarray } from "dough";
import { type Parse, parseCall } from "../html/js.ts";
import { Goal, Part, ThrownPartError } from "../options.ts";
import { Expression, ExpressionKind, Span as SvelteAstSpan } from "./ast.ts";
import { Js, ParsedExpression, type Statement, StatementKind } from "./parser.ts";
import { FnBodyKind } from "../../lint/ast/decl.ts";
import { type Expr, ExprKindTag } from "../../lint/ast/expr.ts";
import { body as astBody, firstTypescriptSyntaxInJavascript } from "../../lint/ast/index.ts";
import { Stmt, type StmtKind, StmtKindTag, VarDecl } from "../../lint/ast/stmt.ts";
import { type Node, NodeKind, walk } from "../../lint/ast/walk.ts";
import type { File } from "../../lint/runner.ts";
import type { Span as LintSpanSpan } from "../../lint/span.ts";
import { comments } from "../../lint/tokens/index.ts";
import { BinOp, VarKind } from "../../sema/hir.ts";

export class FromParserAsJs extends Js {
  constructor(readonly it: Pinned<FromParser>) {
    super();
  }

  start(a: boolean): void {
    this.it.start(a);
  }

  expressionAt(a: Bytes, b: usize): ParsedExpression | ThrownUsize {
    const result = this.it.expressionAt(a, b);
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  endsOfExpressions(a: Bytes, b: usize, c: usize): Pinned<Vec<usize>> {
    return this.it.endsOfExpressions(a, b, c);
  }

  statementAt(a: Bytes, b: usize): Statement | ThrownUsize {
    const result = this.it.statementAt(a, b);
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  typeAt(a: Bytes, b: usize): [SvelteAstSpan, boolean] | ThrownUsize {
    const result = this.it.typeAt(a, b);
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  checkPattern(a: Bytes, b: SvelteAstSpan): boolean | ThrownUsize {
    const result = this.it.checkPattern(a, b);
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  checkParameters(a: Bytes, b: SvelteAstSpan): true | ThrownUsize {
    return this.it.checkParameters(a, b);
  }
}

export class FromParser implements Value {
  constructor(
    /** Parses a program. */
    readonly parse: Parse,
    /** Parses the code at a given offset in the component. */
    readonly parsePart: (a: Part, b: (a: File, b: u32) => void) => true | ThrownPartError,
    public isTypescript: boolean,
    /** Parsing a part ran out of stack. */
    public isNestedTooDeeply: boolean,
    /** Offset of the last error, if that error is TypeScript-only syntax in JavaScript. */
    public typescriptAt: usize | null,
    /** Offset where the last expression was cut off before an `as`, a `satisfies` or a `!`. */
    public stoppedAt: usize | null,
  ) {}

  path(this: Pinned<FromParser>): Bytes {
    "use inline";
    if (this.isTypescript) return letters("dummy.ts");
    return letters("dummy.js");
  }

  /**
   * Parses the code at `at` and calls `read` with its only statement and its end offset. `until` is where the
   * parser must treat the component as ending.
   */
  part<R>(this: Pinned<FromParser>, given: [usize, usize], goal: Goal, read: (a: File, b: Stmt, c: u32) => R | null): R | ThrownUsize {
    let until: usize = given[0];
    const at = given[1];
    const isTypescript = this.isTypescript || goal === Goal.Type;
    for (;;) {
      const part: Part = new Part(goal, /* from */ at >>> 0, until >>> 0, isTypescript);
      const result: R | ThrownUsize = new ThrownUsize(at);
      let r: R | ThrownUsize = result as R | ThrownUsize;
      let stopsAt: u32 | null = null as u32 | null;
      let typescriptAt: usize | null = null as usize | null;
      let parsed: true | ThrownPartError;
      {
        const result = this.parsePart(part, (file, end) => {
          const early = pinned(
            new EarlyErrors(
              isTypescript,
              /* depth */ 0,
              /* firstError */ null,
              /* firstTypescriptOperator */ null,
              /* firstAssertion */ null,
            ),
          );
          walk(file, early);
          stopsAt = early.firstTypescriptOperator;
          // acorn doesn't support any TypeScript syntax.
          const firstTypescriptSyntax = firstTypescriptSyntaxInJavascript(file);
          const all: Lasting<u32[]> = firstTypescriptSyntax !== null ? [firstTypescriptSyntax] : [];
          const firstAssertion = early.firstAssertion;
          const all2: Lasting<u32[]> = firstAssertion !== null ? [firstAssertion] : [];
          let best: u32 | null = null;
          let top: u32 | null = null;
          for (const item of all) {
            if (top === null || orderOf(item, top) < 0) {
              best = item;
              top = item;
            }
          }
          for (const item of all2) {
            if (top === null || orderOf(item, top) < 0) {
              best = item;
              top = item;
            }
          }
          const x = best !== null ? (!isTypescript && (early.firstError === null || best < early.firstError) ? best : null) : null;
          typescriptAt = x !== null ? at + x : null;
          const room = pinned(astBody(file).iter());
          const error = early.firstError;
          const statement = room.next(Stmt);
          let x2: R | ThrownUsize;
          if (error !== null) {
            x2 = new ThrownUsize(at + error);
          } else if (error === null && statement === null) {
            x2 = new ThrownUsize(at);
          } else {
            if (!(error === null && statement !== null)) unreachable();
            const x = read(file, statement, ((at >>> 0) + end) >>> 0);
            let e: ThrownUsize;
            if (x === null) {
              e = new ThrownUsize(at);
              x2 = e;
            } else {
              x2 = x;
            }
          }
          r = x2;
        });
        parsed = result;
      }
      if (parsed instanceof ThrownPartError) {
        const error = parsed.error;
        this.isNestedTooDeeply ||= error.isNestedTooDeeply;
        return new ThrownUsize(error.at);
      }
      // Retry with the text cut off before the TypeScript operator.
      const it = stopsAt;
      const it2 = typescriptAt;
      if (it !== null) {
        until = at + it;
        this.stoppedAt = until;
      } else {
        if (it === null && it2 !== null) {
          this.typescriptAt = it2 as usize | null;
          return new ThrownUsize(it2);
        }
        const result = r;
        if (result instanceof ThrownUsize) return result;
        return result;
      }
    }
  }

  /**
   * Parses the code at `at` and calls `read` with its only statement and its end offset. `until` is where the
   * parser must treat the component as ending.
   */
  partStatement(
    this: Pinned<FromParser>,
    given: [usize, usize],
    goal: Goal,
    read: (a: File, b: Stmt, c: u32) => Statement | null,
  ): Statement | ThrownUsize {
    let until: usize = given[0];
    const at = given[1];
    const isTypescript = this.isTypescript || goal === Goal.Type;
    for (;;) {
      const part: Part = new Part(goal, /* from */ at >>> 0, until >>> 0, isTypescript);
      const result: Statement | ThrownUsize = new ThrownUsize(at);
      let statement: Statement | ThrownUsize = result as Statement | ThrownUsize;
      let stopsAt: u32 | null = null as u32 | null;
      let typescriptAt: usize | null = null as usize | null;
      let parsed: true | ThrownPartError;
      {
        const result = this.parsePart(part, (file, end) => {
          const early = pinned(
            new EarlyErrors(
              isTypescript,
              /* depth */ 0,
              /* firstError */ null,
              /* firstTypescriptOperator */ null,
              /* firstAssertion */ null,
            ),
          );
          walk(file, early);
          stopsAt = early.firstTypescriptOperator;
          // acorn doesn't support any TypeScript syntax.
          const firstTypescriptSyntax = firstTypescriptSyntaxInJavascript(file);
          const all: Lasting<u32[]> = firstTypescriptSyntax !== null ? [firstTypescriptSyntax] : [];
          const firstAssertion = early.firstAssertion;
          const all2: Lasting<u32[]> = firstAssertion !== null ? [firstAssertion] : [];
          let best: u32 | null = null;
          let top: u32 | null = null;
          for (const item of all) {
            if (top === null || orderOf(item, top) < 0) {
              best = item;
              top = item;
            }
          }
          for (const item of all2) {
            if (top === null || orderOf(item, top) < 0) {
              best = item;
              top = item;
            }
          }
          const x = best !== null ? (!isTypescript && (early.firstError === null || best < early.firstError) ? best : null) : null;
          typescriptAt = x !== null ? at + x : null;
          const room = pinned(astBody(file).iter());
          const error = early.firstError;
          const roomStatement = room.next(Stmt);
          let statement2: Statement | ThrownUsize;
          if (error !== null) {
            statement2 = new ThrownUsize(at + error);
          } else if (error === null && roomStatement === null) {
            statement2 = new ThrownUsize(at);
          } else {
            if (!(error === null && roomStatement !== null)) unreachable();
            const statement = read(file, roomStatement, ((at >>> 0) + end) >>> 0);
            let e: ThrownUsize;
            if (statement === null) {
              e = new ThrownUsize(at);
              statement2 = e;
            } else {
              statement2 = statement;
            }
          }
          statement = statement2;
        });
        parsed = result as true | ThrownPartError;
      }
      if (parsed instanceof ThrownPartError) {
        const error = parsed.error;
        this.isNestedTooDeeply ||= error.isNestedTooDeeply;
        return new ThrownUsize(error.at);
      }
      // Retry with the text cut off before the TypeScript operator.
      const it = stopsAt;
      const it2 = typescriptAt;
      if (it !== null) {
        until = at + it;
        this.stoppedAt = until;
      } else {
        if (it === null && it2 !== null) {
          this.typescriptAt = it2 as usize | null;
          return new ThrownUsize(it2);
        }
        const result = statement;
        if (result instanceof ThrownUsize) return result;
        return result;
      }
    }
  }

  /**
   * Parses `program` and calls `read` with its first statement. `at` is the offset in the component of `program`'s
   * second byte.
   */
  program(this: Pinned<FromParser>, given: [Bytes, u32], read: (a: File, b: StmtKind) => boolean | null): boolean | ThrownUsize {
    const [program, at] = given;
    let result: boolean | null = null as boolean | null;
    let typescriptAt: u32 | null = null as u32 | null;
    parseCall(this.parse, this.path(), program, false, file => {
      typescriptAt = firstTypescriptSyntaxInJavascript(file);
      if (!file.hasParseErrors && typescriptAt === null) {
        const stmt = astBody(file).iter().next(Stmt);
        result = stmt !== null ? read(file, stmt.kind()) : null;
        return;
      }
    });
    const x = typescriptAt;
    this.typescriptAt = x !== null ? ((at + x) >>> 0) - 1 : null;
    const x2 = result;
    if (x2 === null) return new ThrownUsize(this.typescriptAt ?? at);
    return x2;
  }

  /**
   * Parses `program` and calls `read` with its first statement. `at` is the offset in the component of `program`'s
   * second byte.
   */
  program_2(this: Pinned<FromParser>, given: [Bytes, u32], read: (a: File, b: StmtKind) => true | null): true | ThrownUsize {
    const [program, at] = given;
    let result: true | null = null as true | null;
    let typescriptAt: u32 | null = null as u32 | null;
    parseCall(this.parse, this.path(), program, false, file => {
      typescriptAt = firstTypescriptSyntaxInJavascript(file);
      if (!file.hasParseErrors && typescriptAt === null) {
        const stmt = astBody(file).iter().next(Stmt);
        result = stmt !== null ? read(file, stmt.kind()) : null;
        return;
      }
    });
    const x = typescriptAt;
    this.typescriptAt = x !== null ? ((at + x) >>> 0) - 1 : null;
    if (result === null) return new ThrownUsize(this.typescriptAt ?? at);
    return true;
  }

  start(this: Pinned<FromParser>, isTypescript: boolean): void {
    this.isTypescript = isTypescript;
  }

  expressionAt(this: Pinned<FromParser>, text: Bytes, at: usize): ParsedExpression | ThrownUsize {
    const result = this.part([text.length, at], Goal.Expression, (file, statement, end): ParsedExpression | null => {
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Expr) return null;
      const e = kind.value;
      let expr: Expr | null | undefined;
      if (kindOf(e) === ExpressionKind.Sequence) {
        const list = pinned(e.sequence());
        expr = list.length > 0 ? list.room[0] : null;
      } else {
        expr = undefined;
      }
      const first = expr !== undefined ? expr : null;
      const at2 = at >>> 0;
      const assertion = assertionAtEnd(first ?? e);
      return new ParsedExpression(
        /* expression */ describe(file, e, at2),
        end,
        first !== null ? describe(file, first, at2) : null,
        assertion !== null ? [(at2 + assertion[0]) >>> 0, (at2 + assertion[1]) >>> 0] : null,
      );
    });
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  endsOfExpressions(this: Pinned<FromParser>, text: Bytes, at: usize, until: usize): Vec<usize> {
    // Parse it as the right side of a `=`, where a `{` starts an object. The parser recovers from whatever is
    // missing at the end.
    const program = pinned(concat(BEFORE, at <= until && until <= text.length ? cut(text, at, until) : NOTHING));
    const ends = pinned(new Vec<usize>());
    parseCall(this.parse, this.path(), program.bytes(), false, file => {
      const stmt = astBody(file).iter().next(Stmt);
      const stmtKind = stmt !== null ? stmt.kind() : null;
      if (!(stmtKind !== null && stmtKind.kind === StmtKindTag.Expr)) return;
      const whole = stmtKind.value;
      const open = pinned(vecOf([whole]));
      while (open.length > 0) {
        const e = open.pop();
        const end = e.outerSpan().end;
        if (end >= BEFORE.length) {
          const end2 = end - BEFORE.length;
          ends.push(at + end2);
        }
        if (e.isParenthesized()) continue;
        const kind = e.kind();
        switch (kind.kind) {
          case ExprKindTag.Binary:
            open.pushAll(kind.left, kind.right);
            continue;
          case ExprKindTag.Assign:
            open.pushAll(kind.target, kind.value);
            continue;
          case ExprKindTag.Cond:
            open.pushAll(kind.test, kind.no);
            continue;
          case ExprKindTag.Unary:
            open.push(kind.operand);
            continue;
          case ExprKindTag.Await:
            open.push(kind.value);
            continue;
          case ExprKindTag.Spread:
            open.push(kind.value);
            continue;
          case ExprKindTag.NonNull:
            open.push(kind.value);
            continue;
          case ExprKindTag.AsConst:
            open.push(kind.value);
            continue;
          case ExprKindTag.Yield:
            if (kind.value !== null) {
              open.push(kind.value);
              continue;
            }
            break;
          case ExprKindTag.Dot:
            open.push(kind.obj);
            continue;
          case ExprKindTag.Index:
            open.push(kind.obj);
            continue;
          case ExprKindTag.As:
            open.push(kind.expr);
            continue;
          case ExprKindTag.Satisfies:
            open.push(kind.expr);
            continue;
          case ExprKindTag.Instantiation:
            open.push(kind.expr);
            continue;
          case ExprKindTag.Call: {
            const call = kind.value;
            open.push(call.callee());
            continue;
          }
          case ExprKindTag.New: {
            const call = kind.value;
            open.push(call.callee());
            continue;
          }
          case ExprKindTag.TaggedTemplate: {
            const call = kind.value;
            open.push(call.callee());
            continue;
          }
          case ExprKindTag.Fn: {
            const function_ = kind.value;
            const body2 = function_.body();
            if (body2.kind === FnBodyKind.Expr) {
              const body = body2.value;
              open.push(body);
            }
            continue;
          }
        }
      }
    });
    return ends.moved();
  }

  statementAt(this: Pinned<FromParser>, text: Bytes, at: usize): Statement | ThrownUsize {
    // `type` can be an identifier.
    if (at <= text.length && startsWithText(cut(text, at), "type")) {
      return !(this.expressionAt(text, at) instanceof ThrownUsize) ? { kind: StatementKind.Expression } : { kind: StatementKind.Other };
    }
    const result = this.partStatement([text.length, at], Goal.Declaration, (given, statement, end) => {
      const kind = statement.kind();
      if (kind.kind !== StmtKindTag.Var) return { kind: StatementKind.Other };
      const declarations = kind.value;
      const varDecl = declarations.iter().next(VarDecl);
      const varKind = varDecl !== null ? varDecl.varKind() : null;
      return varKind !== null && (varKind === VarKind.Let || varKind === VarKind.Const)
        ? { kind: StatementKind.Declaration, value: end }
        : { kind: StatementKind.OtherDeclaration };
    });
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  typeAt(this: Pinned<FromParser>, text: Bytes, at: usize): [SvelteAstSpan, boolean] | ThrownUsize {
    const result = this.part([text.length, at], Goal.Type, (file, statement, given): [SvelteAstSpan, boolean] | null => {
      const kind = statement.kind();
      if (kind.kind === StmtKindTag.TypeAlias) {
        const alias = kind.value;
        const span = alias.ty().span();
        const span2 = SvelteAstSpan.new(at + span.start, at + span.end);
        return [span2, comments(file).next() !== null];
      }
      return null;
    });
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  checkPattern(this: Pinned<FromParser>, text: Bytes, pattern: SvelteAstSpan): boolean | ThrownUsize {
    const program = pinned(concat(letters("("), pattern.of(text), letters(" = 1\n)")));
    const result = this.program([program.bytes(), pattern.start], (file, given) => {
      return comments(file).next() !== null;
    });
    if (result instanceof ThrownUsize) return result;
    return result;
  }

  checkParameters(this: Pinned<FromParser>, text: Bytes, parameters: SvelteAstSpan): true | ThrownUsize {
    const program = pinned(concat(letters("("), parameters.of(text), letters(" => {}\n)")));
    return this.program_2([program.bytes(), parameters.start], (given, statement) => {
      if (statement.kind === StmtKindTag.Expr && statement.value.kind().kind === ExprKindTag.Fn) return true;
      return null;
    });
  }
}

function kindOf(e: Expr): ExpressionKind {
  const kind = e.kind();
  switch (kind.kind) {
    case ExprKindTag.Ident:
      return ExpressionKind.Identifier;
    case ExprKindTag.String:
      return ExpressionKind.StringLiteral;
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
      return ExpressionKind.OtherLiteral;
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Comma) return ExpressionKind.Sequence;
      break;
    case ExprKindTag.Call:
      return ExpressionKind.Call;
    case ExprKindTag.Object:
      return ExpressionKind.Object;
  }
  return ExpressionKind.Other;
}

/** Describes `e`, which was parsed from text that starts at offset `at` in the component. */
function describe(file: File, e: Expr, at: u32): Expression {
  const span = e.span();
  // Svelte attaches the comments before a parenthesis to the `ParenthesizedExpression`, which it drops.
  const ref: Gc<Ref<Lasting<LintSpanSpan[]>>> = new Ref<Lasting<LintSpanSpan[]>>(e.parens());
  const left = ref.value;
  if (left.length > 0) ref.value = subarray(left, 1);
  const after = left.length > 0 ? (left[0].start + 1) >>> 0 : 0;
  const iterator = pinned(comments(file));
  let found: LintSpanSpan | null = null;
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const it = next.span();
    if (it.start >= after && it.end <= span.start) {
      found = it;
      break;
    }
  }
  const from = found !== null ? found.start : span.start;
  const span2 = new SvelteAstSpan((at + span.start) >>> 0, (at + span.end) >>> 0);
  const base = Expression.new(span2, kindOf(e));
  return new Expression(base.span, base.kind, (at + from) >>> 0, base.outer);
}

/** Finds the outermost `a as T` that ends where `e` ends. Returns the end of `a` and the start of `T`. */
function assertionAtEnd(e: Expr): [u32, u32] | null {
  const end = e.span().end;
  let at = e;
  for (;;) {
    // Only a node's last child can end where the node ends.
    const kind = at.kind();
    let expr: Expr;
    switch (kind.kind) {
      case ExprKindTag.As: {
        const expr2 = kind.expr;
        if (at.isAngleBracketAssertion()) {
          expr = expr2;
          break;
        }
        const { expr: expr3, ty } = kind;
        return [expr3.outerSpan().end, ty.span().start];
      }
      case ExprKindTag.Binary:
        expr = kind.right;
        break;
      case ExprKindTag.Assign:
        expr = kind.value;
        break;
      case ExprKindTag.Cond:
        expr = kind.no;
        break;
      case ExprKindTag.Unary:
        expr = kind.operand;
        break;
      case ExprKindTag.Await:
        expr = kind.value;
        break;
      case ExprKindTag.Spread:
        expr = kind.value;
        break;
      case ExprKindTag.Yield:
        if (kind.value !== null) {
          expr = kind.value;
          break;
        }
        return null;
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        const body = function_.body();
        if (body.kind === FnBodyKind.Expr) expr = body.value;
        else return null;
        break;
      }
      default:
        return null;
    }
    at = expr;
    if (at.span().end !== end) return null;
  }
}

/** Finds the errors that acorn reports and TypeScript's parser leaves to the checker. */
class EarlyErrors implements Value {
  constructor(
    public isTypescript: boolean,
    /** Number of non-arrow functions and classes that enclose the current node. */
    public depth: u32,
    public firstError: u32 | null,
    /** In JavaScript, the offset of the first TypeScript `as`, `satisfies` or `!`. acorn stops before it. */
    public firstTypescriptOperator: u32 | null,
    /** In JavaScript, the offset of the first `<T>a`, which the parser doesn't report. */
    public firstAssertion: u32 | null,
  ) {}

  enter(this: Pinned<EarlyErrors>, node: Node): void {
    this.depth = (this.depth + scopesOf(node)) >>> 0;
    if (node.kind !== NodeKind.Expr) return;
    const e = node.value;
    const kind = e.kind();
    let error: u32 | null;
    matched: {
      let expr: Expr;
      arm2: {
        switch (kind.kind) {
          case ExprKindTag.Assign: {
            const target = kind.target;
            // "Assigning to rvalue"
            const targetKind = target.kind();
            let holds: boolean;
            switch (targetKind.kind) {
              case ExprKindTag.Number:
              case ExprKindTag.String:
              case ExprKindTag.BigInt:
              case ExprKindTag.Regex:
              case ExprKindTag.Template:
              case ExprKindTag.Null:
              case ExprKindTag.True:
              case ExprKindTag.False:
              case ExprKindTag.This:
              case ExprKindTag.Call:
              case ExprKindTag.Binary:
              case ExprKindTag.Unary:
              case ExprKindTag.Cond:
              case ExprKindTag.Fn:
                holds = true;
                break;
              default:
                holds = false;
            }
            error = holds ? target.span().start : null;
            break matched;
          }
          case ExprKindTag.Yield:
          case ExprKindTag.Super:
          case ExprKindTag.PrivateIdentifier:
            error = this.depth === 0 ? e.span().start : null;
            break matched;
          case ExprKindTag.Ident:
            // "The keyword 'yield' is reserved"
            error = isText(e.text(), "yield") ? e.span().start : null;
            break matched;
          case ExprKindTag.As:
            if (e.isAngleBracketAssertion()) break;
            expr = kind.expr;
            break arm2;
          case ExprKindTag.AsConst:
            if (e.isAngleBracketAssertion()) break;
            expr = kind.value;
            break arm2;
          case ExprKindTag.Satisfies:
            expr = kind.expr;
            break arm2;
          case ExprKindTag.NonNull:
            expr = kind.value;
            break arm2;
          default:
            error = null;
            break matched;
        }
        const start = e.span().start;
        if (!this.isTypescript && (this.firstAssertion === null || start < this.firstAssertion)) this.firstAssertion = start;
        error = null;
        break matched;
      }
      const end = expr.outerSpan().end;
      if (!this.isTypescript && (this.firstTypescriptOperator === null || end < this.firstTypescriptOperator))
        this.firstTypescriptOperator = end;
      error = null;
    }
    if (error !== null && this.firstError === null) this.firstError = error;
  }

  exit(this: Pinned<EarlyErrors>, node: Node): void {
    "use inline";
    this.depth = (this.depth - scopesOf(node)) >>> 0;
  }
}

/** 1 for a non-arrow function or a class, otherwise 0. */
function scopesOf(node: Node): u32 {
  if (node.kind === NodeKind.Func) {
    const function_ = node.value;
    return bitOf(!function_.isArrow());
  }
  if (node.kind === NodeKind.Class) return 1;
  return 0;
}

const BEFORE: Bytes = bytesOf("_=");
