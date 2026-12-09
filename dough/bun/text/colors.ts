"use dough";
// From bun_core/output.rs and bun_output_tags
import { asciiLower, getenv, TextBuilder } from "dough";
import { isatty } from "node:tty";

export const RESET = "\x1b[0m";
const TAGS = "r b d i u red green yellow blue magenta cyan white".split(" ");
const CODES = "0 1 2 3 4 31 32 33 34 35 36 37".split(" ");

/** Puts escape sequences, or nothing, in the place of `<red>` and the like. */
export function pretty(format: string, hasColors: boolean): string {
  const out = new TextBuilder();
  let done = 0;
  for (let open = format.indexOf("<"); open >= 0; open = format.indexOf("<", open + 1)) {
    const close = format.indexOf(">", open);
    const tag = close < 0 ? -1 : TAGS.indexOf(format.slice(open + 1, close));
    if (tag < 0) continue;
    out.addPart(format, done, open);
    if (hasColors) out.add("\x1b[" + CODES[tag] + "m");
    done = close + 1;
  }
  out.addPart(format, done, format.length);
  return out.finish();
}

export function isSet(name: string): boolean {
  const v = getenv(name);
  return v !== undefined && !["", "0", "false", "no", "off"].includes(asciiLower(v) ?? v);
}

function isForced(): boolean {
  const v = getenv("FORCE_COLOR");
  return v !== undefined && (v === "" || isSet("FORCE_COLOR"));
}

const known: int[] = [-1, -1, -1];

export function hasColors(fd: 1 | 2): boolean {
  if (known[fd] < 0) known[fd] = isForced() || (!isSet("NO_COLOR") && isatty(fd)) ? 1 : 0;
  return known[fd] === 1;
}

export function isAgent(): boolean {
  const agent = getenv("AGENT");
  return agent !== undefined ? agent === "1" : isSet("CLAUDECODE") || isSet("REPL_ID");
}

export function isGithubAction(): boolean {
  return isSet("GITHUB_ACTIONS") && !isAgent();
}
