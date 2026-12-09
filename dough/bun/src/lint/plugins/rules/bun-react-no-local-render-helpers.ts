"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, isAsciiUpper } from "../../../../rust/bytes.ts";
import { caught } from "../../../../rust/core.ts";
import { Vec } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { ThrownVecU8 } from "../../../common/records.ts";
import type { Func } from "../../ast/decl.ts";
import type { Expr } from "../../ast/expr.ts";
import { nodeAsExpr } from "../../ast/node.ts";
import { type Node, NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { objectRegex, objectStr, optionsObject } from "../../options.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  Reference,
  type SemanticSymbol,
  declarationNameSpan,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  referenceList,
  variables,
} from "../../semantic/index.ts";
import { AncestorMemo } from "../../utils/ancestor-memo.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";

/** Disallow `renderItem()` functions that are defined inside a component and used in its JSX. */
export class ReactNoLocalRenderHelpers implements Value {
  constructor(
    /** `pattern`. The default matches `render` followed by a capital letter. */
    readonly pattern: Pinned<Regex> | null,
  ) {}

  static get META(): Pinned<Meta> {
    return Meta.withPlugin(Plugin.Bun, "react-no-local-render-helpers", Kind.Suggestion);
  }

  static get ON(): Pinned<On> {
    return On.new().symbols();
  }

  isRenderName(name: Bytes): boolean {
    const pattern = this.pattern;
    if (pattern !== null) return pattern.test(name);
    const rest = stripPrefix(name, "render");
    const x = rest !== null ? (rest.length > 0 ? rest[0] : null) : null;
    return x !== null && isAsciiUpper(x);
  }

  static new(options: Lasting<Json[]>): ReactNoLocalRenderHelpers {
    "use inline";
    return new ReactNoLocalRenderHelpers(objectRegex(optionsObject(options, 0), "pattern", "u"));
  }

  static validate(options: Lasting<Json[]>): void {
    const str2 = objectStr(optionsObject(options, 0), "pattern");
    const regex: Pinned<Regex> | ThrownValidatorSyntaxError | null =
      str2 !== null ? caught((): Pinned<Regex> => Regex.new(str2, "u"), ThrownValidatorSyntaxError) : null;
    if (regex !== null && regex instanceof ThrownValidatorSyntaxError) throw new ThrownVecU8(Buf.ofText(regex.error.message));
  }

  start(file: File): Pinned<AncestorMemo<Expr>> | null {
    if (!file.hasExprs([ExprTag.Jsx])) return null;
    return AncestorMemo.default();
  }

  onSymbol(symbol: SemanticSymbol, cx: Pinned<Cx<ReactNoLocalRenderHelpers, Pinned<AncestorMemo<Expr>>>>): void {
    if (!this.isRenderName(symbol.getName().bytes())) return;
    const func = bunReactNoLocalRenderHelpersFunctionOf(symbol);
    const enclosingFunction = func !== null ? func.enclosing() : null;
    if (enclosingFunction === null) return;
    // Either it's called, or it's passed to a function that calls it.
    const all = referenceList(symbol.file).ofVariable(symbol.index);
    const list = referenceList(symbol.file).all.all();
    const vec: Pinned<Vec<Expr>> = new Vec<Expr>();
    for (const item of all) {
      const expr: Expr | null = new Reference(symbol.file, list[item]).expr();
      if (expr === null) continue;
      vec.push(expr);
    }
    let left = vec.all();
    const element = (given: Node, parent: Node): Expr | null => {
      const expr = nodeAsExpr(parent);
      return expr !== null && expr.tag() === ExprTag.Jsx ? expr : null;
    };
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const it = left2[0];
      const expr = nodeAsExpr(it.parent());
      if (!(expr !== null && expr.tag() === ExprTag.Call)) continue;
      const expr2 = cx.state.find({ kind: NodeKind.Expr, value: it }, element);
      if (expr2 !== null && enclosingFunction.span().contains(expr2.span())) {
        found = true;
        break;
      }
    }
    if (found) {
      const file = symbol.file;
      const variable = symbol.variable();
      const decls: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
      const symbolFile = symbol.file;
      const symbolVariable = symbol.variable();
      const decls2: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
      let declaration: Declaration | null = null;
      for (const item of decls2) {
        declaration = newDeclaration(symbolFile, item);
        break;
      }
      const span = declaration !== null ? declarationNameSpan(declaration) : null;
      if (span !== null) cx.report(span, LOCAL_HELPER).data("name", symbol.getName()).drop();
    }
  }
}

const LOCAL_HELPER: Message = Message.new(
  "localHelper",
  "`{{name}}` is created again on every render, and React does not see it as a component. Move it out and make it a component.",
);

/** Returns the function that `symbol` names: `function a() {}`, `const a = () => {}`. */
function bunReactNoLocalRenderHelpersFunctionOf(symbol: SemanticSymbol): Func | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let declaration: Declaration | null = null;
  for (const decl of decls) {
    declaration = newDeclaration(symbolFile, decl);
    break;
  }
  if (declaration === null) return null;
  if (declaration.kind === DeclarationTag.Fn) return declaration.value;
  if (declaration.kind === DeclarationTag.Var) {
    const declarationNode = lintSemanticDeclarationNode(declaration);
    if (declarationNode === null) return null;
    if (declarationNode.kind === NodeKind.VarDecl) {
      const init = declarationNode.value.init();
      if (init === null) return null;
      return init.asFn();
    }
    return null;
  }
  return null;
}
