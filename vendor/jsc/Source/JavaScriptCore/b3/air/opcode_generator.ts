// Copyright (C) 2015-2017 Apple Inc. All rights reserved.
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

import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

interface Attributes {
  branch?: true;
  terminal?: true;
  effects?: true;
  return?: true;
  nocode?: true;
  definesFlags?: true;
  usesFlags?: true;
  preservesFlags?: "everywhere" | "arm64";
  accessesMemoryFirst?: true;
  mayFault?: true;
}

interface Opcode {
  name: string;
  custom: boolean;
  attributes: Attributes;
  overloads: Overload[];
}

interface Arg {
  role: string;
  bank: string;
  width: string;
}

interface Overload {
  signature: Arg[];
  forms: Form[];
}

interface Kind {
  name: string;
  custom: boolean;
}

/** `undefined` is every architecture, and `[]` is none. */
type Archs = string[] | undefined;

interface Form {
  kinds: Kind[];
  altName: string | undefined;
  archs: Archs;
  lineNumber: number;
}

const roleCodes = new Map([
  ["U", "Use"],
  ["D", "Def"],
  ["ZD", "ZDef"],
  ["UD", "UseDef"],
  ["UZD", "UseZDef"],
  ["UA", "UseAddr"],
  ["S", "Scratch"],
  ["ED", "EarlyDef"],
  ["EZD", "EarlyZDef"],
  ["LU", "LateUse"],
]);

const banks = new Set(["G", "F"]);

const kindNames = new Set([
  "Tmp",
  "Imm",
  "BigImm",
  "BitImm",
  "BitImm64",
  "FPImm32",
  "FPImm64",
  "FPImm128",
  "ZeroReg",
  "SimpleAddr",
  "Addr",
  "ExtendedOffsetAddr",
  "Index",
  "PreIndex",
  "PostIndex",
  "RelCond",
  "ResCond",
  "DoubleCond",
  "StatusCond",
  "SIMDInfo",
]);

const archsByName = new Map([
  ["x86_64", ["X86_64"]],
  ["x86_64_avx", ["X86_64_AVX"]],
  ["arm64", ["ARM64"]],
  ["arm64e", ["ARM64E"]],
  ["arm64_lse", ["ARM64_LSE"]],
  ["arm64_sha3", ["ARM64_SHA3"]],
  ["64", ["X86_64", "ARM64"]],
]);

const widths = new Set(["8", "16", "32", "64", "Ptr", "128"]);

const keywords = new Set([...roleCodes.keys(), ...banks, ...kindNames, ...archsByName.keys(), ...widths, "custom", "as"]);

function masmName({ name }: Opcode): string {
  return name[0]!.toLowerCase() + name.slice(1);
}

function widthCode({ width }: Arg): string {
  return width === "Ptr" ? "pointerWidth()" : `Width${width}`;
}

