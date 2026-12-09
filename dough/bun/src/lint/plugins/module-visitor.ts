"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, isText } from "../../../rust/bytes.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ExprExpr as Expr, ExprKindTag, nodeFromAstStmtStmt, nodeFromExprExpr } from "../../ahead.ts";
import { sortSliceByKey } from "../../collections/index-sort.ts";
import { u32AndReverseU32CmpOrd2 } from "../../common/answers.ts";
import type { Call } from "../ast/expr.ts";
import type { Name } from "../ast/name.ts";
import { Stmt, StmtKindTag, StmtTag } from "../ast/stmt.ts";
import type { Node } from "../ast/walk.ts";
import { objectArray, objectBoolOr } from "../options.ts";
import { Regex } from "../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../regex/validator.ts";
import { type File, groupedExpr } from "../runner.ts";
import { mentionsBit } from "../source.ts";
import type { Span } from "../span.ts";
import { REQUIRE_BIT } from "../tables.ts";
import { bitOfName } from "../../model/lint/source.ts";
import { ExprTag } from "../../sema/hir.ts";
import { type Json, jsonAsStr } from "../../sema/json.ts";

const DEFINE_BIT: u32 = bitOfName("define");

/** `moduleVisitor`'s options. */
export class Systems implements Value {
  constructor(
    public esmodule: boolean,
    public commonjs: boolean,
    readonly amd: boolean,
  ) {}

  moved(): Systems {
    return new Systems(this.esmodule, this.commonjs, this.amd);
  }

  copy(): Systems {
    return new Systems(this.esmodule, this.commonjs, this.amd);
  }
}

/** The arguments `moduleVisitor` calls its visitor with. */
export class Visited implements Value {
  constructor(
    /** `source.value` */
    readonly specifier: Bytes,
    readonly source: Span,
    readonly importer: Node,
    /** `moduleSystem` */
    readonly isRequire: boolean,
  ) {}
}

/** The values of `moduleSystem`, encoded like `Visited.isRequire`. */
const IMPORT: boolean = false;

const REQUIRE: boolean = true;

/** The statements that have a `source`. */
const DECLARATIONS: [StmtTag, StmtTag, StmtTag] = [StmtTag.Import, StmtTag.ExportNamed, StmtTag.ExportStar];

/** `Visitor.visit` without `ignore`. */
export function visit(file: File, systems: Pinned<Systems>): Vec<Visited> {
  return Visitor.of(systems).visit(file);
}

/** `isStaticRequire`. Returns the argument. Also matches `require?.("a")` and `(require)(("a"))`. */
export function staticRequire(call: Call): Expr | null {
  const arguments_ = call.args();
  if (!call.callee().isIdent("require") || arguments_.getLen(Expr) !== 1) return null;
  const expr = arguments_.first(Expr);
  return expr !== null && expr.asString() !== null ? expr : null;
}

/** `visitModules` with its options. */
export class Visitor implements Value {
  constructor(
    readonly systems: Inline<Pinned<Systems>>,
    /** `ignoreRegExps` */
    readonly ignore: Inline<Pinned<Vec<Pinned<Regex>>>>,
  ) {}

  static new(options: Lasting<[Pinned<Buf>, Json][]>): Visitor {
    const all = objectArray(options, "ignore");
    const systems = pinned(
      new Systems(objectBoolOr(options, "esmodule", true), objectBoolOr(options, "commonjs", false), objectBoolOr(options, "amd", false)),
    );
    const vec = pinned(new Vec<Pinned<Regex>>());
    for (const item of all) {
      const f = (it: Json): Pinned<Regex> | null => {
        try {
          const str = jsonAsStr(it);
          if (str === null) return null;
          return Regex.fromBytes(str, NOTHING);
        } catch (e) {
          if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
          return null;
        }
      };
      const regex = f(item);
      if (regex === null) continue;
      vec.push(regex);
    }
    return new Visitor(systems.moved(), vec.moved());
  }

  static of(systems: Pinned<Systems>): Visitor {
    "use inline";
    return new Visitor(systems.copy(), new Vec<Pinned<Regex>>());
  }

  /** A cheap check that's false if `Visitor.visit` can't find anything. */
  mayVisit(this: Pinned<Visitor>, file: File): boolean {
    const mayVisitDeclarations = this.systems.esmodule && (file.hasStmts_3(DECLARATIONS) || file.hasExprs([ExprTag.ImportCall]));
    return mayVisitDeclarations || (this.mayVisitCalls(file) && file.hasExprs([ExprTag.Call]));
  }

  /** True if the file may have a call to the `require` or `define` that the enabled systems look for. */
  mayVisitCalls(this: Pinned<Visitor>, file: File): boolean {
    const { commonjs, amd } = this.systems;
    return ((commonjs || amd) && mentionsBit(file, REQUIRE_BIT)) || (amd && mentionsBit(file, DEFINE_BIT));
  }

