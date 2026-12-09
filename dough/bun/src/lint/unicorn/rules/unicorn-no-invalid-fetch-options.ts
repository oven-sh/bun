"use on demand";
"use among threads";
import { type Bytes, isText, startsWithText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { eqIgnoreAsciiCase } from "../../../../rust/formatting.ts";
import { at2 } from "../../../../rust/lists.ts";
import { aimed } from "../../../../rust/pointers.ts";
import { pinned } from "../../../../rust/vec.ts";
import { bitOf, letters } from "dough";
import { EnumMember, KeyKindTag, type Param, Prop } from "../../ast/decl.ts";
import { type Call, Expr, type ExprKind, ExprKindTag, type Template } from "../../ast/expr.ts";
import type { List } from "../../ast/index.ts";
import type { Name } from "../../ast/name.ts";
import { nodeAncestors } from "../../ast/node.ts";
import { TypeKindTag, TypeNode } from "../../ast/ty.ts";
import { NodeKind } from "../../ast/walk.ts";
import type { Cx } from "../../context.ts";
import { getInnerExpression, isNewExpression, isNullOrUndefined } from "../../oxlint/ast-util.ts";
import { Kind, Message, Meta, On, Plugin } from "../../rule.ts";
import type { File } from "../../runner.ts";
import {
  type Declaration,
  DeclarationTag,
  type SemanticSymbol,
  declarationIsCatchParameter,
  declarationNode as lintSemanticDeclarationNode,
  newDeclaration,
  variables,
} from "../../semantic/index.ts";
import { mentionsBit } from "../../source.ts";
import type { Span } from "../../span.ts";
import { IdMap } from "../../types/id-set.ts";
import { bitOfName } from "../../../model/lint/source.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import type { Decl } from "../../../sema/bind/index.ts";
import { ExprTag, PropKind } from "../../../sema/hir.ts";
import type { Json } from "../../../sema/json.ts";
import { OfU32 as ManualsOfU32 } from "../../../common/manuals.ts";

const BODY_BIT: u32 = bitOfName("body");

const FETCH_BIT: u32 = bitOfName("fetch");

const REQUEST_BIT: u32 = bitOfName("Request");

/** Disallow invalid options in `fetch()` and `new Request()`. */
export class NoInvalidFetchOptions implements Value {
  static get META(): Pinned<Meta> {
    return Meta.oxlint(Plugin.Unicorn, "no-invalid-fetch-options", Kind.Problem);
  }

  static get ON(): Pinned<On> {
    return On.new().functionCalls(["fetch"]).withExprs([ExprTag.New]);
  }

  static new(given: Lasting<Json[]>): NoInvalidFetchOptions {
    return new NoInvalidFetchOptions();
  }

  narrow(file: File): On {
    let on: Pinned<On> = On.new();
    if (!mentionsBit(file, BODY_BIT)) return on.copy();
    if (mentionsBit(file, FETCH_BIT)) on = on.functionCalls(["fetch"]);
    if (mentionsBit(file, REQUEST_BIT)) on = on.withExprs([ExprTag.New]);
    return on.copy();
  }

  start(given: File): [Pinned<IdMap<SemanticSymbol, Method | null>>, Pinned<IdMap<SemanticSymbol, Method | null>>] | null {
    return [
      IdMap.default(() => HashMap.default2<u32, Method | null, typeof ManualsOfU32>(ManualsOfU32)),
      IdMap.default(() => HashMap.default2<u32, Method | null, typeof ManualsOfU32>(ManualsOfU32)),
    ];
  }

  onExpr(
    e: Expr,
    cx: Pinned<Cx<NoInvalidFetchOptions, [Pinned<IdMap<SemanticSymbol, Method | null>>, Pinned<IdMap<SemanticSymbol, Method | null>>]>>,
  ): void {
    const tag = e.tag();
    if (tag === ExprTag.Call) {
      const call = e.asCall();
      if (call !== null && getInnerExpression(call.callee()).isIdent("fetch")) {
        unicornNoInvalidFetchOptionsCheck(call, cx);
        return;
      }
      return;
    }
    if (tag === ExprTag.New) {
      const kind = e.kind();
      if (kind.kind === ExprKindTag.New) {
        const new_ = kind.value;
        if (isNewExpression(new_, ["Request"], 2, null)) unicornNoInvalidFetchOptionsCheck(new_, cx);
      }
    }
  }
}

const NO_INVALID_FETCH_OPTIONS: Message = Message.new("", '"body" is not allowed when method is "{{method}}"');

export const enum Method {
  Get,
  Head,
  /** Any other method, or one that can't be determined. */
  Unknown,
}

function methodFromName(name: Bytes): Method {
  "use inline";
  if (isText(name, "GET")) return Method.Get;
  if (isText(name, "HEAD")) return Method.Head;
  return Method.Unknown;
}

function methodFromNameIgnoringCase(name: Bytes): Method {
  "use inline";
  if (eqIgnoreAsciiCase(name, letters("GET"))) return Method.Get;
  if (eqIgnoreAsciiCase(name, letters("HEAD"))) return Method.Head;
  return Method.Unknown;
}

function methodFromTemplate(template: Template): Method {
  if (template.quasiCount() === 1) return methodFromNameIgnoringCase(template.raw(0));
  return Method.Unknown;
}

function unicornNoInvalidFetchOptionsCheck(
  call: Call,
  cx: Pinned<Cx<NoInvalidFetchOptions, [Pinned<IdMap<SemanticSymbol, Method | null>>, Pinned<IdMap<SemanticSymbol, Method | null>>]>>,
): void {
  const options = call.args().get(1, Expr);
  if (options !== null) {
    const kind = options.kind();
    if (kind.kind === ExprKindTag.Object) {
      const properties = kind.value;
      if (!options.isParenthesized()) {
        const ref = new Ref<[Pinned<IdMap<SemanticSymbol, Method | null>>, Pinned<IdMap<SemanticSymbol, Method | null>>]>(cx.state);
        const result = isInvalidFetchOptions(properties, ref);
        cx.state = ref.value;
        if (result !== null) {
          const [method, body] = result;
          cx.report(body, NO_INVALID_FETCH_OPTIONS)
            .data("method", method === Method.Get ? "GET" : "HEAD")
            .drop();
        }
      }
    }
  }
}

function isInvalidFetchOptions(
  properties: List<Prop>,
  known: Ref<[Pinned<IdMap<SemanticSymbol, Method | null>>, Pinned<IdMap<SemanticSymbol, Method | null>>]>,
): [Method, Span] | null {
  let body: Span | null = null;
  let method = Method.Get;
  for (const property of properties.each(Prop)) {
    if (property.kind() === PropKind.Spread) return null;
    const key = property.key();
    const value = property.value();
    if (!(key !== null && value !== null)) continue;
    const kind = key.kind;
    if (kind.kind !== KeyKindTag.Ident) continue;
    const name = kind.value;
    if (name.is("body")) body = !isNullOrUndefined(value) ? key.span(value.file) : null;
    else if (name.is("method")) method = methodOf(value, known) ?? method;
  }
  return body !== null && method !== Method.Unknown ? [method, body] : null;
}

/** `null` keeps the method found so far. */
function methodOf(
  value: Expr,
  known: Ref<[Pinned<IdMap<SemanticSymbol, Method | null>>, Pinned<IdMap<SemanticSymbol, Method | null>>]>,
): Method | null {
  if (value.isParenthesized()) return Method.Unknown;
  const kind = value.kind();
  let variable: Expr;
  let isObject: boolean;
  matched: {
    switch (kind.kind) {
      case ExprKindTag.String: {
        const name = kind.value;
        return methodFromNameIgnoringCase(name.bytes());
      }
      case ExprKindTag.Template: {
        const template = kind.value;
        return methodFromTemplate(template);
      }
      case ExprKindTag.Dot: {
        const obj = kind.obj;
        if (!value.isPrivateMember() && !value.isChainRoot()) {
          variable = obj;
          isObject = true;
          break matched;
        }
        break;
      }
    }
    variable = value;
    isObject = false;
  }
  const isObject22 = isObject;
  if (variable.tag() !== ExprTag.Ident || variable.isParenthesized()) return Method.Unknown;
  const variableSymbol = variable.symbol();
  if (!(variableSymbol !== null && !variableSymbol.isImplicitArguments())) return Method.Unknown;
  const to = at2(known.value, bitOf(isObject22)).ids.getOrInsertWith_2(variableSymbol.index, () => {
    if (isObject22) return methodOfEnum(variableSymbol);
    return methodOfVariable(variableSymbol);
  });
  return aimed<Method | null>(to);
}

/** The first string that initializes a member of the enum, regardless of which member is used. */
function methodOfEnum(symbol: SemanticSymbol): Method | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  if (
    !all.some(x => {
      const it = newDeclaration(file, x);
      return it.kind === DeclarationTag.Enum;
    })
  ) {
    return Method.Unknown;
  }
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  const file2 = symbol.file;
  const variable2 = symbol.variable();
  const decls2: Lasting<Decl[]> = variable2 !== null ? variables(file2).declarationsOf(variable2) : [];
  let found: Declaration | null = null;
  for (const item of decls2) {
    found = newDeclaration(file2, item);
    break;
  }
  if (!(found !== null && found.kind === DeclarationTag.Enum)) return null;
  const declaration = found.value;
  let name: Name | null = null;
  for (const member of declaration.members().each(EnumMember)) {
    const init = member.init();
    if (init === null) continue;
    if (init.isParenthesized()) continue;
    const initString = init.asString();
    if (initString !== null) {
      name = initString;
      break;
    }
  }
  return name !== null ? methodFromName(name.bytes()) : null;
}

