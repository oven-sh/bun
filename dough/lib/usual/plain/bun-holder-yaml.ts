"use dough";
import { YAML as typed } from "node:bun/yaml";
import { format } from "./bun-holders.ts";

export const YAML = format(text => typed.parse(text), true);
