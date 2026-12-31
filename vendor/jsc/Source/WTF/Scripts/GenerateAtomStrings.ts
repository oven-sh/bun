// Copyright (c) 2026 Apple Inc. All rights reserved.
// Copyright (C) 2026 Anthropic PBC.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.

// Generates WTF::AtomStrings, the process-wide static atoms, from AtomStrings.yaml.
//
// Each YAML list entry is either a plain string, or a mapping with "string", an optional "name" (required when the
// string is not a valid C++ identifier), and optional "aliases", a list of extra names for the same atom. The accessor
// is the name (default: the string) followed by "Atom". The 256 single Latin-1 characters are always generated; an
// entry with a one-character string names that character's atom.

import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const SINGLE_CHARACTER_COUNT = 256;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED_NAMES = ["singleCharacter", "null", "empty"];

interface Entry {
  string: string;
  name: string | undefined;
  aliases: string[];
  /** Set by validateAndIndex(). */
  index: number;
  line: number;
}

function failWith(message: string): never {
  console.error(`GenerateAtomStrings.ts: error: ${message}`);
  process.exit(1);
}

// GenerateAtomStrings.rb reads the nodes of Psych.parse_file(): a scalar is its text as it is written, whatever it
// looks like (`- true` is the string "true", and `- 1.0` is "1.0"), and every node has a line. Bun.YAML.parse() gives
// values (true, and 1) and no lines. So the nodes are read here, and then checked against Bun.YAML.parse().
// This reads the YAML that AtomStrings.yaml is written in, which is less than Psych reads:
//
//   - NODE          an entry
//   - NODE: NODE    an entry that is a mapping, and its first key
//     NODE: NODE    another key of that mapping, in the column of the first
//     - NODE        an item of the list that is the value of the key above it, which has nothing after its colon
//
// where NODE is on one line: nothing, a plain scalar, a quoted scalar, or a list of those in brackets. A line may end
// in a comment. Anything else is an error, and never another result than that of GenerateAtomStrings.rb.
const LAYOUT = `GenerateAtomStrings.ts reads only the YAML that AtomStrings.yaml is written in: "- string", or "- string: string" with "name: name" and "aliases: [name, name]" on the lines below it`;

interface Scalar {
  type: "scalar";
  value: string;
  plain: boolean;
  line: number;
}

interface Sequence {
  type: "sequence";
  children: YAMLNode[];
  line: number;
}

interface Mapping {
  type: "mapping";
  /** Keys and values in turn, as in Psych. */
  children: YAMLNode[];
  line: number;
}

type YAMLNode = Scalar | Sequence | Mapping;

function parseYAML(text: string, input: string): unknown {
  try {
    return Bun.YAML.parse(text);
  } catch (error) {
    failWith(`${input}: ${error}`);
  }
}

function unreadable({ input, number, position }: Line): never {
  failWith(`${input}:${number}: cannot read column ${position + 1}. ${LAYOUT}`);
}

class Line {
  readonly text: string;
  readonly input: string;
  readonly number: number;
  position: number;

  constructor(text: string, input: string, number: number) {
    this.text = text;
    this.input = input;
    this.number = number;
    this.position = text.search(/[^ ]/);
  }

  skipSpaces(): void {
    while (this.text[this.position] === " ") ++this.position;
  }

  /** Skips the colon that makes a key of the node before it, if there is one. */
  skipColon(): boolean {
    this.skipSpaces();
    const next = this.text[this.position + 1];
    if (this.text[this.position] !== ":" || (next !== undefined && next !== " ")) return false;
    ++this.position;
    this.skipSpaces();
    return true;
  }

  /** Nothing but a comment may be left. */
  end(): void {
    this.skipSpaces();
    const { text, position } = this;
    if (position < text.length && (text[position] !== "#" || text[position - 1] !== " ")) unreadable(this);
  }

