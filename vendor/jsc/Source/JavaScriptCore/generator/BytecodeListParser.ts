// Copyright (C) 2018-2021 Apple Inc. All rights reserved.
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

// DSL.rb evaluates bytecode/BytecodeList.rb. This reads it as data, and knows only the part of Ruby and of the DSL that the list uses.
// Anything else is an error, an unknown option too: it means that the .rb files have learnt something that has to be carried over.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MetadataFields } from "./Metadata.ts";
import type { OpcodeConfig } from "./Opcode.ts";
import { Section, type SectionConfig } from "./Section.ts";

type Readers<Options> = { [Key in keyof Options]-?: () => Options[Key] };

// A comment, `name`, `label:`, `label?:`, `Template[`, `:symbol`, a string without escapes or interpolation, `.*`, or one character.
const tokenPattern = /#[^\n]*|[A-Za-z_]\w*(?:\??:(?!:)|\[)?|:[A-Za-z_]\w*|"[^"\\#\n]*"|\.\*|[^ \t\r]/g;

/** Ruby cannot declare a type with a lower-case name in the list itself, so main.rb has those. */
function lowerCaseTypes(): string[] {
  const path = join(import.meta.dirname, "main.rb");
  const types = /^DSL::types \[[^\]]*/m.exec(readFileSync(path, "utf8").replace(/#.*/g, ""))?.[0].match(/(?<=[\s[,]:)\w+/g);
  if (!types) throw new Error(`${path} has no \`DSL::types [...]\``);
  return types;
}

export class BytecodeListParser {
  readonly #path: string;
  readonly #tokens: string[];
  #index = 0;

  readonly #types = new Set(lowerCaseTypes());
  readonly #templates = new Set<string>();

  readonly #sectionOptions: Readers<SectionConfig> = {
    emit_in_h_file: () => this.#boolean(),
    emit_in_structs_file: () => this.#boolean(),
    emit_in_asm_file: () => this.#boolean(),
    emit_opcode_id_string_values_in_h_file: () => this.#boolean(),
    macro_name_component: () => this.#symbol(),
    asm_prefix: () => this.#string(),
    op_prefix: () => this.#string(),
    preserve_order: () => this.#boolean(),
  };

  readonly #opcodeOptions: Readers<OpcodeConfig> = {
    extras: () => Object.fromEntries(this.#hash(key => (key === "asm_section" ? this.#symbol() : this.#fail(`unknown extra \`${key}\``)))),
    args: () => this.#hash(() => this.#type()),
    metadata: () => this.#metadataFields(),
    metadata_initializers: () => this.#hash(() => this.#symbol()),
    tmps: () => [...this.#hash(() => this.#type()).keys()],
    checkpoints: () => [...this.#hash(() => this.#expect("nil")).keys()],
  };

  constructor(text: string, path: string) {
    this.#path = path;
    this.#tokens = `${text}\n`.match(tokenPattern)!.filter(token => token[0] !== "#");
  }

  parse(): Section[] {
    const sections: Section[] = [];
    let section: Section | undefined;
    const currentSection = (statement: string) =>
      section ?? this.#fail(`\`${statement}\` can only be called in between \`begin_section\` and \`end_section\``);

    for (this.#skipNewlines(); this.#index < this.#tokens.length; this.#skipNewlines()) {
      if (this.#accept("op")) {
        currentSection("op").addOpcode(this.#symbol(), this.#options(this.#opcodeOptions));
      } else if (this.#accept("op_group")) {
        const current = currentSection("op_group");
        this.#symbol();
        this.#expect(",");
        this.#skipNewlines();
        const names = this.#symbols();
        if (this.#token() !== ",") this.#unexpected("the options of the group");
        const config = this.#options(this.#opcodeOptions);
        for (const name of names) current.addOpcode(name, config);
      } else if (this.#accept("begin_section")) {
        if (section) this.#fail("must call `end_section` before beginning a new section");
        const name = this.#symbol();
        if (name === "Wasm") this.#fail("the special cases that the .rb files have for the section `Wasm` are not ported");
        section = new Section(name, this.#options(this.#sectionOptions));
      } else if (this.#accept("end_section")) {
        const current = section ?? this.#fail("there is no section to end");
        const name = this.#symbol();
        if (name !== current.name) this.#fail(`current section's name is \`${current.name}\`, but end_section was called with \`${name}\``);
        current.end(message => this.#fail(message));
        sections.push(current);
        section = undefined;
      } else if (this.#accept("types")) {
        for (const name of this.#symbols()) if (/^[A-Z]/.test(name)) this.#types.add(name);
      } else if (this.#accept("templates")) {
        for (const name of this.#symbols()) this.#templates.add(name);
      } else {
        this.#unexpected("op, op_group, begin_section, end_section, types or templates");
      }
      this.#expect("\n");
    }
    if (section) this.#fail("must end last section");
    return sections;
  }

  #options<Options>(readers: Readers<Options>): Partial<Options> {
    const options: Partial<Options> = {};
    while (this.#accept(",")) {
      this.#skipNewlines();
      const label = this.#label();
      if (!Object.hasOwn(readers, label)) this.#fail(`unknown option \`${label}\``);
      if (label in options) this.#fail(`\`${label}\` is given twice`);
      const key = label as keyof Options;
      options[key] = readers[key]();
    }
    return options;
  }

  #metadataFields(): MetadataFields {
    return this.#hash(() => (this.#token() === "{" ? this.#metadataFields() : this.#type()));
  }

  #type(): string {
    let type = this.#token();
    if (type.endsWith("[") && this.#templates.has(type.slice(0, -1)))
      type = `${type.slice(0, -1)}<${this.#list(type, "]", () => this.#type()).join(",")}>`;
    else if (this.#types.has(type)) this.#index++;
    else this.#unexpected("a type that `types` or `templates` has declared (a lower-case one: `DSL::types` in generator/main.rb)");
    while (this.#accept(".*")) type += "*";
    return type;
  }

  #hash<Value>(readValue: (key: string) => Value): Map<string, Value> {
    const hash = new Map<string, Value>();
    this.#list("{", "}", () => {
      const key = this.#label();
      if (hash.has(key)) this.#fail(`\`${key}\` is given twice`);
      hash.set(key, readValue(key));
    });
    return hash;
  }

  #list<Item>(open: string, close: string, readItem: () => Item): Item[] {
    const items: Item[] = [];
    this.#expect(open);
    do {
      this.#skipNewlines();
      if (this.#token() === close) break;
      items.push(readItem());
    } while (this.#accept(","));
    this.#skipNewlines();
    this.#expect(close);
    return items;
  }

  #symbols(): string[] {
    return this.#list("[", "]", () => this.#symbol());
  }

  #symbol(): string {
    return this.#take(/^:./, "a symbol").slice(1);
  }

  #label(): string {
    const label = this.#take(/.:$/, "`name:`").slice(0, -1);
    this.#skipNewlines();
    return label;
  }

  #string(): string {
    return this.#take(/^"./, "a plain string in double quotes").slice(1, -1);
  }

  #boolean(): boolean {
    return this.#take(/^(?:true|false)$/, "true or false") === "true";
  }

  #token(): string {
    return this.#tokens[this.#index] ?? "";
  }

  #take(pattern: RegExp, expected: string): string {
    if (!pattern.test(this.#token())) this.#unexpected(expected);
    return this.#tokens[this.#index++]!;
  }

  #accept(token: string): boolean {
    if (this.#tokens[this.#index] !== token) return false;
    this.#index++;
    return true;
  }

  #expect(token: string): void {
    if (!this.#accept(token)) this.#unexpected(JSON.stringify(token));
  }

  #skipNewlines(): void {
    while (this.#tokens[this.#index] === "\n") this.#index++;
  }

  #unexpected(expected: string): never {
    const found = this.#token() ? JSON.stringify(this.#token()) : "the end of the file";
    this.#fail(`expected ${expected}, found ${found} (generator/BytecodeListParser.ts reads this file, not Ruby)`);
  }

  #fail(message: string): never {
    const line = 1 + this.#tokens.slice(0, Math.min(this.#index, this.#tokens.length - 1)).filter(token => token === "\n").length;
    console.error(`${this.#path}:${line}: error: ${message}`);
    process.exit(1);
  }
}
