"use on demand";
"use among threads";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, isText } from "../../../../rust/bytes.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, letters } from "dough";
import { contains } from "../../../bun-core/string/immutable.ts";
import { FnBodyKind, type Func } from "../../ast/decl.ts";
import { type Expr, ExprKindTag } from "../../ast/expr.ts";
import { Stmt, StmtKindTag } from "../../ast/stmt.ts";
import type { Cx } from "../../context.ts";
import {
  Arguments,
  Ctx,
  JestFnKindTag,
  JestGeneralFnKind,
  PossibleJestNode,
  Runner,
  convertPattern,
  equalsJestFnKind,
  getNodeName,
  getNodeNameVec,
  isInCallOrMember,
  isTest,
  meta,
  parseExpectJestFnCall,
  parseGeneralJestFnCall,
  possibleJestNodeOf,
  runOnJestNodes,
  runnerOf,
} from "../jest.ts";
import { objectHas, objectStrings, optionsObject } from "../../options.ts";
import type { Regex } from "../../regex/index.ts";
import { Kind, Message, type Meta, On } from "../../rule.ts";
import { type File, groupedExpr } from "../../runner.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Enforces that test blocks end with an assertion. */
export class PreferEndingWithAnExpect<RUNNER extends Exact<number>> implements Value {
  constructor(
    readonly value: Config,
    readonly runner: RUNNER,
  ) {}

  static META<RUNNER extends Exact<number>>(runner: RUNNER): Pinned<Meta> {
    "use inline";
    return meta(runner, "prefer-ending-with-an-expect", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().finish();
  }

  static new<RUNNER extends Exact<number>>(options: Lasting<Json[]>, runner: RUNNER): PreferEndingWithAnExpect<RUNNER> {
    const config = optionsObject(options, 0);
    const additionalTestBlockFunctions = mappedList<string, string>(
      objectStrings(config, "additionalTestBlockFunctions").all(),
      item => item,
    );
    let assertFunctionNames: Pinned<Vec<Pinned<Regex>>> | null;
    if (objectHas(config, "assertFunctionNames")) {
      const configStrings = objectStrings(config, "assertFunctionNames").all();
      const vec = pinned(new Vec<Pinned<Regex>>());
      for (const configString of configStrings) {
        const pattern = convertPattern(configString, runnerOf(runner));
        if (pattern === null) continue;
        vec.push(pattern);
      }
      assertFunctionNames = vec;
    } else {
      assertFunctionNames = null;
    }
    return new PreferEndingWithAnExpect<RUNNER>(new Config(additionalTestBlockFunctions, assertFunctionNames), runner);
  }

  start(file: File): true | null {
    return isTest(file, this.runner) || null;
  }

  finish(cx: Pinned<Cx<PreferEndingWithAnExpect<RUNNER>>>): void {
    const ctx = new Ctx(cx.base.file, runnerOf(this.runner), (at, message) => pinned(cx.report(at, message)));
    runOnJestNodes(ctx, (node, ctx2) => {
      this.value.run(node, ctx2);
    });
    const { file, runner } = ctx;
    for (const item of file.exprsOf(ExprTag.Call)) {
      const it = groupedExpr(file, item);
      if (!(runner === Runner.Bun && this.value.additionalTestBlockFunctions.length !== 0)) break;
      const expr = it.callee();
      const buf: Pinned<Buf> | null = expr !== null ? getNodeName(expr) : null;
      const name = buf ?? pinned(new Buf());
      if (!(
        this.value.additionalTestBlockFunctions.all().some(x => isText(name.bytes(), x)) &&
        !isInCallOrMember(it) &&
        possibleJestNodeOf(file, runner, it) === null
      ))
        continue;
      this.value.run(PossibleJestNode.new(it, runner), ctx);
    }
  }
}

class Config implements Value {
  constructor(
    readonly additionalTestBlockFunctions: Pinned<Vec<string>>,
    /** `null` matches any function with `expect` in its name. */
    readonly assertFunctionNames: Pinned<Vec<Pinned<Regex>>> | null,
  ) {}

