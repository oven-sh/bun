"use dough";
import { JSON5 as typed } from "node:bun/json5";
import { format } from "./bun-holders.ts";

export const JSON5 = format(text => typed.parse(text), true);
