import { fixedOf } from "dough";
import { bytesOf } from "../rust/bytes.ts";
import { NO_REF } from "./base/ref.ts";
import { Stmt, StmtTag } from "./ast-stmt.ts";
import { SymbolKind } from "./ast-symbol.ts";
import { SExpr } from "./ast-s.ts";
import { newSym } from "./lower-decorators.ts";
import { Fn, FnBody, Property, PropertyKind } from "./ast-g.ts";
import { ENUM_SET_FUNCTION_NONE, PropertyFlag } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { CallKind, CallUnwrap, ECall, EFunction, ESpread, eIdentifierInit } from "./ast-e.ts";
import { EString } from "./ast-e-2.ts";
import { Expr } from "./ast-expr.ts";
import { ARGUMENTS_STR } from "./parser-parser.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { newExprECall, newExprEFunction, newExprEIdentifier, newExprESpread, newExprEString, newExprESuper } from "./parser-p-3.ts";
import { NoOptionalChain } from "./ast-nodes.ts";
import { NO_ARGS, NO_EXPRS } from "./tables.ts";

const BYTES_CONSTRUCTOR = bytesOf("constructor");

export function effectStmts(p: P, effects: Expr[], loc: Loc): Stmt[] {
  const stmts: Stmt[] = [];
  for (const effect of effects) stmts.push(new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(effect, false) }));
  return stmts;
}

/** `constructor() { super(...arguments); effects }` */
export function newConstructor(p: P, isDerived: boolean, effects: Expr[], loc: Loc): Property {
  const stmts: Stmt[] = [];
  if (isDerived) {
    const arguments_ = newSym(p, SymbolKind.Unbound, ARGUMENTS_STR);
    const arguments2 = newExprEIdentifier(p, eIdentifierInit(arguments_), loc);
    const spread = newExprESpread(p, new ESpread(arguments2), loc);
    const target = newExprESuper(p, loc);
    const call = newExprECall(
      p,
      new ECall(target, fixedOf([spread]), NoOptionalChain.None, CallKind.AsPrinted, -1, CallUnwrap.Never, false),
      loc,
    );
    stmts.push(new Stmt(loc, { kind: StmtTag.SExpr, value: new SExpr(call, false) }));
  }
  const items = effectStmts(p, effects, loc);
  for (const x of items) stmts.push(x);
  const func = new Fn(null, -1, NO_ARGS, new FnBody(loc, fixedOf(stmts)), NO_REF, ENUM_SET_FUNCTION_NONE, { kind: MetadataKind.MNone });
  return new Property(
    null,
    PropertyKind.Normal,
    1 << PropertyFlag.IsMethod,
    null,
    NO_EXPRS,
    newExprEString(p, EString.fromStatic(BYTES_CONSTRUCTOR), loc),
    newExprEFunction(p, new EFunction(func), loc),
    { kind: MetadataKind.MNone },
  );
}