  /** Returns the results in the order ESLint visits the nodes that `visitModules` listens for. */
  visit(this: Pinned<Visitor>, file: File): Vec<Visited> {
    const { esmodule, commonjs, amd } = this.systems;
    const checks = pinned(new Checks(this.ignore.all(), new Vec<[Span, Visited]>()));
    if (esmodule) {
      for (const tag of [DECLARATIONS[0], DECLARATIONS[1], DECLARATIONS[2]] as const) {
        for (const item of file.stmtsOf(tag)) {
          const node = Stmt.fromRaw(file, item);
          checks.checkSource(node);
        }
      }
      for (const item of file.exprsOf(ExprTag.ImportCall)) {
        const node = groupedExpr(file, item);
        checks.checkImportCall(node);
      }
    }
    if (this.mayVisitCalls(file)) {
      for (const item of file.exprsOf(ExprTag.Call)) {
        const node = groupedExpr(file, item);
        const call = node.asCall();
        if (call === null) continue;
        if (commonjs) checks.checkCommon(node, call);
        if (amd) checks.checkAmd(node, call);
      }
    }
    const visited = checks.visited;
    sortSliceByKey(visited.all(), (it: [Span, Visited]): [u32, u32] => [it[0].start, it[0].end], u32AndReverseU32CmpOrd2);
    const all = visited.all();
    const vec = pinned(new Vec<Visited>());
    vec.reserve(all.length);
    for (const item of all) vec.push(item[1]);
    return vec.moved();
  }
}

function stringLiteral(e: Expr): [Bytes, Span] | null {
  "use inline";
  const string2 = e.asString();
  if (string2 === null) return null;
  return [string2.bytes(), e.span()];
}

/** The functions inside `visitModules`. */
class Checks implements Value {
  constructor(
    readonly ignore: Lasting<Pinned<Regex>[]>,
    /** The span of the node ESLint was visiting, and the arguments the visitor was called with. */
    readonly visited: Inline<Pinned<Vec<[Span, Visited]>>>,
  ) {}

  checkSourceValue(this: Pinned<Checks>, at: Span, source: [Bytes, Span] | null, importer: Node, isRequire: boolean): void {
    if (source === null) return;
    const [specifier, source2] = source;
    if (this.ignore.some(x => x.test(specifier))) return;
    const visited = new Visited(specifier, source2, importer, isRequire);
    this.visited.push([at, visited]);
  }

  checkSource(this: Pinned<Checks>, node: Stmt): void {
    const kind = node.kind();
    let specifier: Name | null;
    switch (kind.kind) {
      case StmtKindTag.Import:
        specifier = kind.value.spec();
        break;
      case StmtKindTag.ExportNamed:
        specifier = kind.value.spec();
        break;
      case StmtKindTag.ExportStar: {
        const spec = kind.spec;
        specifier = spec;
        break;
      }
      default:
        specifier = null;
    }
    let source: [Bytes, Span] | null;
    if (specifier !== null) {
      const f = (it: Name): [Bytes, Span] | null => {
        const bytes = it.bytes();
        const moduleSpecifierSpan = node.moduleSpecifierSpan();
        if (moduleSpecifierSpan === null) return null;
        return [bytes, moduleSpecifierSpan];
      };
      source = f(specifier);
    } else {
      source = null;
    }
    this.checkSourceValue(node.span(), source, nodeFromAstStmtStmt(node), IMPORT);
  }

  checkImportCall(this: Pinned<Checks>, node: Expr): void {
    const kind = node.kind();
    if (kind.kind !== ExprKindTag.ImportCall) return;
    const expr = kind.args.first(Expr);
    const modulePath = expr !== null ? stringLiteral(expr) : null;
    if (modulePath === null) return;
    this.checkSourceValue(node.span(), modulePath, nodeFromExprExpr(node), IMPORT);
  }

  checkCommon(this: Pinned<Checks>, node: Expr, call: Call): void {
    const require = staticRequire(call);
    const modulePath = require !== null ? stringLiteral(require) : null;
    if (modulePath === null) return;
    this.checkSourceValue(node.span(), modulePath, nodeFromExprExpr(node), REQUIRE);
  }

  checkAmd(this: Pinned<Checks>, node: Expr, call: Call): void {
    const callee = call.callee().asIdent();
    const arguments_ = call.args();
    if (!(callee !== null && callee.isAny(["require", "define"])) || arguments_.getLen(Expr) !== 2) return;
    const expr = arguments_.first(Expr);
    const exprKind = expr !== null ? expr.kind() : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Array)) return;
    const elements = exprKind.value;
    for (const element of elements.each(Expr)) {
      const source = stringLiteral(element);
      if (source === null) continue;
      // RequireJS's magic modules.
      const x = source[0];
      if (isText(x, "require") || isText(x, "exports")) continue;
      this.checkSourceValue(node.span(), source, nodeFromExprExpr(element), REQUIRE);
    }
  }
}
