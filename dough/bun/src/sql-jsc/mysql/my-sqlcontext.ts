"use on demand";
import { Optional } from "../../jsc/strong.ts";
import { bunVm } from "../../model/jsc/js-global-object.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { virtualMachineSqlState } from "../jsc.ts";

export class MySQLContext implements Value {
  constructor(
    readonly onQueryResolveFn: Inline<Pinned<Optional>>,
    readonly onQueryRejectFn: Inline<Pinned<Optional>>,
  ) {}

  moved(): MySQLContext {
    return new MySQLContext(this.onQueryResolveFn.moved(), this.onQueryRejectFn.moved());
  }

  static default(): Pinned<MySQLContext> {
    return MySQLContext.default2();
  }

  static default2(): Pinned<MySQLContext> {
    "use inline";
    return new MySQLContext(Optional.default2().moved(), Optional.default2().moved());
  }
}

export function init(onResolveQuery: JSValue, onRejectQuery: JSValue): void {
  "use inline";
  const ctx = virtualMachineSqlState(bunVm()).mysqlContext;
  ctx.onQueryResolveFn.set(onResolveQuery);
  ctx.onQueryRejectFn.set(onRejectQuery);
}
