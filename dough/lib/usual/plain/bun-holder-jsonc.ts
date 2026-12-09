"use dough";
import { JSONC as typed } from "node:bun/jsonc";
import { format } from "./bun-holders.ts";

export const JSONC = format(text => typed.parse(text), false);
