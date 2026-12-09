"use on demand";
"use among threads";
import { u64 } from "dough";
import { LISTENS_TO_KINDS_RulesRules, RULES_LISTENS, RULE_SET_PAIRS_RulesRules } from "../../ahead.ts";
import { RULES as ESLINT_RULES } from "../eslint/index.ts";
import { RULES as JEST_RULES } from "../jest/index.ts";
import { LintJsonJsonAsLanguage } from "../json/index.ts";
import { RULES as JSON_RULES } from "../json/index-tables.ts";
import type { Language } from "../languages.ts";
import { RULES as MARKDOWN_RULES, MarkdownAsLanguage } from "../markdown/index.ts";
import { RULES as PLUGINS_RULES } from "../plugins/index.ts";
import { RULES as REACT_RULES } from "../react/index.ts";
import type { Meta } from "../rule.ts";
import type { Pairs } from "../rule-set.ts";
import type { RuleEntry, RuleInstance } from "../runner.ts";
import { RULES as TYPESCRIPT_RULES } from "../typescript/index.ts";
import { RULES as UNICORN_RULES } from "../unicorn/index.ts";
import type { Json } from "../../sema/json.ts";

export function rulesLISTENS(): Lasting<Lasting<u64[]>[]> {
  return RULES_LISTENS;
}

export function rulesLISTENSTOKINDS(): Lasting<Lasting<u64[]>[]> {
  return LISTENS_TO_KINDS_RulesRules;
}

export function rulesMETAS(): Lasting<(Pinned<Meta> | null)[]> {
  return RULES_METAS;
}

export function rulesPAIRS(): Pinned<Pairs> {
  return RULE_SET_PAIRS_RulesRules;
}

/** The languages other than JavaScript that `bun lint` parses itself. */
export const LANGUAGES: Lasting<Language[]> = [new LintJsonJsonAsLanguage(), new MarkdownAsLanguage()];

/** Indexed by the number of the rule. */
export const ALL_RULES: Lasting<RuleEntry[]> = [
  ...ESLINT_RULES,
  ...TYPESCRIPT_RULES,
  ...PLUGINS_RULES,
  ...UNICORN_RULES,
  ...REACT_RULES,
  ...JEST_RULES,
  ...JSON_RULES,
  ...MARKDOWN_RULES,
];

const RULES_METAS: Lasting<(Pinned<Meta> | null)[]> = ALL_RULES.map((it): Pinned<Meta> | null => it.meta);

export function rulesBuild(rule: u16, options: Lasting<Json[]>): RuleInstance | null {
  return rule < ALL_RULES.length ? ALL_RULES[rule].build(rule, options) : null;
}

export function rulesValidate(rule: u16, options: Lasting<Json[]>): void {
  if (rule < ALL_RULES.length) ALL_RULES[rule].validate?.(options);
}
