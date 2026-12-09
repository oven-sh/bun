"use dough";
// Additions for packages, which any program can borrow
import { existsSync, linkSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { digest } from "./index.ts";

const MODULES = "/node_modules/";
/** Of the work in packages. */
const SHARE_OF_NOTE = 0.05;
const MOST_LENDERS = 3;
const MOST_BORROWED = 8;

export function isInPackage(path: string): boolean {
  return path.includes(MODULES);
}

function packageOf(path: string): string {
  const from = path.lastIndexOf(MODULES) + MODULES.length;
  return path.slice(0, path.indexOf("/", path[from] === "@" ? path.indexOf("/", from) + 1 : from));
}

/** By file of a package that has been loaded: the one that the program itself has asked for. */
const entrances = new Map<string, string>();
const importers = new Map<string, string>();

export function noteImport(from: string, to: string): void {
  if (!importers.has(to)) importers.set(to, from);
}

/** All that has code. */
export const loaded = new Set<string>();

const files = new Set<string>();

/** Whether it is for the first time */
export function noteLoaded(path: string, file: string): boolean {
  if (files.has(file)) return false;
  files.add(file);
  loaded.add(path);
  if (isInPackage(path)) entrances.set(path, entrances.get(importers.get(path) ?? "") ?? path);
  return true;
}

export function linesIn(path: string): string[] {
  return existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
}

function replace(path: string, lines: string[], scratch: string): void {
  writeFileSync(scratch, lines.join("\n"));
  renameSync(scratch, path);
}

function entryFor(directory: string, file: string): string {
  return directory + "/for." + digest(file);
}

/** There is an entry for a file of a package of that name. */
function markFor(directory: string, name: string): string {
  return directory + "/of." + digest(name);
}

/** It takes many questions to find a package. */
export function lentAmong(directory: string, names: Set<string>): Set<string> {
  return new Set<string>([...names].filter(name => hasMark(directory, MODULES + name + "/")));
}

const marked = new Map<string, boolean>();

export function forgetMarks(): void {
  marked.clear();
}

function hasMark(directory: string, file: string): boolean {
  const within = packageOf(file), name = within.slice(within.lastIndexOf(MODULES) + MODULES.length);
  if (!marked.has(name)) marked.set(name, existsSync(markFor(directory, name)));
  return marked.get(name)!;
}

/** A name, and how much work has been reached by way of it. */
function weighed(lines: string[]): Map<string, number> {
  return new Map<string, number>(lines.map<[string, number]>(line => [line.slice(line.indexOf(" ") + 1), parseFloat(line)]));
}

function spelledOut(all: Map<string, number>): string[] {
  return [...all].map(([name, weight]) => Math.round(weight) + " " + name);
}

/** The one that has most to offer comes first. */
export function lendersFor(directory: string, files: string[]): string[] {
  const all = new Map<string, number>();
  for (const file of files.filter(each => hasMark(directory, each))) for (const [name, weight] of weighed(linesIn(entryFor(directory, file)))) all.set(name, (all.get(name) ?? 0) + weight);
  return [...all].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

/** What looks like the name of a package that is going to be loaded. */
export function packagesNamedIn(text: string): Set<string> {
  const names = new Set<string>();
  for (const before of ["require(", "import(", "from ", "import "]) {
    for (let at = text.indexOf(before); at >= 0; at = text.indexOf(before, at + 1)) {
      const from = at + before.length, quote = text.charAt(from), end = quote === '"' || quote === "'" ? text.indexOf(quote, from + 1) : -1;
      if (end > from + 1 && end < from + 216 && text[from + 1] !== "." && text[from + 1] !== "/") names.add(text.slice(from + 1, end));
    }
  }
  return names;
}

export function numbered(prefix: string): string[] {
  const all: string[] = [];
  while (existsSync(prefix + all.length)) all.push(prefix + all.length);
  return all;
}

/** In the names of what a program only needs while it runs */
export const SCRATCH = ".~";

/** How the name of the file ends that has the names of properties that a program has known */
export const NAMES = ".names";

/** Likewise of the mark of an addition for packages that has been made with less, which says where its files are listed */
export const SMALL = ".small";

/** Another run of the program may have been quicker. */
export function remove(path: string): void {
  try {
    unlinkSync(path);
  } catch {}
}

export function profilesOf(name: string): string[] {
  return [...numbered(name + ".borrowed"), ...numbered(name + ".trained"), ...numbered(name + ".profile")];
}

/** What has run as a copy has not been watched. */
export function borrowProfiles(from: string, name: string): void {
  for (const path of numbered(name + ".borrowed").reverse()) remove(path);
  profilesOf(from).slice(0, MOST_BORROWED).forEach((path, i) => linkSync(path, name + ".borrowed" + i));
}

/** The addition that is to get what has been seen. */
export class Library {
  readonly name: string;
  readonly files: string[];
  /** The files by which it is found. */
  private readonly doors: Map<string, number>;

  /** `work` is by file. */
  constructor(
    private readonly directory: string,
    private readonly lender: string,
    work: Map<string, number>,
  ) {
    const byEntrance = new Map<string, number>();
    let whole = 0;
    for (const [file, amount] of work) {
      const entrance = entrances.get(file);
      if (entrance === undefined) continue;
      byEntrance.set(entrance, (byEntrance.get(entrance) ?? 0) + amount);
      whole += amount;
    }
    const ofNote = [...byEntrance, ...work].filter(([file, amount]) => entrances.has(file) && amount >= whole * SHARE_OF_NOTE);
    const lent = lender === "" ? [] : linesIn(lender + ".list");
    const isMore = ofNote.some(([file]) => !lent.includes(file) && byEntrance.has(file));
    const used = new Set<string>([...entrances.keys()].map(packageOf));
    this.files = [...new Set<string>([...lent.filter(file => !isMore || used.has(packageOf(file))), ...entrances.keys()])];
    this.doors = new Map<string, number>([...weighed(lender === "" ? [] : linesIn(lender + ".for"))].filter(([file]) => this.files.includes(file)));
    for (const [file, amount] of ofNote) this.doors.set(file, Math.max(this.doors.get(file) ?? 0, amount));
    this.name = isMore ? directory + "/library." + digest([...this.doors.keys()].sort().join("\n")) : lender;
  }

  /** Those that are found by the same files. What is of note is not quite the same from one run to the next. */
  rivals(): string[] {
    return lendersFor(this.directory, [...this.doors.keys()]);
  }

  /** Where the files are listed. */
  enter(scratch: string): string {
    const { directory, lender, name } = this;
    if (lender !== "" && lender !== name) borrowProfiles(lender, name);
    const list = name + "." + digest(this.files.join("\n")) + ".list";
    for (const path of [list, name + ".list"]) replace(path, this.files, scratch);
    replace(name + ".for", spelledOut(this.doors), scratch);
    for (const [file, weight] of this.doors) {
      writeFileSync(markFor(directory, packageOf(file).slice(file.lastIndexOf(MODULES) + MODULES.length)), "");
      const others = [...weighed(linesIn(entryFor(directory, file)))].filter(([other]) => other !== name);
      replace(entryFor(directory, file), spelledOut(new Map<string, number>([[name, weight], ...others.slice(0, MOST_LENDERS - 1)])), scratch);
    }
    return list;
  }
}
