"use dough";
// Matches the parts of a URL against those of a URLPattern. For what tools/from-rust/exact makes.
import { offsetOf } from "dough";
import { seek } from "../../engine/builtins/regexp-exec.ts";
import * as E from "../../engine/index.ts";
import { realm } from "../../engine/index.ts";
import { parseUrl } from "../url/url.ts";
import { catching, slotOf } from "./script.ts";
import type { Any } from "./script.ts";
import { percentDecoded } from "./texts.ts";

/** Parts are in the order in which they are matched, in which the path comes before the port. */
const SLOTS = [0, 1, 2, 3, 5, 4, 6, 7];
const ANYTHING = "^(.*)$";
const parts = ["", "", "", "", "", "", "", ""];
/** Two for each group, and where those of each part end */
const places: i32[] = [];
const ends: u32[] = [0, 0, 0, 0, 0, 0, 0, 0];

let anything: E.JSObject | null = null;
E.asCache(() => void (anything = null));

export function patternOfAnything(): Any {
  return (anything ??= E.newRegExp(E.patternOf(ANYTHING, "v")));
}

export function setPart(kind: usize, text: string): void {
  parts[kind] = text;
}

export function partAt(kind: usize): Any {
  return parts[kind];
}

/** Whether it is a URL */
export function setPartsOfUrl(text: string): boolean {
  const url = parseUrl(text, null);
  if (url === null) return false;
  const { username, password } = url;
  parts[0] = url.protocol.slice(0, -1);
  parts[1] = username === "" ? "" : percentDecoded(username);
  parts[2] = password === "" ? "" : percentDecoded(password);
  parts[3] = url.hostname;
  parts[4] = url.pathname;
  parts[5] = url.port;
  parts[6] = url.search.slice(1);
  parts[7] = url.hash.slice(1);
  return true;
}

function matchAll(wrapper: Any, isOfUrl: boolean, notes: boolean): boolean {
  places.length = 0;
  for (let kind = 0; kind < 8; kind++) {
    const it = slotOf(wrapper, SLOTS[kind]);
    if (!(it instanceof E.RegExpObject)) return false;
    const text = parts[kind];
    const isOneLine = text === "" || (isOfUrl && kind !== 1 && kind !== 2);
    if (isOneLine && it.pattern.source === ANYTHING) {
      if (notes) places.push(0, text.length);
    } else {
      if (seek(it.pattern, text, 0) < 0) return false;
      for (let i = 2; notes && i < 2 * it.pattern.groups; i++)
        places.push(E.registers[i] === E.UNSET ? -1 : (E.registers[i] - offsetOf(text)) | 0);
    }
    ends[kind] = places.length;
  }
  return true;
}

/** If it `notes` where the groups are, `groupsOfPart` can be asked. */
export function partsMatch(wrapper: Any, isOfUrl: boolean, notes: boolean): boolean {
  return catching(false, () => matchAll(wrapper, isOfUrl, notes));
}

/** Groups whose name is empty are numbered. */
export function groupsOfPart(kind: usize, count: usize, nameAt: (i: usize) => string): Any {
  const text = parts[kind];
  const groups = new E.PlainObject(realm.objectShape, count);
  let numbered = 0;
  for (let at = kind === 0 ? 0 : ends[kind - 1], i = 0; at < ends[kind]; at += 2, i++) {
    const name = i < count ? nameAt(i) : "";
    const [start, end] = [places[at], places[at + 1]];
    const value = start < 0 ? undefined : text.slice(start, end < start ? text.length : end);
    groups.create(name === "" && i < count ? numbered++ : E.keyOfString(name), value);
  }
  return groups;
}
