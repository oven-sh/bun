"use on demand";
"use among threads";
import { u64 } from "dough";
import { bunAotNewStatistics, bunAotStatistic } from "./linked.ts";
import type { StatisticId } from "../../codegen/aot-schema-interface.ts";
import type { DynAny_3 } from "../../model/core/any.ts";

export function statisticsDefault(): DynAny_3 {
  return bunAotNewStatistics();
}

export function statisticsGet(self: DynAny_3, id: StatisticId): u64 {
  return bunAotStatistic(self, id);
}
