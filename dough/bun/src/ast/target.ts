"use on demand";
import { type Bytes, isText } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { letters } from "dough";

const TARGET_MAIN_FIELD_NAMES: [string, string, string, string] = ["browser", "module", "main", "jsnext:main"];

const BROWSER_TABLE: Lasting<string[]> = [
  TARGET_MAIN_FIELD_NAMES[0],
  TARGET_MAIN_FIELD_NAMES[1],
  TARGET_MAIN_FIELD_NAMES[3],
  TARGET_MAIN_FIELD_NAMES[2],
];

const BUN_TABLE: Lasting<string[]> = [TARGET_MAIN_FIELD_NAMES[1], TARGET_MAIN_FIELD_NAMES[2], TARGET_MAIN_FIELD_NAMES[3]];
const DEFAULT_CONDITIONS_TABLE: Lasting<Bytes[]> = [letters("browser"), letters("module")];
const DEFAULT_CONDITIONS_BUN_ETC: Lasting<Bytes[]> = [letters("bun"), letters("node")];
const DEFAULT_CONDITIONS_MACRO_ETC: Lasting<Bytes[]> = [letters("macro"), letters("bun"), letters("node")];
const NODE_TABLE: Lasting<string[]> = [TARGET_MAIN_FIELD_NAMES[2], TARGET_MAIN_FIELD_NAMES[1]];

export function targetFmt(self: Target, f: Formatter): true | null {
  "use inline";
  const x = "Browser Bun BunMacro Node ServerComponentsSsr";
  let x2: usize;
  switch (self) {
    case Target.Browser:
      x2 = 0;
      break;
    case Target.Bun:
      x2 = 8;
      break;
    case Target.BunMacro:
      x2 = 12;
      break;
    case Target.Node:
      x2 = 21;
      break;
    default:
      x2 = 26;
      break;
  }
  f.add(x.slice(x2).split(" ")[0]);
  return true;
}

/** Defaults to `Browser`; keep `Default` so resolver can field-default it. */
export const enum Target {
  Browser,
  Bun,
  BunMacro,
  Node,
  /**
   * The separate SSR graph when server-components bundling is configured
   * with `ServerComponents.separateSsrGraph`. Resolves like `Target.Bun`.
   */
  ServerComponentsSsr,
}

export function targetIsServerSide(self: Target): boolean {
  "use inline";
  if (self === Target.BunMacro || self === Target.Node || self === Target.Bun || self === Target.ServerComponentsSsr) return true;
  return false;
}

export function targetIsBun(self: Target): boolean {
  "use inline";
  if (self === Target.BunMacro || self === Target.Bun || self === Target.ServerComponentsSsr) return true;
  return false;
}

export function targetIsNode(self: Target): boolean {
  "use inline";
  if (self === Target.Node) return true;
  return false;
}

/** What `[target]` expands to in `--entry-naming` and friends. */
export function targetNamingPlaceholder(self: Target): Bytes {
  "use inline";
  switch (self) {
    case Target.Browser:
      return letters("browser");
    case Target.Bun:
      return letters("bun");
    case Target.Node:
      return letters("node");
    case Target.BunMacro:
      return letters("macro");
    default:
      return letters("ssr");
  }
}

export function targetProcessBrowserDefineValue(self: Target): string | null {
  "use inline";
  if (self === Target.Browser) return "true";
  return "false";
}

export function targetDefaultMainFields(self: Target): Lasting<string[]> {
  "use inline";
  switch (self) {
    case Target.Node:
      return NODE;
    case Target.Browser:
      return BROWSER;
    default:
      return BUN;
  }
}

const NODE: Lasting<string[]> = NODE_TABLE;
const BROWSER: Lasting<string[]> = BROWSER_TABLE;
const BUN: Lasting<string[]> = BUN_TABLE;

export function targetDefaultConditions(self: Target): Lasting<Bytes[]> {
  "use inline";
  // Callers (`ESMConditions.init`) take byte slices, so surface
  // bytes directly rather than `&str`.
  switch (self) {
    case Target.Node:
      return [letters("node")];
    case Target.Browser:
      return DEFAULT_CONDITIONS_TABLE;
    case Target.Bun:
    case Target.ServerComponentsSsr:
      return DEFAULT_CONDITIONS_BUN_ETC;
    default:
      return DEFAULT_CONDITIONS_MACRO_ETC;
  }
}

const VALUES_TARGET_MAP: [Target, Target, Target, Target, Target] = [
  Target.Browser,
  Target.Bun,
  Target.BunMacro,
  Target.BunMacro,
  Target.Node,
];

export function targetmapGet(key: Bytes): Target | null {
  const all: Lasting<Target[]> = [
    VALUES_TARGET_MAP[0],
    VALUES_TARGET_MAP[1],
    VALUES_TARGET_MAP[2],
    VALUES_TARGET_MAP[3],
    VALUES_TARGET_MAP[4],
  ];
  const at = targetmapKeyIndex(key);
  return at < 5 ? all[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function targetmapKeyIndex(key: Bytes): u32 {
  "use inline";
  switch (key.length) {
    case 3:
      if (isText(key, "bun")) return 1;
      return 0xffffffff;
    case 4:
      if (isText(key, "node")) return 4;
      return 0xffffffff;
    case 5:
      if (isText(key, "macro")) return 3;
      return 0xffffffff;
    case 7:
      if (isText(key, "browser")) return 0;
      return 0xffffffff;
    case 9:
      if (isText(key, "bun_macro")) return 2;
      return 0xffffffff;
    default:
      return 0xffffffff;
  }
}
