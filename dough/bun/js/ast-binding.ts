import { fixedOf } from "dough";
import type { SymbolRef } from "./base/ref.ts";
import { Property, PropertyKind } from "./ast-g.ts";
import { PropertyFlag, locDefault } from "./ast.ts";
import type { Loc } from "./ast.ts";
import { EArray, EObject, ESpread } from "./ast-e.ts";
import { Expr, ExprTag } from "./ast-expr.ts";
import { bindingDataDefault } from "./ast-b.ts";
import type { BindingData } from "./ast-b.ts";
import { MetadataKind } from "./ast-ts.ts";
import { P } from "./parser-p.ts";
import { NO_EXPRS } from "./tables.ts";

export class Binding implements Value {
  constructor(
    readonly loc: Loc,
    readonly data: BindingData,
  ) {}

  static initial(): Binding {
    return new Binding(locDefault(), bindingDataDefault());
  }

  static toExprP(binding: Binding, ctx: P, wrapIdentifier: (a: P, b: Loc, c: SymbolRef) => Expr): Expr {
    const { loc, data } = binding;
    switch (data.kind) {
      case BindingTag.BMissing:
        return new Expr(loc, { kind: ExprTag.EMissing });
      case BindingTag.BIdentifier: {
        const b = data.value;
        return wrapIdentifier(ctx, loc, b.ref);
      }
      case BindingTag.BArray: {
        const b = data.value;
        const b2 = b;
        const items = b2.getItems();
        const len = items.length;
        const exprs: Expr[] = [];
        let i: usize = 0;
        while (i < len) {
          const item = items[i];
          const expr = Binding.toExprP(item.binding, ctx, wrapIdentifier);
          const converted =
            b2.hasSpread && i === len - 1
              ? new Expr(expr.loc, { kind: ExprTag.ESpread, value: new ESpread(expr) })
              : item.defaultValue !== null
                ? Expr.assign(expr, item.defaultValue)
                : expr;
          exprs.push(converted);
          i++;
        }
        return new Expr(loc, { kind: ExprTag.EArray, value: new EArray(fixedOf(exprs), -1, b2.isSingleLine, false, false, -1) });
      }
      case BindingTag.BObject: {
        const b = data.value;
        const b2 = b;
        const propsIn = b2.getProperties();
        const properties: Property[] = [];
        for (const item of propsIn)
          properties.push(
            new Property(
              item.defaultValue,
              (item.flags & (1 << PropertyFlag.IsSpread)) !== 0 ? PropertyKind.Spread : PropertyKind.Normal,
              item.flags,
              null,
              NO_EXPRS,
              item.key,
              Binding.toExprP(item.value, ctx, wrapIdentifier),
              { kind: MetadataKind.MNone },
            ),
          );
        return new Expr(loc, {
          kind: ExprTag.EObject,
          value: new EObject(fixedOf(properties), -1, b2.isSingleLine, false, false, b2.closeBraceLoc),
        });
      }
    }
  }

  copy(): Binding {
    return new Binding(this.loc, this.data);
  }
}

export const enum BindingTag {
  BIdentifier,
  BArray,
  BObject,
  BMissing,
}
