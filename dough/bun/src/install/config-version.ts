"use on demand";
"use among threads";
import { u64 } from "dough";
import { DataKind, type Expr } from "../ast/expr.ts";

export const enum ConfigVersion {
  V0,
  V1,
}

export const CONFIG_VERSION_CURRENT: ConfigVersion = ConfigVersion.V1;

export function configVersionFromExpr(expr: Expr): ConfigVersion | null {
  const data = expr.data;
  if (data.kind !== DataKind.ENumber) return null;
  const eNumber = data.value;
  if (eNumber === 0) return ConfigVersion.V0;
  if (eNumber === 1) return ConfigVersion.V1;
  if (Math.trunc(+eNumber) !== eNumber) return null;
  if (eNumber > (CONFIG_VERSION_CURRENT as number)) return CONFIG_VERSION_CURRENT;
  return null;
}

export function configVersionFromInt(int_: u64): ConfigVersion | null {
  "use inline";
  if (int_ === 0n) return ConfigVersion.V0;
  if (int_ === 1n) return ConfigVersion.V1;
  if (int_ > u64(CONFIG_VERSION_CURRENT)) return CONFIG_VERSION_CURRENT;
  return null;
}