function methodOfVariable(symbol: SemanticSymbol): Method | null {
  const file = symbol.file;
  const variable = symbol.variable();
  const all: Lasting<Decl[]> = variable !== null ? variables(file).declarationsOf(variable) : [];
  const symbolFile = symbol.file;
  const symbolVariable = symbol.variable();
  const decls: Lasting<Decl[]> = symbolVariable !== null ? variables(symbolFile).declarationsOf(symbolVariable) : [];
  let found: Declaration | null = null;
  for (const decl of decls) {
    found = newDeclaration(symbolFile, decl);
    break;
  }
  const declaration = found;
  if (declaration === null) return null;
  if (declaration.kind === DeclarationTag.Var && !declarationIsCatchParameter(declaration)) {
    const declarationNode = lintSemanticDeclarationNode(declaration);
    if (!(declarationNode !== null && declarationNode.kind === NodeKind.VarDecl)) return null;
    const declarator = declarationNode.value;
    const init = declarator.init();
    const expr = init !== null && !init.isParenthesized() ? init : null;
    const exprKind: ExprKind | null = expr !== null ? expr.kind() : null;
    if (exprKind !== null && exprKind.kind === ExprKindTag.String) {
      const name = exprKind.value;
      return methodFromNameIgnoringCase(name.bytes());
    }
    if (exprKind !== null && exprKind.kind === ExprKindTag.Template) {
      const template = exprKind.value;
      return methodFromTemplate(template);
    }
    return Method.Unknown;
  }
  if (declaration.kind === DeclarationTag.Param) {
    const pat = declaration.value;
    const iterator = pinned(nodeAncestors({ kind: NodeKind.Pat, value: pat }));
    let param: Param | null = null;
    for (let it = iterator.next(); it !== null; it = iterator.next()) {
      const param2 = it.kind === NodeKind.Param ? it.value : null;
      if (param2 !== null) {
        param = param2;
        break;
      }
    }
    if (param === null) return null;
    const ty = param.ty();
    if (!(ty !== null && !param.isRest())) return null;
    if (ty.isParenthesized()) return Method.Unknown;
    const kind = ty.kind();
    switch (kind.kind) {
      case TypeKindTag.Union: {
        const types = kind.value;
        const found = types.some(TypeNode, it => {
          const literal = stringLiteral(it);
          return literal !== null && literal !== Method.Unknown;
        });
        return !found ? Method.Unknown : null;
      }
      case TypeKindTag.StringLit:
        return stringLiteral(ty);
      case TypeKindTag.NumberLit:
      case TypeKindTag.BigIntLit:
      case TypeKindTag.BoolLit:
        return null;
      default:
        return Method.Unknown;
    }
  } else {
    return null;
  }
}

/** The method for the type `"get"`. Nothing for `` `get` ``. */
function stringLiteral(ty: TypeNode): Method | null {
  const kind = ty.kind();
  if (kind.kind === TypeKindTag.StringLit) {
    const name = kind.value;
    if (!ty.isParenthesized() && !startsWithText(ty.text(), "`")) return methodFromNameIgnoringCase(name.bytes());
  }
  return null;
}
