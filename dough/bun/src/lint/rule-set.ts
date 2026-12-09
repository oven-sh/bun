"use on demand";
"use among threads";
import { unreachable } from "../../rust/core.ts";
import { filled, madeTimes, pinned } from "../../rust/vec.ts";
import { ctz64, u64, wrapU64 } from "dough";
import { constStrEq } from "../bun-core/index.ts";
import { rulesMETAS } from "./driver/rules.ts";
import { copied24U64 } from "./members.ts";
import { Room24U64 } from "./records.ts";
import { type Meta, ON_KINDS, ON_ROWS, Plugin } from "./rule.ts";
import type { RuleEntry } from "./runner.ts";

const RULE_ON_KINDS_AT_HAND: Inline<Lasting<[usize, usize][]>, 6> = ON_KINDS.slice();

function filled24U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room24U64(new Array<u64>(24).fill(x))).all;
}

/** `rule_sets!` asserts that the rules fit. */
const RULE_BITS_WORDS: usize = 24;

export const RULE_BITS_EMPTY: Lasting<u64[]> = filled24U64(0n);

export function ruleBitsInsert(self: Lasting<u64[]>, rule: u16): void {
  "use inline";
  self[Math.trunc(rule / 64)] |= wrapU64(1n << u64(rule % 64));
}

export function ruleBitsHas(self: Lasting<u64[]>, rule: u16): boolean {
  "use inline";
  return (self[Math.trunc(rule / 64)] & wrapU64(1n << u64(rule % 64))) !== 0n;
}

export function ruleBitsIntersects(self: Lasting<u64[]>, other: Lasting<u64[]>): boolean {
  "use inline";
  let word: usize = 0;
  while (word < RULE_BITS_WORDS) {
    if ((self[word] & other[word]) !== 0n) return true;
    word++;
  }
  return false;
}

function ruleBitsOr(ruleBits: Lasting<u64[]>, other: Lasting<u64[]>): Lasting<u64[]> {
  "use inline";
  const self = copied24U64(ruleBits);
  let word: usize = 0;
  while (word < RULE_BITS_WORDS) {
    self[word] |= other[word];
    word++;
  }
  return copied24U64(self);
}

/**
 * The untyped rules whose check a typescript-eslint rule also does with types: the core rule it extends, and unicorn's
 * rule for the same code. A problem is only reported once. With an `.oxlintrc.json` and types for the file, where both
 * rules are on, the typed rule [claims](crate::context::Report::claims) each node it reports, and the other rule's
 * reports for that node [aren't shown](crate::context::Report::unless_claimed). Neither rule knows what the other
 * checks.
 */
export class Pairs implements Value {
  constructor(
    readonly withoutTypes: Inline<Lasting<u64[]>, 24>,
    /** For each of them, indexed by its number: the typed rule's number. */
    readonly typed: Lasting<u16[]>,
  ) {}

  moved(): Pairs {
    return new Pairs(this.withoutTypes.slice(), this.typed.slice());
  }

  static of(metas: Lasting<(Pinned<Meta> | null)[]>): Pairs {
    const pairs = pinned(new Pairs(RULE_BITS_EMPTY.slice(), filled(1536, 0xffff)));
    let typed: usize = 0;
    while (typed < metas.length) {
      const it = metas[typed];
      if (!(it !== null && it.requiresTypes && it.plugin === Plugin.TypeScript)) {
        typed++;
        continue;
      }
      const withTypes = it;
      let number: usize = 0;
      while (number < metas.length) {
        const it = metas[number];
        if (it !== null && !it.requiresTypes) {
          const name = it.withTypes;
          const base = withTypes.extendsBaseRule;
          const isPair =
            name !== null
              ? constStrEq(name, withTypes.name)
              : name === null && base !== null
                ? it.plugin === Plugin.Eslint && constStrEq(base, it.name)
                : false;
          if (isPair) {
            ruleBitsInsert(pairs.withoutTypes, number & 0xffff);
            pairs.typed[number] = typed & 0xffff;
          }
        }
        number++;
      }
      typed++;
    }
    return pairs.moved();
  }
}

export const RULE_SET_PAIRS_RulesRules: Pinned<Pairs> = pinned(Pairs.of(rulesMETAS()));

export function listensToKinds(rows: Lasting<Lasting<u64[]>[]>): Lasting<Lasting<u64[]>[]> {
  const all = madeTimes(6, (): Lasting<u64[]> => RULE_BITS_EMPTY.slice());
  let sort: usize = 0;
  while (sort < 6) {
    const item = RULE_ON_KINDS_AT_HAND[sort];
    let row: usize = item[0];
    const end = item[1];
    while (row < end) {
      all[sort] = ruleBitsOr(all[sort], rows[row]);
      row++;
    }
    sort++;
  }
  return all.map(x => x.slice());
}

/** For each row, the rules that select it. */
export function listens(rules: Lasting<RuleEntry[]>): Lasting<Lasting<u64[]>[]> {
  if (rules.length > NUMBERS) unreachable();
  const rows = madeTimes(ON_ROWS, (): Lasting<u64[]> => RULE_BITS_EMPTY.slice());
  for (let number = 0; number < rules.length; number++) {
    for (const [first, all] of rules[number].on.rows()) {
      for (let kinds = all; kinds !== 0n; kinds &= wrapU64(kinds - 1n)) ruleBitsInsert(rows[first + ctz64(kinds)], number & 0xffff);
    }
  }
  return rows.map(it => it.slice());
}

/** The number of possible rule numbers. */
export const NUMBERS: usize = 64 * RULE_BITS_WORDS;
