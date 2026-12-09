"use on demand";
"use among threads";
import { Buf, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isSame, isText, upper } from "../../../../rust/bytes.ts";
import { holdsFor, isSomeAnd, orderOf } from "../../../../rust/core.ts";
import { Vec, mappedList, pinned } from "../../../../rust/vec.ts";
import { ch, u64, wrapU64 } from "dough";
import { ES_SYNTAX_DATA_FEATURES_AT_HAND } from "../../../ahead.ts";
import { isRegexpWordByte } from "../../../bun-core/string/immutable.ts";
import {
  REGEXP_D_FLAG,
  REGEXP_LOOKBEHIND_ASSERTIONS,
  REGEXP_NAMED_CAPTURE_GROUPS,
  REGEXP_S_FLAG,
  REGEXP_UNICODE_PROPERTY_ESCAPES,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2019,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2020,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2021,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2022,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2023,
  REGEXP_U_FLAG,
  REGEXP_V_FLAG,
  REGEXP_Y_FLAG,
  esFeatureMembers,
  esFeatureNames,
} from "./es-syntax-data.ts";
import { Range } from "./semver.ts";
import type { Member, Part } from "./table.ts";
import { mentionBit } from "../../../sema/hir.ts";

const FLAGS: [usize, usize, usize, usize, usize] = [REGEXP_D_FLAG, REGEXP_S_FLAG, REGEXP_U_FLAG, REGEXP_V_FLAG, REGEXP_Y_FLAG];
const HAS_REGEXP_TABLE: Lasting<usize[]> = [FLAGS[0], FLAGS[1], FLAGS[2], FLAGS[3], FLAGS[4]];

/** An eslint-plugin-es-x rule. Every field is a `Part` of the `EsFeature` table. */
export class Feature implements Value {
  constructor(
    readonly name: Part,
    readonly supported: Part,
    readonly strictMode: Part,
    readonly aliases: Part,
    readonly globals: Part,
    readonly prototype: Part,
  ) {}

  static new(given: [Part, Part, Part], given2: [Part, Part, Part]): Feature {
    const [name, supported, strictMode] = given;
    const [aliases, globals, prototype] = given2;
    return new Feature(name, supported, strictMode, aliases, globals, prototype);
  }

  /** The rule's name without `no-`. */
  getName(): string {
    return this.name.text(esFeatureNames);
  }

  /** The Node.js versions that support it, if any do. */
  getSupported(): string | null {
    "use inline";
    const result = this.supported.text(esFeatureNames);
    return result !== "" ? result : null;
  }

  /** `supported` as a range. */
  supportedRange(): string {
    return this.getSupported() ?? "<0";
  }

  /** The versions that also support it outside strict mode, if that's a smaller range. */
  getStrictMode(): string | null {
    "use inline";
    const result = this.strictMode.text(esFeatureNames);
    return result !== "" ? result : null;
  }

  /** The global variables and properties that make up the feature. */
  getGlobals(): Lasting<Member[]> {
    return this.globals.members(esFeatureMembers);
  }

  /** The classes whose methods make up the feature, with those methods as their members. */
  getPrototype(): Lasting<Member[]> {
    return this.prototype.members(esFeatureMembers);
  }

  /**
   * True if the entry `ignored` of the `ignores` option refers to this feature: by the rule's name, the feature's
   * name, its camel-case form or an alias.
   */
  isCalled(ignored: Bytes): boolean {
    const name = bytesNear(this.getName());
    const all = this.aliases.members(esFeatureMembers);
    const holds = isSame(ignored, name) || isSomeAnd(stripPrefix(ignored, "no-"), stripPrefix2 => isSame(stripPrefix2, name));
    return (
      holds ||
      holdsFor(pinned(camelCase(name)), buffer => isSame(ignored, buffer.bytes())) ||
      all.some(x => isText(ignored, x.getName(esFeatureNames)))
    );
  }
}

/** `name.replace(/-(\w)/g, (_, first) => first.toUpperCase())` */
function camelCase(name: Bytes): Buf {
  const camel = pinned(new Buf(name.length));
  let rest = name;
  for (;;) {
    const left = rest;
    if (left.length > 0) rest = cut(left, 1);
    if (left.length === 0) break;
    const byte = left[0];
    const left2 = rest;
    let first: u8 | null;
    if (left2.length > 0 && byte === ch("-") && isRegexpWordByte(left2[0])) {
      rest = cut(left2, 1);
      first = left2[0];
    } else {
      first = null;
    }
    if (first !== null) camel.push(upper(first));
    else camel.push(byte);
  }
  return camel.moved();
}

