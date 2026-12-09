"use on demand";
"use among threads";
import { GLOBAL_OBJECT_NAMES } from "../unicorn.ts";
import { bitOfName } from "../../../model/lint/source.ts";

export const EFFECT_BIT: u32 = bitOfName("effect");

export const TIMER_NAME_TABLE: Lasting<string[]> = [
  GLOBAL_OBJECT_NAMES[0],
  GLOBAL_OBJECT_NAMES[1],
  GLOBAL_OBJECT_NAMES[2],
  GLOBAL_OBJECT_NAMES[3],
];
