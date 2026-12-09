"use dough";
import { Glob as typed } from "node:bun/glob";
import { maker } from "./bun-holders.ts";

export const Glob = maker("Glob", 1, a => new typed(a), x => x instanceof typed, {});
