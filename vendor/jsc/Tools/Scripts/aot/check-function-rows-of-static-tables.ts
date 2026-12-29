#!/usr/bin/env bun
// check-function-rows-of-static-tables.ts [--expected <file>] [<directory of sources> ..]
//
// Fails when the rows of the engine's static tables whose value is a function are not the rows that
// function-rows-of-static-tables-expected.txt lists (or the file of --expected). Reads the sources of
// Source/JavaScriptCore of this checkout, or of the directories that are given. A second, no build.
//
// A static table stands in a source between "@begin <name>" and "@end", and create_hash_table makes <source>.lut.h of
// it. A row whose value is a function (the attribute Function, with a native function or JSBuiltin for the value) is a
// member that its holder does not have when it is made: the first read adds it (reifyStaticProperty() in
// runtime/Lookup.h). A member that finishCreation() makes is there from the start. A program can tell the two apart:
// the key of a row is listed in front of the keys that finishCreation() made, and behind them, in the order of the
// first reads, once every row of the holder is added. And the ahead-of-time compiler takes each read and each call of
// a row for its first read (isAddedAtFirstRead in aot/builtins/generator/collect-static-tables.ts).
//
// Upstream moves members from finishCreation() into the tables: WebKit/WebKit@fe29e6680e moved 40 of them, and section
// A17 of JSTests/BUN-TEST-DIFFERENCES.md says what this fork does about those. Neither the build nor a test of
// upstream fails when the next one moves. This does, and it names the row.
//
// A row is known by the name of its table and its key, in whichever source the table stands.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
let expectedFile = join(import.meta.dirname, "function-rows-of-static-tables-expected.txt");
const directories: string[] = [];
const args = process.argv.slice(2);
for (let index = 0; index < args.length; ++index) {
  if (args[index] === "--expected" && index + 1 < args.length) expectedFile = resolve(args[++index]);
  else if (args[index].startsWith("--")) {
    console.log("check-function-rows-of-static-tables.ts [--expected <file>] [<directory of sources> ..]");
    process.exit(2);
  } else directories.push(resolve(args[index]));
}
if (!directories.length) directories.push(join(root, "Source/JavaScriptCore"));
// A path inside this checkout is shown from its root.
const shown = (path: string) => (relative(root, path).startsWith("..") ? path : relative(root, path));

// The rows whose value is a function, by <table>.<key>.
const functionRows = new Map<string, { place: string; value: string }>();
const failures: string[] = [];
let tables = 0;
let rows = 0;

// The grammar is that of create_hash_table, which reads a whole source line by line.
function readTablesOf(file: string, text: string) {
  let table: string | null = null;
  text.split("\n").forEach((unstripped, index) => {
    const line = unstripped.trim();
    // A line that starts with '#' is a comment, or the #if or #endif around rows that only some builds have. Such a row
    // is a row here.
    if (!line || line.startsWith("#")) return;
    if (table === null) {
      const begin = /^@begin\s*([:\w]+)\s*\d*$/.exec(line);
      if (begin) {
        table = begin[1];
        ++tables;
      }
      return;
    }
    if (line === "@end") {
      table = null;
      return;
    }
    const place = `${shown(file)}:${index + 1}`;
    const row = /^(\S+)\s*(\S+)\s*([\w|]*)\s*(\w*)\s*(\w*)$/.exec(line);
    if (!row) {
      failures.push(`${place}: this line of ${table} is no row as create_hash_table reads one.`);
      return;
    }
    ++rows;
    const [, key, value, attributes] = row;
    if (!attributes.includes("Function") && value !== "JSBuiltin") return;
    const name = `${table}.${key}`;
    const earlier = functionRows.get(name);
    if (earlier) failures.push(`${place}: ${name} is the row at ${earlier.place} too. A row is known by its table and its key here.`);
    else functionRows.set(name, { place, value });
  });
  if (table !== null) failures.push(`${shown(file)}: the table ${table} has no @end.`);
}

for (const directory of directories) {
  for (const name of (readdirSync(directory, { recursive: true }) as string[]).sort()) {
    if (!/\.(?:cpp|h|mm)$/.test(name)) continue;
    const file = join(directory, name);
    const text = readFileSync(file, "utf8");
    if (text.includes("@begin")) readTablesOf(file, text);
  }
}

// One name a line. '#' starts a comment.
const expected = new Map<string, number>();
readFileSync(expectedFile, "utf8")
  .split("\n")
  .forEach((line, index) => {
    const name = line.split("#")[0].trim();
    if (!name) return;
    if (expected.has(name)) failures.push(`${shown(expectedFile)}:${index + 1}: ${name} is listed twice.`);
    expected.set(name, index + 1);
  });

// With no row at all, every listed name would be reported as gone, and the list is not what is wrong then.
if (!functionRows.size) {
  console.log(`No row whose value is a function was found in ${directories.map(shown).join(", ")}: ${tables} tables, ${rows} rows.`);
  console.log("Look at how the built-ins declare their static tables now. This reads them as create_hash_table did.");
  process.exit(1);
}

const notListed = [...functionRows].filter(([name]) => !expected.has(name));
const gone = [...expected].filter(([name]) => !functionRows.has(name));
for (const [name, { place, value }] of notListed) {
  failures.push(`${place}: ${name} is a row whose value is a function (${value}), and ${shown(expectedFile)} does not list it.`);
}
for (const [name, line] of gone) failures.push(`${shown(expectedFile)}:${line}: ${name} is listed, and no table has this row.`);

for (const failure of failures) console.log(failure);
if (notListed.length) {
  console.log(`
A row is added to its holder at its first read. Until every row of the holder is added, its key is listed in front of
the keys that finishCreation() makes, and the ahead-of-time compiler takes every read and every call of the member for
the first read. For a row that the list does not have there are two ways out:
  1. Make the member with its holder: a line in finishCreation(), and no row. Where finishCreation() made the member
     on the fork's main, upstream has moved it into the table, and the line goes back where it was. Add the member to
     section A17 of JSTests/BUN-TEST-DIFFERENCES.md, which names the members that this fork makes that way and says
     why, and to the lists of JSTests/stress/bun-built-in-methods-are-made-with-their-holder.js.
  2. Accept the row: add its name to ${shown(expectedFile)}.`);
}
if (gone.length) {
  console.log(`
A name that is listed and is no row: finishCreation() makes the member now, or the member is gone, or its table has
another name. Take the name off the list.`);
}
console.log(
  `static tables: ${tables} tables, ${rows} rows, ${functionRows.size} with a function for their value: ` +
    `${notListed.length} not listed, ${gone.length} listed and no row`,
);
process.exit(failures.length ? 1 : 0);
