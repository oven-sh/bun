"use dough";
// What the first look at the files of a program has found out, for the next run
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { give, outline, probe } from "../compiler/outline.ts";
import { Syntax, Text } from "../compiler/text.ts";
import { digest, digestOf, Embedded, embeddedText, isGlance, Source } from "./index.ts";

const SHORTEST = 2048;
const MOST = 1 << 24;
/** A text of that length has one for itself, which all programs find. The others share one. */
const WORTH_A_FILE = 32768;

/** By text: the helpers for JSX that it uses, and the outline. */
function byText(all: string): Map<string, string> {
  const lines = all.split("\n");
  const found = new Map<string, string>();
  for (let i = 1; i + 1 < lines.length; i += 2) found.set(lines[i], lines[i + 1]);
  return found;
}

let embedded: Map<string, string> | null = null;
let recalled: Map<string, string> | null = null;
const used = new Set<string>();
const fresh = new Map<string, Text>();

let directory = "";

function textOf(path: string): string {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  } catch {
    return "";
  }
}

function fileFor(key: string): string {
  return directory + "/outline." + digest(key + probe());
}

/** From now on, new ones are kept. */
export function recallOutlines(path: string): void {
  unread = path;
  directory = path.slice(0, path.lastIndexOf("/"));
}

let unread: string | null = null;

function readOutlines(path: string): void {
  const all = textOf(path);
  recalled = byText(all !== "" && all.startsWith(probe() + "\n") ? all : "");
  unread = null;
}

/** Before it is parsed. */
export function giveOutline(source: Source, text: Text): void {
  embedded ??= byText(embeddedText(Embedded.Outlines) ?? "");
  if (text.length < SHORTEST || (text.syntax & Syntax.Metadata) !== 0) return;
  if (unread !== null) readOutlines(unread);
  if (recalled === null && embedded.size === 0) return;
  const { isClassic, isDevelopment, factory, fragment, importSource } = text.jsx;
  const key = [digestOf(source), text.syntax, isClassic, isDevelopment, digest(factory + " " + fragment + " " + importSource)].join();
  const known = recalled?.get(key) ?? embedded.get(key) ?? (directory !== "" && text.length >= WORTH_A_FILE ? textOf(fileFor(key)) : "");
  if (known === "") return recalled === null || !(source.isOnRecord || isGlance) ? undefined : void fresh.set(key, text);
  used.add(key);
  text.jsx.used = (known.charCodeAt(0) - 48) & 255;
  give(known, 1, text);
}

function spelled(text: Text): string {
  const made = text.isChecked ? outline(text) : null;
  return made === null ? "" : String.fromCharCode(48 + text.jsx.used) + made;
}

function linesOfNew(): string[] {
  const lines = [probe()];
  for (const [key, made] of [...fresh].map(([key, text]) => [key, spelled(text)])) if (made !== "") lines.push(key, made);
  return lines;
}

export const newOutlines = (): string => linesOfNew().join("\n");

export function allOutlines(): string {
  if (unread !== null) readOutlines(unread);
  const lines = linesOfNew();
  let size = 0;
  for (const [key, known] of recalled!) if (used.has(key) || (size += known.length) < MOST) lines.push(key, known);
  return lines.join("\n");
}

export function writeOutlines(path: string, unique: () => string): void {
  const write = (text: string, to: string): void => {
    if (text === "") return;
    const scratch = unique();
    writeFileSync(scratch, text);
    renameSync(scratch, to);
  };
  let short = 0;
  for (const [key, text] of [...fresh]) {
    if (text.length < WORTH_A_FILE) {
      short += text.isChecked ? text.length : 0;
      continue;
    }
    write(spelled(text), fileFor(key));
    fresh.delete(key);
  }
  if (short >= WORTH_A_FILE) write(allOutlines(), path);
}
