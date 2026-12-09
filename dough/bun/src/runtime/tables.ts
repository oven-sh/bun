"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { letters } from "dough";

export const BAKE_PAGES_TABLE: Lasting<Bytes[]> = [letters("node_modules"), letters(".git")];