const PATTERNS: Lasting<usize[]> = [
  REGEXP_LOOKBEHIND_ASSERTIONS,
  REGEXP_NAMED_CAPTURE_GROUPS,
  REGEXP_UNICODE_PROPERTY_ESCAPES,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2019,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2020,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2021,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2022,
  REGEXP_UNICODE_PROPERTY_ESCAPES_2023,
];

/** The features that are reported. */
export class Active implements Value {
  constructor(
    readonly version: Range,
    /** One bit per entry of `FEATURES`. */
    readonly bits: Inline<Lasting<u64[]>, 4>,
    /** Each method with its feature and its class. A feature's methods are contiguous. */
    readonly methods: Inline<Pinned<Vec<[string, usize, string]>>>,
    /** Each distinct method name with its `mentionBit`. */
    readonly methodNames: Inline<Pinned<Vec<[string, u32]>>>,
    /**
     * The features that are global variables or their properties. For each variable, the `mentionBit` of its name
     * and of its properties' names.
     */
    readonly globals: Inline<Pinned<Vec<[usize, Pinned<Vec<[u32, Pinned<Vec<u32>>]>>]>>>,
  ) {}

  moved(): Active {
    return new Active(this.version, this.bits.slice(), this.methods.moved(), this.methodNames.moved(), this.globals.moved());
  }

  static new(version: Range, ignores: Lasting<Bytes[]>): Active {
    const active = pinned(
      new Active(
        version,
        /* bits */ [0n, 0n, 0n, 0n],
        /* methods */ new Vec<[string, usize, string]>(),
        /* methodNames */ new Vec<[string, u32]>(),
        /* globals */ new Vec<[usize, Pinned<Vec<[u32, Pinned<Vec<u32>>]>>]>(),
      ),
    );
    for (let index = 0; index < 199; index++) {
      const feature = ES_SYNTAX_DATA_FEATURES_AT_HAND[index];
      const isIgnored = ignores.some(x => feature.isCalled(x));
      const everywhere = feature.getStrictMode() ?? feature.supportedRange();
      const everywhere2 = Range.parse(bytesNear(everywhere));
      if (isIgnored || (everywhere2 !== null && active.version.isSubsetOf(everywhere2))) continue;
      active.bits[Math.trunc(index / 64)] |= wrapU64(1n << u64(index % 64));
      if (feature.getGlobals().length !== 0) {
        const all = feature.getGlobals();
        const vec = pinned(new Vec<[u32, Pinned<Vec<u32>>]>());
        vec.reserve(all.length);
        for (const item of all) {
          const bit = mentionBit(bytesNear(item.getName(esFeatureNames)));
          vec.push([
            bit,
            mappedList<Member, u32>(item.members(esFeatureMembers), item => mentionBit(bytesNear(item.getName(esFeatureNames)))),
          ]);
        }
        active.globals.push([index, vec]);
      }
      for (const class_ of feature.getPrototype()) {
        for (const esFeatureMember of class_.members(esFeatureMembers)) {
          active.methods.push([esFeatureMember.getName(esFeatureNames), index, class_.getName(esFeatureNames)]);
        }
      }
    }
    const all = active.methods.all();
    for (const [method] of all) {
      if (!active.methodNames.all().some(x => x[0] === method)) {
        const bit = mentionBit(bytesNear(method));
        active.methodNames.push([method, bit]);
      }
    }
    return active.moved();
  }

  has(this: Pinned<Active>, feature: usize): boolean {
    "use inline";
    const at = Math.trunc(feature / 64);
    return at < 4 && (this.bits[at] & wrapU64(1n << u64(feature % 64))) !== 0n;
  }

  hasAny(this: Pinned<Active>): boolean {
    return this.bits.some(x => x !== 0n);
  }

  /**
   * The feature whose rule has the listeners that report `feature`. The rules about regular expression patterns
   * share the first one's listeners.
   */
  listensFor(this: Pinned<Active>, feature: usize): usize {
    if (!(
      feature === PATTERNS[0] ||
      feature === PATTERNS[1] ||
      feature === PATTERNS[2] ||
      feature === PATTERNS[3] ||
      feature === PATTERNS[4] ||
      feature === PATTERNS[5] ||
      feature === PATTERNS[6] ||
      feature === PATTERNS[7]
    ))
      return feature;
    let best: usize | null = null;
    let top: usize | null = null;
    for (const item of PATTERNS) {
      if (!this.has(item)) continue;
      if (top === null || orderOf(item, top) < 0) {
        best = item;
        top = item;
      }
    }
    return best ?? feature;
  }

  /** True if an active feature is about regular expression patterns. */
  hasRegexpPattern(this: Pinned<Active>): boolean {
    return PATTERNS.some(x => this.has(x));
  }

  /** True if an active feature is about regular expressions. */
  hasRegexp(this: Pinned<Active>): boolean {
    return this.hasRegexpPattern() || HAS_REGEXP_TABLE.some(x => this.has(x));
  }
}