  node(inFlow = false): YAMLNode {
    const { text, number: line } = this;
    const start = this.position;
    const first = text[start];
    if (first === "[") {
      const children: YAMLNode[] = [];
      ++this.position;
      for (this.skipSpaces(); text[this.position] !== "]"; this.skipSpaces()) {
        children.push(this.node(true));
        this.skipSpaces();
        if (text[this.position] === ",") ++this.position;
        else if (text[this.position] !== "]") unreadable(this);
      }
      ++this.position;
      return { type: "sequence", children, line };
    }
    if (first === '"' || first === "'") {
      const quoted = (first === '"' ? /^"(?:[^"\\]|\\.)*"/ : /^'(?:[^']|'')*'/).exec(text.slice(start))?.[0] ?? unreadable(this);
      this.position += quoted.length;
      // What a backslash stands for is left to Bun.
      const value = first === '"' ? parseYAML(quoted, this.input) : quoted.slice(1, -1).replaceAll("''", "'");
      if (typeof value !== "string") unreadable(this);
      return { type: "scalar", value, plain: false, line };
    }
    if (!inFlow && (first === undefined || first === "#")) return { type: "scalar", value: "", plain: true, line };

    // What does not start a plain scalar. In front of a blank, "-" starts an entry of a list and "?" a key.
    const isBeforeBlank = start + 1 >= text.length || text[start + 1] === " " || text[start + 1] === "\t";
    if (first === undefined || "\t,[]{}#&*!|>%@`".includes(first)) unreadable(this);
    if ((first === "-" && isBeforeBlank) || ((first === "?" || first === ":") && (inFlow || isBeforeBlank))) unreadable(this);
    let end = start + 1;
    for (; end < text.length; ++end) {
      const character = text[end]!;
      const next = text[end + 1];
      if (character === ":" && (next === undefined || next === " ")) break;
      if (character === "#" && (text[end - 1] === " " || text[end - 1] === "\t")) break;
      if (inFlow && ",[]{}".includes(character)) break;
      // Where libyaml ends a key as well, or fails.
      if (character === ":" && (inFlow || next === "\t")) {
        this.position = end;
        unreadable(this);
      }
    }
    const value = text.slice(start, end).replace(/[ \t]+$/, "");
    this.position = start + value.length;
    return { type: "scalar", value, plain: true, line };
  }
}

/** Whether `value` is what Bun.YAML.parse() makes of `node`. */
function agrees(node: YAMLNode, value: unknown): boolean {
  if (node.type === "sequence") {
    const { children } = node;
    return Array.isArray(value) && value.length === children.length && children.every((child, index) => agrees(child, value[index]));
  }
  if (node.type === "mapping") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const object = value as Record<string, unknown>;
    // Of equal keys, Bun has the last. A key that is no scalar is not compared.
    const valuesByKey = new Map<string | YAMLNode, YAMLNode>();
    for (let index = 0; index < node.children.length; index += 2) {
      const key = node.children[index]!;
      valuesByKey.set(key.type === "scalar" ? key.value : key, node.children[index + 1]!);
    }
    if (Object.keys(object).length !== valuesByKey.size) return false;
    for (const [key, child] of valuesByKey) {
      if (typeof key === "string" && !(Object.hasOwn(object, key) && agrees(child, object[key]))) return false;
    }
    return true;
  }
  if (typeof value === "string") return value === node.value;
  // A plain scalar that YAML 1.2 takes for null, a boolean or a number. None of those has another character.
  return node.plain && /^[\w.+~-]*$/.test(node.value) && Bun.deepEquals(Bun.YAML.parse(`- ${node.value}`), [value]);
}

