"use on demand";
import { Optional } from "../../jsc/strong.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineSqlState } from "../jsc.ts";

export class PostgresSQLContext implements Value {
  constructor(
    readonly onQueryResolveFn: Inline<Pinned<Optional>>,
    readonly onQueryRejectFn: Inline<Pinned<Optional>>,
    readonly arrayLiteralFn: Inline<Pinned<Optional>>,
  ) {}

  moved(): PostgresSQLContext {
    return new PostgresSQLContext(this.onQueryResolveFn.moved(), this.onQueryRejectFn.moved(), this.arrayLiteralFn.moved());
  }

  static default(): Pinned<PostgresSQLContext> {
    return PostgresSQLContext.default2();
  }

  static default2(): Pinned<PostgresSQLContext> {
    "use inline";
    return new PostgresSQLContext(Optional.default2().moved(), Optional.default2().moved(), Optional.default2().moved());
  }

  static init(onResolveQuery: JSValue, onRejectQuery: JSValue, arrayLiteral: JSValue): void {
    const ctx = virtualMachineSqlState(bunVm()).postgresqlContext;
    ctx.onQueryResolveFn.set(onResolveQuery);
    ctx.onQueryRejectFn.set(onRejectQuery);
    ctx.arrayLiteralFn.set(arrayLiteral);
  }
}
