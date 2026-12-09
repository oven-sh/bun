"use on demand";
"use among threads";
import { orderOf } from "../../../../rust/core.ts";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { beginOnce, endOnce } from "../../../../rust/threads.ts";
import { Vec, isSameList, only, orderOfAll, pinned, searchBy, vecCopied } from "../../../../rust/vec.ts";
import { addressOfElement, letters } from "dough";
import type { Configured, RulesRule } from "../../js-plugin/rules.ts";
import type { GlobalsFromOptions } from "../../language.ts";
import type { ResolvedConfig } from "../resolved.ts";
import { type Json, jsonClone, jsonEq, jsonGet } from "../../../sema/json.ts";
import { RwLock } from "../../../threading/index.ts";

export class LintCache implements Value {
  constructor(
    /** Keyed by the indices of the merged objects. Sorted. */
    readonly resolved: Pinned<RwLock<Pinned<Vec<[Lasting<u32[]>, Lasting<(Pinned<ResolvedConfig> | null)[]>]>>>>,
    /** The configured JavaScript plugin rules, keyed by the options as written. */
    readonly jsRules: Pinned<RwLock<Pinned<Vec<[Lasting<Json[]>, Pinned<Configured>]>>>>,
    /** Indexed by a rule's index in the registry: the options known to pass its schema. */
    readonly valid: Pinned<RwLock<Pinned<Vec<Pinned<Vec<Lasting<Json[]>>>>>>>,
    /** Keyed by `$env` and `globals` in `languageOptions`. */
    readonly globals: Pinned<RwLock<Pinned<Vec<[Json | null, Json | null, GlobalsFromOptions]>>>>,
  ) {}

  static default(): LintCache {
    return new LintCache(
      RwLock.new<Pinned<Vec<[Lasting<u32[]>, Lasting<(Pinned<ResolvedConfig> | null)[]>]>>>(
        new Vec<[Lasting<u32[]>, Lasting<(Pinned<ResolvedConfig> | null)[]>]>(),
      ),
      /* jsRules */ RwLock.new<Pinned<Vec<[Lasting<Json[]>, Pinned<Configured>]>>>(new Vec<[Lasting<Json[]>, Pinned<Configured>]>()),
      /* valid */ RwLock.new<Pinned<Vec<Pinned<Vec<Lasting<Json[]>>>>>>(new Vec<Pinned<Vec<Lasting<Json[]>>>>()),
      RwLock.new<Pinned<Vec<[Json | null, Json | null, GlobalsFromOptions]>>>(new Vec<[Json | null, Json | null, GlobalsFromOptions]>()),
    );
  }

  withResolved(indices: Lasting<u32[]>, make: () => Pinned<ResolvedConfig>): Pinned<ResolvedConfig> {
    const all = this.resolved.read();
    let allLives = true;
    let resolvedConfigs: Lasting<(Pinned<ResolvedConfig> | null)[]> | null;
    try {
      const search = searchBy(all.value.all(), it => orderOfAll(it[0], indices, (x, y) => orderOf(x, y)));
      const result = search instanceof ThrownUsize ? null : search;
      resolvedConfigs = result !== null ? all.value.room[result][1] : null;
    } finally {
      if (allLives) all.drop();
    }
    let slot: Lasting<(Pinned<ResolvedConfig> | null)[]>;
    if (resolvedConfigs !== null) {
      slot = resolvedConfigs;
    } else {
      const write = this.resolved.write();
      try {
        const search = searchBy(write.value.all(), it => orderOfAll(it[0], indices, (x, y) => orderOf(x, y)));
        if (!(search instanceof ThrownUsize)) {
          slot = write.value.room[search as usize][1];
        } else {
          const at = search.error;
          const slot2: Lasting<(Pinned<ResolvedConfig> | null)[]> = only(null);
          const list = pinned(vecCopied(indices));
          write.value.insert(at, [list.all(), slot2]);
          slot = slot2;
        }
      } finally {
        write.drop2();
      }
    }
    // Not under the lock, because `make` takes the other locks. A thread that wants the same entry waits for it.
    if (slot[0] === null) {
      const turn = beginOnce(addressOfElement(slot, 0));
      try {
        if (slot[0] === null) {
          slot[0] = null;
          slot[0] = make();
        }
      } finally {
        endOnce(turn);
      }
    }
    return slot[0]!;
  }

  /** Returns `GlobalsFromOptions.new` for `languageOptions`, which is what `make` computes. */
  withGlobals(languageOptions: Json, make: () => GlobalsFromOptions): GlobalsFromOptions {
    const key = jsonGet(languageOptions, letters("$env"));
    const key2 = jsonGet(languageOptions, letters("globals"));
    const known = this.globals.read();
    let knownLives = true;
    try {
      const all = known.value.all();
      let found: [Json | null, Json | null, GlobalsFromOptions] | null = null;
      for (const item of all) {
        const [json, json2] = item;
        if (
          (json === null || key === null ? json === null && key === null : jsonEq(json, key)) &&
          (json2 === null || key2 === null ? json2 === null && key2 === null : jsonEq(json2, key2))
        ) {
          found = item;
          break;
        }
      }
      if (found !== null) return found[2].clone();
      knownLives = false;
      known.drop();
      const made = make();
      const entry = key !== null ? jsonClone(key) : null;
      const entry2 = key2 !== null ? jsonClone(key2) : null;
      const madeEntry = made.clone();
      const write = this.globals.write();
      try {
        write.value.push([entry, entry2, madeEntry]);
      } finally {
        write.drop2();
      }
      return made;
    } finally {
      if (knownLives) known.drop();
    }
  }

  /** True if `options` are [known](Cache::set_valid) to pass the schema of the rule at `index` in the registry. */
  isValid(index: usize, options: Lasting<Json[]>): boolean {
    using valid = this.valid.read();
    return index < valid.value.length && valid.value.room[index].all().some(x => isSameList(x, options, (x, y) => jsonEq(x, y)));
  }

  setValid(index: usize, options: Lasting<Json[]>): void {
    const valid = this.valid.write();
    try {
      if (valid.value.length <= index) {
        const x = index + 1;
        const x2 = (): Pinned<Vec<Lasting<Json[]>>> => {
          return new Vec<Lasting<Json[]>>();
        };
        valid.value.resizeWith(x, x2);
      }
      valid.value.room[index].push(options);
      return;
    } finally {
      valid.drop2();
    }
  }

  jsRule(rule: Pinned<RulesRule>, options: Lasting<Json[]>, make: () => Pinned<Configured>): Pinned<Configured> {
    const rules = this.jsRules.write();
    try {
      const found: [Lasting<Json[]>, Pinned<Configured>] | null =
        rules.value.all().find(item => item[1].rule === rule && isSameList(item[0], options, (x, y) => jsonEq(x, y))) ?? null;
      if (found !== null) return found[1];
      const made = make();
      rules.value.push([options, made]);
      return made;
    } finally {
      rules.drop2();
    }
  }
}
