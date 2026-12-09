"use dough";
// What engine/host/carried.ts asks
import { held } from "../../engine/host/carried.ts";
import type { Held } from "../../engine/host/carried.ts";
import { afterDeed, beforeDeed, factsOfHeld, mayBeHeld, nameOfHeldData, nameOfWrittenFile, namesHeldIn, whatIsHeld } from "../src/all.ts";
import type { Bytes } from "./bytes.ts";
import { utf8 } from "./system.ts";
import { textOfUtf8 } from "./texts.ts";

const text = (bytes: Bytes | null): string | null => (bytes === null ? null : textOfUtf8(bytes));

held.mayBe = path => mayBeHeld(utf8(path));
held.kind = path => (whatIsHeld(utf8(path)) + 0) as Held;
held.data = path => text(nameOfHeldData(utf8(path)));
held.written = path => text(nameOfWrittenFile(utf8(path)));
held.names = (path, goesDown) => namesHeldIn(utf8(path), goesDown)?.all().map(textOfUtf8) ?? null;
held.before = (deed, path, other, how) => beforeDeed(deed.charCodeAt(0) & 255, utf8(path), utf8(other), how | 0);
held.after = (deed, path, other, how, result) => afterDeed(deed.charCodeAt(0) & 255, utf8(path), utf8(other), how | 0, result | 0);
held.facts = path => {
  const given = factsOfHeld(utf8(path))?.all(), facts = new BigInt64Array(32);
  given?.forEach((each, i) => void (facts[i] = each));
  return given === undefined ? null : facts;
};
