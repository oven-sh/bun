"use dough";
import { TOML as typed } from "node:bun/toml";
import { format } from "./bun-holders.ts";

export const TOML = format(text => typed.parse(text), true);
