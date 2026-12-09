"use on demand";
"use among threads";
import { u64 } from "dough";
import { rulesLISTENS } from "../ahead.ts";
import { listensToKinds } from "./rule-set.ts";

/** For each of `On.KINDS`, the rules that select one of its rows. */
export const LISTENS_TO_KINDS_RulesRules: Lasting<Lasting<u64[]>[]> = listensToKinds(rulesLISTENS());