function intersectArchs(left: Archs, right: Archs): Archs {
  return left && right ? left.filter(arch => right.includes(arch)) : (left ?? right);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const fileName = process.argv[2] ?? fail("usage: opcode_generator.ts <AirOpcode.opcodes>");

class Parser {
  readonly tokens: string[];
  idx = 0;
  /** Empty at the end of the file. */
  token = "";
  lineNumber = 1;
  lastArchs: Archs;

  constructor(data: string) {
    const code = data.replace(/#[^\n]*/g, "");
    const bad = code.search(/[^\w \t\r\n,:*/]/);
    if (bad >= 0) {
      const lineNumber = code.slice(0, bad).split("\n").length;
      fail(`Lexer error at ${fileName}:${lineNumber}, unexpected sequence ${JSON.stringify(code.slice(bad, bad + 21))}`);
    }
    this.tokens = code.match(/\w+|[\n,:*/]/g) ?? [];
    this.advance();
  }

  advance(): string {
    const previous = this.token;
    for (; this.tokens[this.idx] === "\n"; this.idx++) this.lineNumber++;
    this.token = this.tokens[this.idx++] ?? "";
    return previous;
  }

  parseError(comment: string): never {
    if (!this.token) fail(`Parse error at end of file: ${comment}`);
    fail(`Parse error: "${this.token}" at ${fileName}:${this.lineNumber}: ${comment}`);
  }

  tryConsume(string: string): boolean {
    if (this.token !== string) return false;
    this.advance();
    return true;
  }

  consume(string: string): void {
    if (!this.tryConsume(string)) this.parseError(`Expected ${string}`);
  }

  consumeIdentifier(): string {
    if (!/\w/.test(this.token) || keywords.has(this.token)) this.parseError("Expected identifier");
    return this.advance();
  }

  consumeOneOf(names: Set<string> | Map<string, string>, what: string): string {
    if (!names.has(this.token)) this.parseError(`Expected ${what} (${[...names.keys()].join(", ")})`);
    return this.advance();
  }

  // Only the token after the colon tells whether they are a form's or the next opcode's, so they wait in lastArchs.
  parseArchs(): void {
    if (!archsByName.has(this.token)) return;
    const result: string[] = [];
    while (archsByName.has(this.token)) result.push(...archsByName.get(this.advance())!);
    this.consume(":");
    this.lastArchs = result;
  }

  consumeArchs(): Archs {
    const result = this.lastArchs;
    this.lastArchs = undefined;
    return result;
  }

  setPreservesFlags(attributes: Attributes, archs: "everywhere" | "arm64"): void {
    if (attributes.preservesFlags && attributes.preservesFlags !== archs) this.parseError("Conflicting directives on preserving flags");
    attributes.preservesFlags = archs;
  }

  parseSignature(): Arg[] {
    const signature: Arg[] = [];
    if (!roleCodes.has(this.token)) return signature;
    do {
      const role = this.consumeOneOf(roleCodes, "role");
      this.consume(":");
      const bank = this.consumeOneOf(banks, "bank");
      this.consume(":");
      const width = this.consumeOneOf(widths, "width");
      signature.push({ role, bank, width });
    } while (this.tryConsume(","));
    return signature;
  }

  parseDirectives(attributes: Attributes): void {
    while (this.tryConsume("/")) {
      switch (this.token) {
        case "branch":
        case "return":
          attributes[this.token] = true;
          attributes.terminal = true;
          break;
        case "terminal":
        case "effects":
        case "nocode":
        case "definesFlags":
        case "usesFlags":
        case "accessesMemoryFirst":
        case "mayFault":
          attributes[this.token] = true;
          break;
        case "preservesFlags":
          this.setPreservesFlags(attributes, "everywhere");
          break;
        case "preservesFlagsOnARM64":
          this.setPreservesFlags(attributes, "arm64");
          break;
        default:
          this.parseError("Bad / directive");
      }
      this.advance();
    }
  }

  parseForm(signature: Arg[], opcodeArchs: Archs): Form {
    const { lineNumber } = this;
    const formArchs = this.consumeArchs();
    const kinds: Kind[] = [];
    do {
      const name = this.consumeOneOf(kindNames, "kind");
      if (this.token === "*" && name !== "Tmp") this.parseError("Can only apply * to Tmp");
      kinds.push({ name, custom: this.tryConsume("*") });
    } while (this.tryConsume(","));

    const altName = this.tryConsume("as") ? this.consumeIdentifier() : undefined;

    if (kinds.length !== signature.length) this.parseError("Form has wrong number of arguments for overload");
    for (let index = 0; index < kinds.length; index++) {
      const { role, bank } = signature[index]!;
      switch (kinds[index]!.name) {
        case "Imm":
        case "BigImm":
        case "BitImm":
        case "BitImm64":
          if (role !== "U") this.parseError("Form has an immediate for a non-use argument");
          if (bank !== "G") this.parseError("Form has an immediate for a non-general-purpose argument");
          break;
        case "FPImm32":
        case "FPImm64":
        case "FPImm128":
          if (role !== "U") this.parseError("Form has an immediate for a non-use argument");
          if (bank !== "F") this.parseError("Form has an immediate for a non-floating-point-purpose argument");
          break;
        case "ZeroReg":
          if (role !== "U") this.parseError("Zero immediate must be a use argument");
          if (bank !== "G") this.parseError("Zero immediate must be a general-purpose argument");
          break;
      }
    }
    return { kinds, altName, archs: intersectArchs(opcodeArchs, formArchs), lineNumber };
  }

  parse(): Opcode[] {
    const result = new Map<string, Opcode>();

    while (this.token) {
      if (this.tryConsume("custom")) {
        const name = this.consumeIdentifier();
        if (result.has(name)) this.parseError("Cannot overload a custom opcode");
        result.set(name, { name, custom: true, attributes: {}, overloads: [] });
        continue;
      }

      const { lineNumber } = this;
      this.parseArchs();
      const opcodeArchs = this.consumeArchs();

      const name = this.consumeIdentifier();
      const opcode = result.get(name) ?? { name, custom: false, attributes: {}, overloads: [] };
      if (opcode.custom) this.parseError("Cannot overload a custom opcode");
      result.set(name, opcode);

      const { attributes } = opcode;
      const signature = this.parseSignature();
      this.parseDirectives(attributes);

      // Attributes are shared by every overload of an opcode, so this has to reject an
      // unsupported signature on any of them, not just the one carrying /nocode.
      if (attributes.nocode) {
        if (signature.length) this.parseError("/nocode opcode cannot take arguments");
        if (attributes.terminal) this.parseError("/nocode opcode cannot be a terminal");
        if (opcodeArchs) this.parseError("/nocode opcode cannot be restricted to an architecture");
      }

      if ((attributes.definesFlags || attributes.usesFlags) && !attributes.effects)
        this.parseError("/definesFlags and /usesFlags need /effects");
      if (attributes.definesFlags && attributes.preservesFlags) this.parseError("An opcode cannot define and preserve the flags");

      const forms: Form[] = [];
      for (this.parseArchs(); kindNames.has(this.token); this.parseArchs()) forms.push(this.parseForm(signature, opcodeArchs));
      if (!signature.length) forms.push({ kinds: [], altName: undefined, archs: opcodeArchs, lineNumber });

      opcode.overloads.push({ signature, forms });
    }

    return [...result.values()];
  }
}

const opcodes = new Parser(readFileSync(fileName, "utf8")).parse();
const customOpcodes = opcodes.filter(opcode => opcode.custom);

let lines: string[] = [];

function puts(text: string): void {
  lines.push(text);
}

function writeH(name: string, writeBody: () => void): void {
  lines = [`// Generated by opcode_generator.ts from ${basename(fileName)} -- do not edit!`, "#pragma once"];
  writeBody();
  puts("");
  writeFileSync(`Air${name}.h`, lines.join("\n"));
}

// The undefs have to follow every #include: <windows.h> defines macros named
// after some opcodes, so anything that pulls it in later would put them back.
const windowsMacros = ["RotateLeft32", "RotateLeft64", "RotateRight32", "RotateRight64", "StoreFence", "LoadFence", "MemoryFence"];
const pushMacros = [...windowsMacros.map(name => `#pragma push_macro("${name}")`), ...windowsMacros.map(name => `#undef ${name}`)].join(
  "\n",
);
const popMacros = windowsMacros.map(name => `#pragma pop_macro("${name}")`).join("\n");

writeH("Opcode", () => {
  puts(`\
#include <wtf/Compiler.h>
#include <wtf/Platform.h>
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#if ENABLE(B3_JIT)

#include <JavaScriptCore/JSExportMacros.h>
#include <cstdint>

${pushMacros}
namespace JSC { namespace B3 { namespace Air {
enum Opcode : uint16_t {`);
  for (const { name } of opcodes) puts(`    ${name},`);
  puts(`\
};
static const unsigned numOpcodes = ${opcodes.length};
} } } // namespace JSC::B3::Air
namespace WTF {
class PrintStream;
JS_EXPORT_PRIVATE void printInternal(PrintStream&, JSC::B3::Air::Opcode);
} // namespace WTF
${popMacros}
#endif // ENABLE(B3_JIT)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END`);
});

// From here on, we don't try to emit properly indented code, since we're using a recursive pattern
// matcher.

type Speed = "fast" | "safe";

const endSwitch = "default:\nbreak;\n}";

function matchForms(
  speed: Speed,
  forms: Form[],
  columnIndex: number,
  columnGetter: (columnIndex: number) => string,
  filter: ((forms: Form[]) => boolean) | undefined,
  callback: (form: Form) => void,
  emitLeafBreak = true,
): void {
  if (!forms.length || filter?.(forms)) return;

  if (columnIndex >= forms[0]!.kinds.length) {
    if (forms.length !== 1) fail(`Did not reduce to one form: ${forms.map(form => `${fileName}:${form.lineNumber}`).join(", ")}`);
    callback(forms[0]!);
    if (emitLeafBreak) puts("break;");
    return;
  }

  const groups = Map.groupBy(forms, form => form.kinds[columnIndex]!.name);

  if (speed === "fast" && groups.size === 1) {
    matchForms(speed, forms, columnIndex + 1, columnGetter, filter, callback, emitLeafBreak);
    return;
  }

  puts(`switch (${columnGetter(columnIndex)}) {`);
  groups.forEach((group, kind) => {
    puts(`case Arg::${kind}:`);
    if (kind === "Addr") puts("case Arg::Stack:\ncase Arg::CallArg:");
    matchForms(speed, group, columnIndex + 1, columnGetter, filter, callback, emitLeafBreak);
    puts("break;");
  });
  puts(endSwitch);
}

function kindOfArg(columnIndex: number): string {
  return `args[${columnIndex}].kind()`;
}

function matchInstOverloadForm(speed: Speed, customCall: string, callback: (opcode: Opcode, overload: Overload, form: Form) => void): void {
  puts("switch (this->kind.opcode) {");
  for (const opcode of opcodes) {
    puts(`case Opcode::${opcode.name}:`);
    if (opcode.custom) {
      puts(`OPGEN_RETURN(${opcode.name}Custom::${customCall});`);
    } else {
      const needOverloadSwitch = opcode.overloads.length !== 1 || speed === "safe";
      if (needOverloadSwitch) puts("switch (args.size()) {");
      for (const overload of opcode.overloads) {
        if (needOverloadSwitch) puts(`case ${overload.signature.length}:`);
        matchForms(speed, overload.forms, 0, kindOfArg, undefined, form => callback(opcode, overload, form));
        if (needOverloadSwitch) puts("break;");
      }
      if (needOverloadSwitch) puts(endSwitch);
    }
    puts("break;");
  }
  puts(endSwitch);
}

const runTimeArchs = new Map([
  ["ARM64_LSE", { compileTimeArch: "ARM64", query: "supportsLSE" }],
  ["ARM64_SHA3", { compileTimeArch: "ARM64", query: "supportsSHA3" }],
  ["X86_64_AVX", { compileTimeArch: "X86_64", query: "supportsAVX" }],
]);

// A form of a run-time arch is valid when the CPU the code is generated for has the feature,
// so a generated function that tests such a form needs a CPUFeatureSet named features in scope.
function writeRunTimeArchQueries(): void {
  for (const [arch, { query }] of runTimeArchs) {
    puts(`\
inline bool is${arch}(CPUFeatureSet features)
{
#if CPU(${compileTimeArch(arch)})
return MacroAssembler::${query}(features);
#else
UNUSED_PARAM(features);
return false;
#endif
}`);
  }
}

function compileTimeArch(arch: string): string {
  return runTimeArchs.get(arch)?.compileTimeArch ?? arch;
}

function beginArchs(archs: Archs): void {
  if (!archs) return;
  if (!archs.length) {
    puts("#if 0");
    return;
  }
  puts(`#if ${archs.map(arch => `CPU(${compileTimeArch(arch)})`).join(" || ")}`);
  puts(`if (${archs.map(arch => (runTimeArchs.has(arch) ? `is${arch}(features)` : `is${arch}()`)).join(" || ")}) {`);
}

function endArchs(archs: Archs): void {
  if (archs) puts("}\n#endif");
}

function writeReturnTrue(form: Form): void {
  beginArchs(form.archs);
  puts("OPGEN_RETURN(true);");
  endArchs(form.archs);
}

function opcodesWithAttribute<Name extends keyof Attributes>(attribute: Name, value: Attributes[Name]): Opcode[] {
  return opcodes.filter(opcode => opcode.attributes[attribute] === value);
}

function writeTrueCases(cases: Opcode[]): void {
  if (!cases.length) return;
  for (const { name } of cases) puts(`case Opcode::${name}:`);
  puts("return true;");
}

function writeOpcodePredicate(name: string, writeCases: () => void): void {
  puts(`inline bool ${name}(Opcode opcode)\n{\nswitch (opcode) {`);
  writeCases();
  puts("default:\nreturn false;\n}\n}");
}

function maxNumArgs(opcode: Opcode): number {
  return opcode.overloads.reduce((max, overload) => Math.max(max, overload.signature.length), 0);
}

const maxNumOperands = Math.max(0, ...opcodes.map(maxNumArgs));
const formTableWidth = ((maxNumOperands + 1) * maxNumOperands) / 2;

function writeStaticIsValidForm(): void {
  const columnGetter = (columnIndex: number) => `opgenHiddenPtrIdentity(kinds)[${columnIndex}]`;
  puts(`\
template<typename... Arguments>
ALWAYS_INLINE bool isValidForm(CPUFeatureSet features, Opcode opcode, Arguments... arguments)
{
UNUSED_PARAM(features);
Arg::Kind kinds[sizeof...(Arguments)] = { arguments... };
switch (opcode) {`);
  for (const opcode of opcodes) {
    puts(`case Opcode::${opcode.name}:`);
    if (opcode.custom) {
      puts(`OPGEN_RETURN(${opcode.name}Custom::isValidFormStatic(arguments...));`);
    } else {
      puts("switch (sizeof...(Arguments)) {");
      for (const { signature, forms } of opcode.overloads) {
        puts(`case ${signature.length}:`);
        matchForms("safe", forms, 0, columnGetter, undefined, form => {
          // This conservatively says that Stack is not a valid form for UseAddr,
          // because it's only valid if it's not a spill slot. This is consistent with
          // isValidForm() being conservative and it also happens to be practical since
          // we don't really use isValidForm for deciding when Stack is safe.
          for (let index = 0; index < signature.length; index++) {
            if (signature[index]!.role === "UA") puts(`if (${columnGetter(index)} == Arg::Stack)\n    return false;`);
          }
          if (!form.kinds.some(kind => kind.custom)) writeReturnTrue(form);
        });
        puts("break;");
      }
      puts(endSwitch);
    }
    puts("break;");
  }
  puts(endSwitch);
  puts("return false; \n}");
}

function zeroExtendsWord({ role, bank, width }: Arg): boolean {
  return ["ZD", "UZD", "EZD"].includes(role) && bank === "G" && ["8", "16", "32"].includes(width);
}

writeH("OpcodeUtils", () => {
  puts(`\
#include <wtf/Compiler.h>
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#if ENABLE(B3_JIT)
#include "AirCustom.h"
#include "AirInst.h"
#include "AirFormTable.h"
${pushMacros}
namespace JSC { namespace B3 { namespace Air {
inline bool opgenHiddenTruth() { return true; }
template<typename T>
inline T* opgenHiddenPtrIdentity(T* pointer) { return pointer; }
#define OPGEN_RETURN(value) do {\\
    if (opgenHiddenTruth())\\
        return value;\\
} while (false)
template<typename Functor>
ALWAYS_INLINE void Inst::forEachArg(NOESCAPE const Functor& functor)
{
if (kind.opcode == Opcode::Patch) {
    if (const uint8_t* forms = patchForms()) {
        auto args = this->args();
        functor(args[0], Arg::Use, GP, pointerWidth());
        for (size_t i = 1; i < args.size(); ++i) {
            uint8_t form = forms[i - 1];
            functor(args[i], decodeFormRole(form), decodeFormBank(form), decodeFormWidth(form));
        }
        return;
    }
}
switch (kind.opcode) {`);
  for (const { name } of customOpcodes) puts(`case Opcode::${name}:`);
  puts(`\
forEachArgCustom(functor);
return;
default:
forEachArgSimple(functor);
return;
}
}
template<typename Func>
ALWAYS_INLINE void Inst::forEachArgSimple(NOESCAPE const Func& func)
{
    auto args = this->args();
    size_t numOperands = args.size();
    size_t formOffset = (numOperands - 1) * numOperands / 2;
    const uint8_t* formBase = g_formTable + kind.opcode * ${formTableWidth} + formOffset;
    for (size_t i = 0; i < numOperands; ++i) {
        uint8_t form = formBase[i];
        func(args[i], decodeFormRole(form), decodeFormBank(form), decodeFormWidth(form));
    }
}
ALWAYS_INLINE const uint8_t* Inst::fixedForms(unsigned& firstArgWithForm)
{
    switch (kind.opcode) {
    case Opcode::Patch: {
        const uint8_t* forms = patchForms();
        firstArgWithForm = 1;
        return forms ? forms - 1 : nullptr;
    }`);
  for (const { name } of customOpcodes) {
    if (name !== "Patch") puts(`    case Opcode::${name}:`);
  }
  puts(`\
        return nullptr;
    default: {
        size_t numOperands = m_size;
        firstArgWithForm = 0;
        return g_formTable + kind.opcode * ${formTableWidth} + (numOperands - 1) * numOperands / 2;
    }
    }
}`);

  writeRunTimeArchQueries();
  writeStaticIsValidForm();

  writeOpcodePredicate("isDefinitelyTerminal", () => writeTrueCases(opcodesWithAttribute("terminal", true)));
  writeOpcodePredicate("isReturn", () => writeTrueCases(opcodesWithAttribute("return", true)));
  writeOpcodePredicate("definesFlags", () => writeTrueCases(opcodesWithAttribute("definesFlags", true)));
  writeOpcodePredicate("usesFlags", () => writeTrueCases(opcodesWithAttribute("usesFlags", true)));
  writeOpcodePredicate("preservesFlags", () => {
    writeTrueCases(opcodesWithAttribute("preservesFlags", "everywhere"));
    puts("#if CPU(ARM64)");
    writeTrueCases(opcodesWithAttribute("preservesFlags", "arm64"));
    puts("#endif");
  });
  writeOpcodePredicate("accessesMemoryFirst", () => writeTrueCases(opcodesWithAttribute("accessesMemoryFirst", true)));
  writeOpcodePredicate("mayFault", () => writeTrueCases(opcodesWithAttribute("mayFault", true)));
  writeOpcodePredicate("mayZeroExtendWord", () => {
    writeTrueCases(opcodes.filter(opcode => opcode.overloads.some(overload => overload.signature.some(zeroExtendsWord))));
  });

  puts(`\
} } } // namespace JSC::B3::Air
${popMacros}
#endif // ENABLE(B3_JIT)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END`);
});

function writeFormTable(): void {
  puts(`const uint8_t g_formTable[${opcodes.length * formTableWidth}] = {`);
  for (const { name, overloads } of opcodes) {
    const signatures: (Arg[] | undefined)[] = [];
    for (const { signature } of overloads) signatures[signature.length] = signature;

    for (let numOperands = 0; numOperands <= maxNumOperands; numOperands++) {
      const signature = signatures[numOperands];
      if (signature) {
        puts(`// ${name} ${signature.map(arg => `${arg.role}:${arg.bank}:${arg.width}`).join(", ")}`);
        puts(signature.map(arg => `ENCODE_INST_FORM(Arg::${roleCodes.get(arg.role)}, ${arg.bank}P, ${widthCode(arg)}), `).join(""));
      } else {
        puts(`// Invalid: ${name} with numOperands = ${numOperands}`);
        puts("INVALID_INST_FORM, ".repeat(numOperands));
      }
    }
  }
  puts("};");
}

function writeReturnFalseIf(condition: string): void {
  puts(`if (${condition})\nOPGEN_RETURN(false);`);
}

function writeArgValidation(kind: Kind, arg: Arg, value: string): void {
  switch (kind.name) {
    case "Tmp":
      writeReturnFalseIf(`!${value}.tmp().is${arg.bank}P()`);
      break;
    case "Imm":
    case "BitImm":
    case "BitImm64":
    case "FPImm32":
    case "FPImm64":
      writeReturnFalseIf(`!Arg::isValid${kind.name}Form(${value}.value())`);
      break;
    case "FPImm128":
      writeReturnFalseIf(`!Arg::isValidFPImm128Form(${value}.asV128())`);
      break;
    case "SimpleAddr":
      writeReturnFalseIf(`!${value}.ptr().isGP()`);
      break;
    case "Addr":
      if (arg.role === "UA") writeReturnFalseIf(`${value}.isStack() && ${value}.stackSlot()->isSpill()`);
      writeReturnFalseIf(`!Arg::isValidAddrForm(this->kind.opcode, ${value}.offset())`);
      break;
    case "ExtendedOffsetAddr":
      if (arg.role === "UA") writeReturnFalseIf(`${value}.isStack() && ${value}.stackSlot()->isSpill()`);
      break;
    case "Index":
      writeReturnFalseIf(`!Arg::isValidIndexForm(${value}.scale(), ${value}.offset(), ${widthCode(arg)})`);
      break;
    case "PreIndex":
    case "PostIndex":
      writeReturnFalseIf(`!Arg::isValidIncrementIndexForm(${value}.offset())`);
      break;
    case "BigImm":
    case "RelCond":
    case "ResCond":
    case "DoubleCond":
    case "StatusCond":
    case "ZeroReg":
    case "SIMDInfo":
      break;
    default:
      fail(`Unexpected kind: ${kind.name}`);
  }
}

function writeIsValidForm(): void {
  puts(`\
bool Inst::isValidForm(CPUFeatureSet features)
{
UNUSED_PARAM(features);
auto args = this->args();`);
  matchInstOverloadForm("safe", "isValidForm(*this)", (opcode, overload, form) => {
    beginArchs(form.archs);
    form.kinds.forEach((kind, index) => writeArgValidation(kind, overload.signature[index]!, `args[${index}]`));
    if (form.kinds.some(kind => kind.custom)) writeReturnFalseIf(`!is${opcode.name}Valid(*this)`);
    puts("OPGEN_RETURN(true);");
    endArchs(form.archs);
  });
  puts("return false;\n}");
}

function writeAdmitsStackAt({ overloads }: Opcode, argIndex: number): void {
  const hasAddr = (form: Form) => form.kinds[argIndex]?.name === "Addr";
  const numYes = ({ signature, forms }: Overload) => (signature[argIndex]?.role === "UA" ? 0 : forms.filter(hasAddr).length);
  const noFormAdmits = (overload: Overload) => numYes(overload) === 0;
  const everyFormAdmits = (overload: Overload) => numYes(overload) === overload.forms.length;

  // Note that we deliberately test this first because if we end up with no forms, we want
  // to say that Address is inadmissible.
  if (overloads.every(noFormAdmits)) {
    puts("OPGEN_RETURN(false);");
    return;
  }
  if (overloads.every(everyFormAdmits)) {
    puts("OPGEN_RETURN(true);");
    return;
  }

  const needOverloadSwitch = overloads.length !== 1;
  if (needOverloadSwitch) puts("switch (args.size()) {");
  for (const overload of overloads) {
    if (noFormAdmits(overload)) continue;
    if (needOverloadSwitch) puts(`case ${overload.signature.length}:`);
    if (everyFormAdmits(overload)) {
      puts("OPGEN_RETURN(true);");
    } else {
      // This is how we test the hypothesis that changing this argument to an
      // address yields a valid form.
      const columnGetter = (columnIndex: number) => (columnIndex === argIndex ? "Arg::Addr" : kindOfArg(columnIndex));
      matchForms("safe", overload.forms, 0, columnGetter, forms => !forms.some(hasAddr), writeReturnTrue);
    }
    if (needOverloadSwitch) puts("break;");
  }
  if (needOverloadSwitch) puts(endSwitch);
}

function writeAdmitsStack(): void {
  puts(`\
bool Inst::admitsStack(unsigned argIndex)
{
auto args = this->args();
switch (kind.opcode) {`);
  for (const opcode of opcodes) {
    puts(`case Opcode::${opcode.name}:`);
    const numArgs = maxNumArgs(opcode);
    if (opcode.custom) {
      puts(`OPGEN_RETURN(${opcode.name}Custom::admitsStack(*this, argIndex));`);
    } else if (numArgs > 0) {
      puts("switch (argIndex) {");
      for (let argIndex = 0; argIndex < numArgs; argIndex++) {
        puts(`case ${argIndex}:`);
        writeAdmitsStackAt(opcode, argIndex);
        puts("break;");
      }
      puts(endSwitch);
    }
    puts("break;");
  }
  puts(endSwitch);
  puts("return false;\n}");
}

function writeInstPredicate(predicate: string, trueCases: Opcode[], trueIf?: string): void {
  puts(`bool Inst::${predicate}()\n{`);
  if (trueIf) puts(`if (${trueIf})\nreturn true;`);
  puts("switch (kind.opcode) {");
  writeTrueCases(trueCases);
  for (const { name } of customOpcodes) puts(`case Opcode::${name}:\nreturn ${name}Custom::${predicate}(*this);`);
  puts("default:\nreturn false;\n}\n}");
}

function masmAccessor(kind: Kind, arg: Arg): string {
  switch (kind.name) {
    case "Tmp":
      return arg.bank === "G" ? "gpr" : "fpr";
    case "Imm":
    case "BitImm":
    case "FPImm32":
      return "asTrustedImm32";
    case "BigImm":
      return "asTrustedBigImm";
    case "BitImm64":
    case "FPImm64":
      return "asTrustedImm64";
    case "FPImm128":
      return "asV128";
    case "ZeroReg":
      return "asZeroReg";
    case "SimpleAddr":
    case "Addr":
    case "ExtendedOffsetAddr":
      return "asAddress";
    case "Index":
      return "asBaseIndex";
    case "PreIndex":
      return "asPreIndexAddress";
    case "PostIndex":
      return "asPostIndexAddress";
    case "RelCond":
      return "asRelationalCondition";
    case "ResCond":
      return "asResultCondition";
    case "DoubleCond":
      return "asDoubleCondition";
    case "StatusCond":
      return "asStatusCondition";
    case "SIMDInfo":
      return "simdInfo";
    default:
      fail(`Unexpected kind: ${kind.name}`);
  }
}

function masmCall(opcode: Opcode, overload: Overload, form: Form): string {
  const args = form.kinds.map((kind, index) => `args[${index}].${masmAccessor(kind, overload.signature[index]!)}()`);
  return `jit.${form.altName ?? masmName(opcode)}(${args.join(", ")})`;
}

function opcodeCompileTimeArchs(opcode: Opcode): Archs {
  if (opcode.custom) return undefined;
  const forms = opcode.overloads.flatMap(overload => overload.forms);
  if (forms.some(form => !form.archs)) return undefined;
  return [...new Set(forms.flatMap(form => form.archs!.map(compileTimeArch)))];
}

function opcodeCompileTimeGuard(opcode: Opcode): string | undefined {
  const archs = opcodeCompileTimeArchs(opcode);
  if (!archs) return undefined;
  if (!archs.length) return "0";
  return archs.map(arch => `CPU(${arch})`).join(" || ");
}

function emitUnderOpcodeCompileTimeGuard(
  opcode: Opcode,
  { extraGuard, elseBranch }: { extraGuard?: string; elseBranch?: () => void },
  emitBody: () => void,
): void {
  const guard = opcodeCompileTimeGuard(opcode);
  if (guard === "0") {
    elseBranch?.();
    return;
  }
  const combinedGuard = extraGuard && guard ? `${extraGuard} && (${guard})` : (extraGuard ?? guard);
  if (combinedGuard) puts(`#if ${combinedGuard}`);
  emitBody();
  if (combinedGuard && elseBranch) {
    puts("#else");
    elseBranch();
  }
  if (combinedGuard) puts("#endif");
}

const instInlineCapacity = 3;

function emitArgsBinding(overloads: Overload[], instRefExpr: string): void {
  const arities = overloads.map(overload => overload.signature.length);
  const maxArity = Math.max(...arities);
  const minArity = Math.min(...arities);
  if (maxArity === 0) return;
  if (maxArity <= instInlineCapacity) puts(`auto* args = CodeGenerator::inlineArgsData(${instRefExpr});`);
  else if (minArity > instInlineCapacity) puts(`auto* args = CodeGenerator::outOfLineArgsData(${instRefExpr});`);
  else puts(`auto* args = CodeGenerator::argsData(${instRefExpr});`);
}

/** Without `targetCPU`, for every CPU that is neither ARM64 nor X86_64. */
function filterOverloadsForCPU(opcode: Opcode, targetCPU?: "ARM64" | "X86_64"): Overload[] {
  const result: Overload[] = [];
  for (const { signature, forms } of opcode.overloads) {
    const filteredForms: Form[] = [];
    for (const form of forms) {
      if (!form.archs) {
        filteredForms.push(form);
        continue;
      }
      if (!targetCPU) continue;
      const matching = form.archs.filter(arch => compileTimeArch(arch) === targetCPU || (targetCPU === "ARM64" && arch === "ARM64E"));
      if (!matching.length) continue;
      filteredForms.push({ ...form, archs: matching.includes(targetCPU) ? undefined : matching });
    }
    if (filteredForms.length) result.push({ signature, forms: filteredForms });
  }
  return result;
}

function trivialSingleForm(overloads: Overload[]): boolean {
  return overloads.length === 1 && overloads[0]!.forms.length === 1 && !overloads[0]!.forms[0]!.archs;
}

function emitOverloadSwitch(overloads: Overload[], instExpr: string, emitForm: (overload: Overload, form: Form) => void): void {
  const testsRunTimeArch = overloads.some(overload => overload.forms.some(form => form.archs?.some(arch => runTimeArchs.has(arch))));
  if (testsRunTimeArch) puts("CPUFeatureSet features = jit.policy().features;");
  const needOverloadSwitch = overloads.length !== 1;
  if (needOverloadSwitch) puts(`switch (${instExpr}argsSize()) {`);
  for (const overload of overloads) {
    if (needOverloadSwitch) puts(`case ${overload.signature.length}:`);
    const callback = (form: Form) => {
      beginArchs(form.archs);
      emitForm(overload, form);
      endArchs(form.archs);
    };
    matchForms("fast", overload.forms, 0, kindOfArg, undefined, callback, false);
    if (needOverloadSwitch) puts("break;");
  }
  if (needOverloadSwitch) puts(endSwitch);
  puts("RELEASE_ASSERT_NOT_REACHED();");
}

function emitNonTerminalBody(opcode: Opcode, overloads: Overload[]): void {
  puts("    UNUSED_PARAM(context);");
  emitArgsBinding(overloads, "*insts.data()");
  if (trivialSingleForm(overloads)) {
    const overload = overloads[0]!;
    puts(`${masmCall(opcode, overload, overload.forms[0]!)};`);
    puts("    AIR_GENERATE_NEXT();");
  } else {
    emitOverloadSwitch(overloads, "insts.data()->", (overload, form) => {
      puts(`${masmCall(opcode, overload, form)};`);
      puts("AIR_GENERATE_GOTO_NEXT();");
    });
    puts("dispatchNext:");
    puts("AIR_GENERATE_NEXT();");
  }
}

function emitTerminalReturn(opcode: Opcode, overload: Overload, form: Form, useOpgenReturn: boolean): void {
  const call = masmCall(opcode, overload, form);
  if (opcode.attributes.branch) {
    puts(useOpgenReturn ? `OPGEN_RETURN(${call});` : `    return ${call};`);
  } else {
    puts(useOpgenReturn ? `${call};` : `    ${call};`);
    puts(useOpgenReturn ? "OPGEN_RETURN(CCallHelpers::Jump());" : "    return CCallHelpers::Jump();");
  }
}

function emitTerminalBody(opcode: Opcode, overloads: Overload[]): void {
  emitArgsBinding(overloads, "inst");
  if (trivialSingleForm(overloads)) {
    const overload = overloads[0]!;
    if (!overload.signature.length) puts("    UNUSED_PARAM(inst);");
    emitTerminalReturn(opcode, overload, overload.forms[0]!, false);
  } else {
    emitOverloadSwitch(overloads, "inst.", (overload, form) => emitTerminalReturn(opcode, overload, form, true));
  }
}

function opcodeAllFormsUnrestricted(opcode: Opcode): boolean {
  return opcode.overloads.every(overload => overload.forms.every(form => !form.archs));
}

function emitPerCPUBodies(opcode: Opcode, emitBody: (overloads: Overload[]) => void): void {
  if (opcodeAllFormsUnrestricted(opcode)) {
    emitBody(opcode.overloads);
    return;
  }
  const arm64Overloads = filterOverloadsForCPU(opcode, "ARM64");
  const x86Overloads = filterOverloadsForCPU(opcode, "X86_64");
  const otherOverloads = filterOverloadsForCPU(opcode);
  let firstBranch = true;
  if (arm64Overloads.length) {
    puts("#if CPU(ARM64)");
    emitBody(arm64Overloads);
    firstBranch = false;
  }
  if (x86Overloads.length) {
    puts(firstBranch ? "#if CPU(X86_64)" : "#elif CPU(X86_64)");
    emitBody(x86Overloads);
    firstBranch = false;
  }
  if (otherOverloads.length) {
    puts(firstBranch ? "#if 1" : "#else");
    emitBody(otherOverloads);
    firstBranch = false;
  }
  if (!firstBranch) puts("#endif");
}

function terminalHandler({ name, attributes }: Opcode): string {
  if (name === "Jump") return "CodeGenerator::generateOp_Jump";
  if (attributes.return) return "CodeGenerator::generateOp_Return";
  if (name === "Oops") return "CodeGenerator::generateOp_Oops";
  if (attributes.branch) return "CodeGenerator::generateOp_TerminalBranch";
  fail(`Unhandled terminal opcode ${name}`);
}

function writeGenerate(): void {
  puts(`static_assert(Inst::inlineCapacity == ${instInlineCapacity});`);

  for (const opcode of opcodes) {
    if (opcode.attributes.terminal || opcode.name === "Patch") continue;

    emitUnderOpcodeCompileTimeGuard(opcode, {}, () => {
      puts(`static AIR_GENERATE_PRESERVE_NONE void generateOp_${opcode.name}(AIR_GENERATE_HANDLER_PARAMS)\n{`);
      if (opcode.custom) {
        puts(`    CCallHelpers::Jump jump = ${opcode.name}Custom::generate(*insts.data(), jit, context);`);
        puts("    ASSERT_UNUSED(jump, !jump.isSet());\n    AIR_GENERATE_NEXT();");
      } else if (opcode.attributes.nocode) {
        puts("    UNUSED_PARAM(jit);\n    UNUSED_PARAM(context);\n    AIR_GENERATE_NEXT();");
      } else {
        emitPerCPUBodies(opcode, overloads => emitNonTerminalBody(opcode, overloads));
      }
      puts("}");
    });
  }

  let dispatchTableSize = 1;
  while (dispatchTableSize < opcodes.length) dispatchTableSize <<= 1;
  puts(`static_assert(GenerateDispatchTable::size == ${dispatchTableSize});`);
  const unreachableRow = () => puts("    CodeGenerator::generateUnreachable,");
  puts("constinit const GenerateDispatchTable CodeGenerator::s_dispatchTable = { {");
  for (const opcode of opcodes) {
    if (opcode.attributes.terminal) {
      const handler = terminalHandler(opcode);
      const guards = { extraGuard: "HAVE(MUST_TAIL_CALL)", elseBranch: unreachableRow };
      emitUnderOpcodeCompileTimeGuard(opcode, guards, () => puts(`    ${handler},`));
    } else {
      const handler = opcode.name === "Patch" ? "CodeGenerator::generateOp_Patch" : `generateOp_${opcode.name}`;
      emitUnderOpcodeCompileTimeGuard(opcode, { elseBranch: unreachableRow }, () => puts(`    ${handler},`));
    }
  }
  for (let row = opcodes.length; row < dispatchTableSize; row++) unreachableRow();
  puts("} };");

  for (const opcode of opcodes) {
    if (!opcode.attributes.terminal) continue;

    emitUnderOpcodeCompileTimeGuard(opcode, {}, () => {
      puts(`static NEVER_INLINE CCallHelpers::Jump generateTerminal_${opcode.name}(Inst& inst, CCallHelpers& jit)\n{`);
      emitPerCPUBodies(opcode, overloads => emitTerminalBody(opcode, overloads));
      puts("}");
    });
  }

  puts("CCallHelpers::Jump Inst::generate(CCallHelpers& jit, GenerationContext& context)\n{\n    switch (kind.opcode) {");
  for (const opcode of opcodes) {
    if (!opcode.attributes.terminal) continue;
    emitUnderOpcodeCompileTimeGuard(opcode, {}, () => {
      puts(`    case Opcode::${opcode.name}:\n        return generateTerminal_${opcode.name}(*this, jit);`);
    });
  }
  puts(`\
    case Opcode::Patch:
        return PatchCustom::generate(*this, jit, context);
    default:
        return CodeGenerator::generateNonTerminal(*this, jit, context);
    }
}
#undef AIR_GENERATE_PRESERVE_NONE
#undef AIR_GENERATE_HANDLER_PARAMS
#undef AIR_GENERATE_UNUSED_DISPATCH_PARAMS
#undef AIR_GENERATE_NEXT
#undef AIR_GENERATE_GOTO_NEXT`);
}

writeH("OpcodeGenerated", () => {
  puts(`\
#include <wtf/Compiler.h>
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#if ENABLE(B3_JIT)
#include "AirCodeGenerator.h"
#include "AirInstInlines.h"
#include "B3ProcedureInlines.h"
#include "CCallHelpers.h"
#include "wtf/PrintStream.h"
${pushMacros}
namespace WTF {
void printInternal(PrintStream& out, JSC::B3::Air::Opcode opcode)
{
    switch (opcode) {`);
  for (const { name } of opcodes) puts(`    case JSC::B3::Air::Opcode::${name}:\n        out.print("${name}");\n        return;`);
  puts(`\
    }
    RELEASE_ASSERT_NOT_REACHED();
}
} // namespace WTF
namespace JSC { namespace B3 { namespace Air {`);

  writeFormTable();

  puts("void Inst::forEachArgCustom(ScopedLambda<EachArgCallback> lambda)\n{\nswitch (kind.opcode) {");
  for (const { name } of customOpcodes) puts(`case Opcode::${name}:\n${name}Custom::forEachArg(*this, lambda);\nbreak;`);
  puts(`\
default:
dataLog("Bad call to forEachArgCustom, not custom opcode: ", kind, "\\n");
RELEASE_ASSERT_NOT_REACHED();
}
}`);

  writeIsValidForm();
  writeAdmitsStack();

  puts("bool Inst::admitsExtendedOffsetAddr(unsigned argIndex)\n{\nswitch (kind.opcode) {");
  for (const { name } of customOpcodes)
    puts(`case Opcode::${name}:\nOPGEN_RETURN(${name}Custom::admitsExtendedOffsetAddr(*this, argIndex));\nbreak;`);
  puts(endSwitch);
  puts("return false;\n}");

  const terminalOrWithEffects = opcodes.filter(({ attributes }) => attributes.terminal || attributes.effects);
  writeInstPredicate("isTerminal", opcodesWithAttribute("terminal", true));
  writeInstPredicate("needsFrame", []);
  writeInstPredicate("hasNonArgNonControlEffects", opcodesWithAttribute("effects", true), "kind.effects");
  writeInstPredicate("hasNonArgEffects", terminalOrWithEffects, "kind.effects");

  writeGenerate();

  puts(`\
} } } // namespace JSC::B3::Air
${popMacros}

#endif // ENABLE(B3_JIT)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END`);
});
