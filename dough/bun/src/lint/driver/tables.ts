"use on demand";
"use among threads";
import type { Bytes } from "../../../rust/bytes.ts";
import { letters } from "dough";
import { RULES as ESLINT_RULES } from "../eslint/index.ts";
import { RULES as JEST_RULES } from "../jest/index.ts";
import { RULES as INDEX_TABLES_RULES } from "../json/index-tables.ts";
import { RULES as MARKDOWN_RULES } from "../markdown/index.ts";
import { RULES as PLUGINS_RULES } from "../plugins/index.ts";
import { RULES as REACT_RULES } from "../react/index.ts";
import type { RuleEntry } from "../runner.ts";
import { RULES as TYPESCRIPT_RULES } from "../typescript/index.ts";
import { RULES as UNICORN_RULES } from "../unicorn/index.ts";

export const IS_ROOT_TABLE: Lasting<Bytes[]> = [letters(".git"), letters(".jj")];
export const NEW_TABLE: Lasting<Bytes[]> = [letters("dependencies"), letters("devDependencies")];

export const REGISTRY_TABLE: Lasting<Lasting<RuleEntry[]>[]> = [
  ESLINT_RULES,
  TYPESCRIPT_RULES,
  PLUGINS_RULES,
  UNICORN_RULES,
  REACT_RULES,
  JEST_RULES,
  INDEX_TABLES_RULES,
  MARKDOWN_RULES,
];
