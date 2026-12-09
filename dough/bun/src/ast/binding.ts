"use on demand";
import { pinned, roomy } from "../../rust/vec.ts";
import { type B, BKind, type Identifier, bDefault } from "./b.ts";
import { EArray, EObject, Missing, Spread } from "./e.ts";
import { DataKind, Expr } from "./expr.ts";
import { Property as AstGProperty, PropertyKind } from "./g.ts";
import { type AstRef, LOC_EMPTY, type Loc, Property as AstProperty, locDefault } from "./index.ts";
import { storeRefAsPtr, storeRefGet } from "./nodes.ts";
import { MetadataKind } from "./ts.ts";
import { ownIntoDataStore } from "../common/traits.ts";

export class Binding implements Value {
  constructor(
    readonly loc: Loc,
    readonly data: B,
  ) {}

  static default(): Binding {
    "use inline";
    return new Binding(locDefault(), bDefault());
  }

  static alloc<U extends { allocIntoB(): B }>(t: U, loc: Loc): Binding {
    return new Binding(loc, t.allocIntoB());
  }

  static toExpr<C>(binding: Binding, ctx: C, wrapIdentifier: (a: C, b: Loc, c: AstRef) => Expr): Expr {
    const { loc, data: x } = binding;
    switch (x.kind) {
      case BKind.BMissing:
        return new Expr(loc, { kind: DataKind.EMissing, value: new Missing() });
      case BKind.BIdentifier:
        return wrapIdentifier(ctx, loc, storeRefAsPtr<Pinned<Identifier>>(x.value)!.ref);
      case BKind.BArray: {
        const b = storeRefGet(x.value);
        const items = b.getItems();
        const len = items.length;
        const exprs = pinned(roomy<Expr>(len));
        let i: usize = 0;
        while (i < len) {
          const item = items[i];
          const expr = Binding.toExpr(item.binding, ctx, wrapIdentifier);
          let converted: Expr;
          if (b.hasSpread && i === len - 1) {
            converted = Expr.init(pinned(new Spread(expr)), expr.loc, ownIntoDataStore);
          } else {
            const default_ = item.defaultValue;
            if (default_ !== null) converted = Expr.assign(expr, default_);
            else converted = expr;
          }
          exprs.push(converted);
          i++;
        }
        return Expr.init(
          new EArray(
            /* items */ exprs.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            b.isSingleLine,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            /* closeBracketLoc */ LOC_EMPTY,
          ),
          loc,
          ownIntoDataStore,
        );
      }
      case BKind.BObject: {
        const b = storeRefGet(x.value);
        const propsIn = b.getProperties();
        const properties = pinned(roomy<Pinned<AstGProperty>>(propsIn.length));
        for (const item of propsIn) {
          const { flags, key } = item;
          const kind = (item.flags & (1 << AstProperty.IsSpread)) !== 0 ? PropertyKind.Spread : PropertyKind.Normal;
          const value = Binding.toExpr(item.value, ctx, wrapIdentifier);
          const initializer = item.defaultValue;
          properties.push(
            new AstGProperty(initializer, kind, flags, /* classStaticBlock */ null, /* tsDecorators */ [], key, value, {
              kind: MetadataKind.MNone,
            }),
          );
        }
        return Expr.init(
          new EObject(
            properties.moved(),
            /* commaAfterSpread */ LOC_EMPTY,
            b.isSingleLine,
            /* isParenthesized */ false,
            /* wasOriginallyMacro */ false,
            b.closeBraceLoc,
          ),
          loc,
          ownIntoDataStore,
        );
      }
    }
  }
}

export const enum Tag {
  BIdentifier,
  BArray,
  BObject,
  BMissing,
}
