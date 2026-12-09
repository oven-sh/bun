"use on demand";
"use among threads";
import { INFOS } from "./data.ts";
import type { Info } from "./index.ts";

export const INFOS_AT_HAND: Inline<Lasting<Info[]>, 387> = INFOS.slice();
