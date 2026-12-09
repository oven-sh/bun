"use on demand";
"use among threads";
import { u64 } from "dough";
import { ALL_RULES } from "./rules.ts";
import { listens } from "../rule-set.ts";

export const RULES_LISTENS: Lasting<Lasting<u64[]>[]> = listens(ALL_RULES);