  run(possibleJestNode: Pinned<PossibleJestNode>, ctx: Ctx): void {
    const callExpr = possibleJestNode.node.asCall();
    if (callExpr === null) return;
    const it = Arguments.of(callExpr.args(), ctx.runner).callback;
    if (it === null) return;
    const fn = it.asFn();
    const func = fn !== null && !it.isParenthesized() && fn.hasBody() ? fn : null;
    if (func === null) return;
    // Other functions also take a callback as their second argument, e.g. `vi.mock(.., factory)`.
    const parsedJestFn = parseGeneralJestFnCall(ctx.file, possibleJestNode);
    let isTestBlock: boolean;
    if (parsedJestFn !== null) {
      isTestBlock = equalsJestFnKind(parsedJestFn.kind, { kind: JestFnKindTag.General, value: JestGeneralFnKind.Test });
      if (!isTestBlock) {
        const name = pinned(getNodeName(callExpr.callee()));
        isTestBlock = this.additionalTestBlockFunctions.all().some(x => isText(name.bytes(), x));
      }
    } else {
      isTestBlock = ctx.runner === Runner.Bun;
      if (isTestBlock) {
        const name = pinned(getNodeName(callExpr.callee()));
        isTestBlock = this.additionalTestBlockFunctions.all().some(x => isText(name.bytes(), x));
      }
    }
    if (isTestBlock && !this.isValidLastStatement(func, ctx)) ctx.withReport(callExpr.callee(), PREFER_ENDING_WITH_AN_EXPECT).drop();
  }

  isValidLastStatement(func: Func, ctx: Ctx): boolean {
    const body = func.body();
    let statementExpression: Expr | null;
    if (body.kind === FnBodyKind.Expr) {
      statementExpression = body.value;
    } else {
      const bodyStatements = func.bodyStatements();
      const stmt = bodyStatements !== null ? bodyStatements.last(Stmt) : null;
      const stmt2 = stmt !== null && stmt.directive() === null ? stmt : null;
      const stmtKind = stmt2 !== null ? stmt2.kind() : null;
      if (stmtKind !== null && stmtKind.kind === StmtKindTag.Expr) statementExpression = stmtKind.value;
      else statementExpression = null;
    }
    let expr2: Expr | null;
    if (statementExpression !== null) {
      expr2 = !statementExpression.isParenthesized() && !statementExpression.isChainRoot() ? statementExpression : null;
    } else {
      expr2 = null;
    }
    if (expr2 === null) return false;
    const kind = expr2.kind();
    const expr = kind.kind === ExprKindTag.Await ? kind.value : expr2;
    if (expr === null) return false;
    const callExpression = !expr.isParenthesized() && !expr.isChainRoot() && expr.tag() === ExprTag.Call ? expr : null;
    if (callExpression === null) return false;
    if (parseExpectJestFnCall(ctx.file, PossibleJestNode.new(callExpression, ctx.runner)) !== null) return true;
    const callee = callExpression.callee();
    const bytess: Pinned<Vec<Bytes>> | null = callee !== null ? getNodeNameVec(callee) : null;
    const names = bytess ?? pinned(new Vec<Bytes>(64));
    const patterns = this.assertFunctionNames;
    if (patterns !== null) {
      const nodeName = pinned(new Buf());
      let isFirst = true;
      for (const name of names.all()) {
        if (!isFirst) nodeName.push(ch("."));
        isFirst = false;
        nodeName.add(name);
      }
      return patterns.all().some(x => x.test(nodeName.bytes()));
    }
    return names.all().some(x => contains(x, letters("expect")));
  }
}

const PREFER_ENDING_WITH_AN_EXPECT: Message = Message.new("", "Test must end with an assertion");