/** The root of Psych.parse_file(), or nothing when that is no sequence. */
function parseFile(input: string): Sequence | undefined {
  if (Bun.semver.order(Bun.version, "1.4.0") < 0) failWith(`This needs bun 1.4 or later. ${process.execPath} is ${Bun.version}.`);
  const text = readFileSync(input, "utf8");
  // What YAML 1.1 rejects, and what it takes for a line break where Bun does not.
  const unprintable = text.search(/[^\t\n\r\x20-\x7e\xa0-\u2027\u202a-\ud7ff\ue000-\ufefe\uff00-\ufffc\u{10000}-\u{10ffff}]/u);
  if (unprintable >= 0) {
    const lineNumber = text.slice(0, unprintable).split(/\r\n|\r|\n/).length;
    const codePoint = text.codePointAt(unprintable)!.toString(16).toUpperCase().padStart(4, "0");
    failWith(`${input}:${lineNumber}: cannot read U+${codePoint}. ${LAYOUT}`);
  }
  const values = parseYAML(text, input);
  if (!Array.isArray(values)) return undefined;

  const root: Sequence = { type: "sequence", children: [], line: 1 };
  // The entry that is being read, if it is a mapping, and the column of its keys.
  let mapping: Mapping | undefined;
  let column = 0;
  // The value of its last key, if that is a list of "- item" lines, and their indentation.
  let items: Sequence | undefined;
  let itemIndentation = 0;
  const lines = text.split(/\r\n|\r|\n/);
  for (let index = 0; index < lines.length; ++index) {
    if (/^ *(?:#.*)?$/.test(lines[index]!)) continue;
    const line = new Line(lines[index]!, input, index + 1);
    const indentation = line.position;
    const isItem = /^-(?: |$)/.test(line.text.slice(indentation));
    if (isItem) ++line.position;
    line.skipSpaces();
    const start = line.position;
    const node = line.node();
    const value = line.skipColon() ? line.node() : undefined;
    line.end();

    if (isItem && indentation === 0) {
      mapping = value && { type: "mapping", children: [node, value], line: line.number };
      column = start;
      items = undefined;
      root.children.push(mapping ?? node);
    } else if (isItem) {
      if (!mapping || indentation < column || value) unreadable(line);
      if (!items) {
        const last = mapping.children.at(-1)!;
        if (last.type !== "scalar" || !last.plain || last.value !== "") unreadable(line);
        items = { type: "sequence", children: [], line: line.number };
        itemIndentation = indentation;
        mapping.children[mapping.children.length - 1] = items;
      }
      if (indentation !== itemIndentation) unreadable(line);
      items.children.push(node);
    } else {
      if (!mapping || indentation !== column || !value) unreadable(line);
      mapping.children.push(node, value);
      items = undefined;
    }
  }

  if (!agrees(root, values)) {
    const misread = root.children.find((node, index) => !agrees(node, values[index]));
    failWith(`${input}:${misread?.line ?? lines.length}: Bun.YAML.parse() does not read what is read here. ${LAYOUT}`);
  }
  return root;
}

function scalarValue(node: YAMLNode, input: string, what: string): string {
  if (node.type !== "scalar") failWith(`${input}:${node.line}: ${what} must be a scalar`);
  return node.value;
}

function parseEntries(input: string): Entry[] {
  const root = parseFile(input);
  if (!root) failWith(`${input}: top level must be a list`);

  return root.children.map(node => {
    const { line } = node;
    if (node.type === "scalar") return { string: node.value, name: undefined, aliases: [], index: -1, line };
    if (node.type !== "mapping") failWith(`${input}:${line}: entry must be a string or a mapping`);
    const fields: { string?: string; name?: string; aliases?: string[] } = {};
    for (let index = 0; index < node.children.length; index += 2) {
      const key = scalarValue(node.children[index]!, input, "key");
      const value = node.children[index + 1]!;
      if (key !== "string" && key !== "name" && key !== "aliases") failWith(`${input}:${line}: unknown key "${key}"`);
      if (key in fields) failWith(`${input}:${line}: duplicate key "${key}"`);
      if (key === "aliases") {
        if (value.type !== "sequence") failWith(`${input}:${line}: "aliases" must be a list`);
        fields[key] = value.children.map(child => scalarValue(child, input, "alias"));
      } else {
        fields[key] = scalarValue(value, input, `"${key}"`);
      }
    }
    if (fields.string === undefined) failWith(`${input}:${line}: mapping entry needs "string"`);
    return { string: fields.string, name: fields.name, aliases: fields.aliases ?? [], index: -1, line };
  });
}

function validateAndIndex(entries: Entry[], input: string): number {
  const strings = new Map<string, Entry>();
  const names = new Map<string, Entry>();
  let nextIndex = SINGLE_CHARACTER_COUNT;
  for (const entry of entries) {
    const where = `${input}:${entry.line}`;
    if (entry.string === "") failWith(`${where}: empty string; use emptyAtom()`);
    for (const character of entry.string) {
      if (character.codePointAt(0)! > 0xff) failWith(`${where}: "${entry.string}" has a character above U+00FF`);
    }
    if (entry.name === undefined) {
      if (!IDENTIFIER.test(entry.string)) failWith(`${where}: "${entry.string}" is not a C++ identifier; give it a "name"`);
      entry.name = entry.string;
    }
    const first = strings.get(entry.string);
    if (first) failWith(`${where}: duplicate string "${entry.string}" (first at line ${first.line})`);
    strings.set(entry.string, entry);
    for (const name of [entry.name, ...entry.aliases]) {
      if (!IDENTIFIER.test(name)) failWith(`${where}: name "${name}" is not a C++ identifier`);
      if (RESERVED_NAMES.includes(name)) failWith(`${where}: name "${name}" is reserved`);
      const firstNamed = names.get(name);
      if (firstNamed) failWith(`${where}: duplicate name "${name}" (first at line ${firstNamed.line})`);
      names.set(name, entry);
    }

    if (entry.string.length === 1) entry.index = entry.string.charCodeAt(0);
    else entry.index = nextIndex++;
  }
  return nextIndex;
}

function cppLiteral(codes: number[]): string {
  const escaped = codes.map(code => {
    if (code === 0x22) return '\\"';
    if (code === 0x5c) return "\\\\";
    if (code >= 0x20 && code < 0x7f) return String.fromCharCode(code);
    return `\\${code.toString(8).padStart(3, "0")}`;
  });
  return `"${escaped.join("")}"`;
}

const LICENSE = `\
/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS \`\`AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

// Generated by GenerateAtomStrings.ts from AtomStrings.yaml. Do not edit.
`;

function namesOf(entry: Entry): string[] {
  return [entry.name!, ...entry.aliases];
}

function writeHeader(path: string, entries: Entry[], count: number): void {
  const out = [
    LICENSE,
    "#pragma once",
    "",
    "#include <array>",
    "#include <wtf/text/AtomString.h>",
    "",
    "#define WTF_FOR_EACH_STATIC_ATOM_STRING(macro) \\",
    ...entries.flatMap(entry => namesOf(entry).map(name => `    macro(${name}) \\`)),
    "",
    "",
    "namespace WTF::AtomStrings {",
    "",
    `inline constexpr unsigned singleCharacterCount = ${SINGLE_CHARACTER_COUNT};`,
    `inline constexpr unsigned count = ${count};`,
    "",
    "struct Storage {",
    "    std::array<StaticAtomString, count> atoms;",
    "};",
    "",
    "inline const AtomString& singleCharacterAtom(Latin1Character character)",
    "{",
    "    SUPPRESS_MEMORY_UNSAFE_CAST return *reinterpret_cast<const AtomString*>(&data.atoms[character]);",
    "}",
    "",
  ];
  for (const entry of entries) {
    for (const name of namesOf(entry)) {
      out.push(
        `inline const AtomString& ${name}Atom() { SUPPRESS_MEMORY_UNSAFE_CAST return *reinterpret_cast<const AtomString*>(&std::get<${entry.index}>(data.atoms)); }`,
      );
    }
  }
  out.push("", "} // namespace WTF::AtomStrings");
  writeFileSync(path, out.join("\n") + "\n");
}

function writeData(path: string, entries: Entry[], count: number): void {
  const literals = new Array<string>(count);
  for (let code = 0; code < SINGLE_CHARACTER_COUNT; ++code) literals[code] = cppLiteral([code]);
  for (const { index, string } of entries) {
    if (index >= SINGLE_CHARACTER_COUNT) literals[index] = cppLiteral(Array.from(string, character => character.codePointAt(0)!));
  }

  const out = [
    LICENSE,
    "#pragma once",
    "",
    "namespace WTF::AtomStrings {",
    "",
    "static constinit std::array<StringImpl::StaticStringImpl, count> impls { {",
    ...literals.map(literal => `    StringImpl::StaticStringImpl(${literal}, StringImpl::StringAtom),`),
    "} };",
    "",
    "constinit const Storage data { { {",
    ...Array.from({ length: count }, (_, index) => `    &impls[${index}],`),
    "} } };",
    "",
    "} // namespace WTF::AtomStrings",
  ];
  writeFileSync(path, out.join("\n") + "\n");
}

const { values: options } = parseArgs({
  allowPositionals: true,
  options: { input: { type: "string" }, header: { type: "string" }, data: { type: "string" } },
});
const input = options.input ?? failWith("missing --input");
const header = options.header ?? failWith("missing --header");
const data = options.data ?? failWith("missing --data");

const entries = parseEntries(input);
const count = validateAndIndex(entries, input);
writeHeader(header, entries, count);
writeData(data, entries, count);
