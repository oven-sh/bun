// bun Tools/Scripts/compare-jsc-generators.ts
//
// Runs the Ruby generators of JavaScriptCore and WTF and their TypeScript ports, which are what the build runs, and fails
// unless they write the same. Needs ruby, and no compiler or build: the executables that offlineasm reads its numbers from
// are made up here. When asm.rb itself rejects a number here and not in a build, give it a fitting one in madeUpValue().

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const jsc = resolve(import.meta.dirname, "../../Source/JavaScriptCore");
const wtfScripts = resolve(jsc, "../WTF/Scripts");
const work = mkdtempSync(join(tmpdir(), "compare-jsc-generators-"));

// Takes out what depends on the Ruby that happens to be installed.
const rubyPrelude = writeWorkFile(
  "prelude.rb",
  `
# Section.rb sorts opcodes that compare equal. glibc keeps them in order, as JavaScript does, and macOS does not.
Array.prepend(Module.new do
  def sort(&block)
    block ? each_with_index.sort { |(a, i), (b, j)| block.(a, b).nonzero? || i <=> j }.map(&:first) : super
  end
end)

# Gone since Ruby 3.2. parser.rb needs it for a // comment behind an instruction in a macro.
class Object
  def =~(other) end
end
`,
);

/** `settings` are those of llint/LLIntOfflineAsmConfig.h that are on. */
type Configuration = { name: string; backend: string; settings: string[]; flags: string[]; program?: string };

const noWebAssembly = ["ADDRESS64", "LARGE_TYPED_ARRAYS", "JIT", "AOT"];
const release = [...noWebAssembly, "WEBASSEMBLY", "WEBASSEMBLY_BBQJIT"];
const assertions = [...release, "ASSERT_ENABLED"];
const debug = [...assertions, "GIGACAGE_ENABLED"];
const branchProtection = ["RETURN_ADDRESS_SIGNING", "BRANCH_TARGET_IDENTIFICATION"];
const linux = ["--binary-format=ELF"];
const windows = ["--platform=Windows"];
const boundaries = writeBoundariesProgram();

// Every setting and flag that the lanes differ in, on and off, for both processors.
const configurations: Configuration[] = [
  { name: "x64-linux", backend: "X86_64", settings: release, flags: linux },
  { name: "x64-linux-no-webassembly", backend: "X86_64", settings: noWebAssembly, flags: linux },
  { name: "x64-linux-assertions", backend: "X86_64", settings: assertions, flags: linux },
  { name: "x64-macos-debug", backend: "X86_64", settings: debug, flags: [] },
  { name: "x64-windows", backend: "X86_64", settings: release, flags: windows },
  { name: "arm64-linux-hardened", backend: "ARM64", settings: [...release, ...branchProtection], flags: linux },
  { name: "arm64-linux-hardened-no-webassembly", backend: "ARM64", settings: [...noWebAssembly, ...branchProtection], flags: linux },
  { name: "arm64-linux-assertions", backend: "ARM64", settings: assertions, flags: linux },
  { name: "arm64-macos-debug", backend: "ARM64", settings: debug, flags: [] },
  { name: "arm64-windows", backend: "ARM64", settings: release, flags: windows },
  { name: "x64-boundaries", backend: "X86_64", settings: ["ADDRESS64"], flags: [], program: boundaries },
  { name: "arm64-boundaries", backend: "ARM64", settings: ["ADDRESS64"], flags: [], program: boundaries },
  { name: "x64-scopes", backend: "X86_64", settings: [], flags: [], program: writeScopesProgram() },
];
const offInEveryLane = ["ARM64E", "RISCV64", "C_LOOP", "TRACING", "JIT_CAGE", "JIT_CAGE_RELAXATION"];
const offForBackend: Record<string, string[]> = { X86_64: ["ARM64", ...branchProtection], ARM64: ["X86_64"] };

function writeWorkFile(name: string, contents: string | BigInt64Array): string {
  const file = join(work, name);
  writeFileSync(file, contents);
  return file;
}

/**
 * LLInt only gets values that fit wherever it may use them (madeUpValue()). This program has the others: it uses the
 * numbers around every power of two, with both signs, in the places where LLInt has a number that comes from C++.
 */
function writeBoundariesProgram(): string {
  const values = new Set([0x5555555555555555n, 0x00ff00ff00ff00ffn, 0x123456789abcdef1n]);
  for (let bit = 0n; bit < 64n; ++bit) {
    for (const delta of bit <= 16n ? [-16n, -8n, -4n, -2n, -1n, 0n, 1n, 8n] : [-1n, 0n, 1n]) {
      for (const sign of [1n, -1n]) values.add(BigInt.asIntN(64, sign * ((1n << bit) + delta)));
    }
  }
  const each = (opcodes: string, ...operands: string[]) => opcodes.split(" ").flatMap(opcode => operands.map(list => `${opcode} ${list}`));
  const branchOperands = ["t0, value, .done", "[t0], value, .done", "value[t0], t1, .done", "t1, value[t0], .done"];
  const lines = [
    "macro use(value, int32, magnitude, pairvOffset)",
    ...each("move addi addp addq andi andp andq ori orp orq xori xorp xorq muli mulp mulq", "value, t0"),
    ...each("lshifti lshiftp lshiftq rshifti rshiftp rshiftq urshifti urshiftp urshiftq", "value & 63, t0"),
    ...each("addi addp addq andi andp andq", "int32, t0, t1", "value, t0, t0"),
    ...each("addi addp andi andq ori xori subi", "value[t0], t1"),
    ...each("addi addq orh", "int32, [t0]", "t1, value[t0]", "t2, value[t0, t1, 8]"),
    "andp t0, int32, t1",
    "mulp int32, t0, t1",
    // risc.rb crashes on the subtraction of a small negative number.
    ...each("subi subp subq", "magnitude, t0", "t0, value, t1"),
    ...each("storep storeq", "value, [t0]"),
    ...each("storeb storeh storei storep storeq", "int32, [t0]", "t1, value[t0]", "t2, value[t0, t1, 8]"),
    ...each("loadb loadbsi loadbsq loadh loadhsi loadhsq loadi loadis loadp loadq leap", "value[t0], t1", "value[t0, t1, 8], t2"),
    ...each("loadf loadd", "value[t0], ft0"),
    ...each("storef stored", "ft0, value[t0]"),
    "loadv value[t0], v0",
    "storev v0, value[t0]",
    "transferp value[t0], value[t1]",
    ...each("loadb loadp leap", "_label + value, t0"),
    ...each("jmp call", "value[t0], value", "value[t0, t1, 8]"),
    ...each("bbeq bbneq bba bbaeq bbb bbbeq btbz btbnz", "t0, int32, .done", "value[t0], int32, .done"),
    ...each("bieq bineq bia biaeq bib bibeq bigt bigteq bilt btiz btinz", ...branchOperands),
    ...each("bpeq bpneq bpa bpaeq bpb bpbeq bpgteq btpz btpnz", ...branchOperands),
    ...each("bqeq bqneq bqa bqaeq bqb bqbeq btqz btqnz", ...branchOperands),
    ...each("bbneq bineq bqneq", "value[t0, t1, 8], t2, .done", "t2, value[t0, t1, 8], .done"),
    ...each("btbz btbnz btiz btinz btpz btpnz btqz btqnz", "value[t0], .done", "value[t0, t1, 8], .done"),
    ...each("btiz btinz btpz btpnz btqz btqnz", "value, t0, .done"),
    ...each("baddis baddiz", "1, value[t0], .done"),
    ...each("cieq cqeq cqneq tiz tqnz", "t0, value, t1"),
    ...each("cbeq cbaeq cpeq tinz", "value[t0], int32, t1"),
    "if ARM64 and ADDRESS64",
    "addlshiftp t0, t1, value & 63, t2",
    ...each("loadpairi loadpairq", "value[t0], t1, t2"),
    ...each("storepairi storepairq", "t1, t2, value[t0]"),
    "loadpaird value[t0], ft0, ft1",
    "storepaird ft0, ft1, value[t0]",
    "loadpairv pairvOffset[t0], ft0, ft1",
    "storepairv ft0, ft1, pairvOffset[t0]",
    "end",
    ".done:",
    "end",
    ...Array.from(values, value => {
      const magnitude = value < 0n ? -value : value;
      // arm64.rb rejects these offsets for a pair of vectors.
      const pairvOffset = magnitude >= 512n && magnitude <= 1024n ? 0n : value;
      return `use(constexpr (${value}), ${BigInt.asIntN(32, value)}, ${magnitude}, ${pairvOffset})`;
    }),
  ];
  return writeWorkFile("boundaries.asm", lines.join("\n") + "\n");
}

/** transform.ts expands macros in another way than transform.rb. These are cases where that could show, and that LLInt does not have. */
function writeScopesProgram(): string {
  return writeWorkFile(
    "scopes.asm",
    `
# A reference in front of the macro that aligns a label does not decide its alignment.
const size = 16
macro table(size)
    aligned _table size
_table:
    ret // A comment.
end
macro slot(name, size)
    aligned _slot_%name% size
    pcrtoaddr _slot_%name%, t0
end
pcrtoaddr _table, t0
table(256)
slot(a, 64)
_slot_a:

# A name is concatenated before it is looked up.
const fooSize = 8
macro loadSize(name)
    const %name%Size = 32
    move %name%Size, t0
end
loadSize(foo)

# An unused const of a nested macro does not declare its label.
macro define(name)
_slow_%name%:
end
macro outer()
    macro inner(name)
        const unused = _slow_%name%
        const target = _fast_%name%
        const used = target
        call _slow_path
        jmp used
    end
    inner(path)
end
outer()

macro neverCalled()
    const base = 0
    loadp [base], t0
end
`,
  );
}

// On Windows, Ruby hashes its inputs without their carriage returns.
const hashesThatDiffer = process.platform === "win32" ? /(hash:) .*/i : /(SettingsExtractor input hash: \w+|input hash: \w+ \w+) \w+/;

/** The lines of a generated file, less the name of its generator and the hash of its generator's sources. */
function comparableLines(file: string): string[] {
  return readFileSync(file, "latin1")
    .replace(/(enerated by \S+)\.(?:rb|ts)\b/, "$1")
    .replace(hashesThatDiffer, "$1")
    .split(/\r?\n/);
}

async function run(cmd: string[], cwd: string): Promise<void> {
  mkdirSync(cwd, { recursive: true });
  const child = Bun.spawn({ cmd, cwd, stdout: "inherit", stderr: "pipe" });
  const [stderr, exitCode] = await Promise.all([child.stderr.text(), child.exited]);
  if (exitCode !== 0) throw new Error(`${cmd.join(" ")}\n${stderr}`);
}

/** Runs each in an empty directory and compares the directories. Returns Ruby's. */
async function compare(name: string, rubyArguments: string[], bunArguments: string[]): Promise<string> {
  const ofRuby = join(work, "ruby", name);
  const ofBun = join(work, "bun", name);
  await run(["ruby", "-r", rubyPrelude, ...rubyArguments], ofRuby);
  await run([process.execPath, ...bunArguments], ofBun);
  const files = new Set([...readdirSync(ofRuby), ...readdirSync(ofBun)]);
  if (files.size === 0) throw new Error(`${name}: nothing was written`);
  for (const file of files) {
    if (!existsSync(join(ofRuby, file)) || !existsSync(join(ofBun, file)))
      throw new Error(`${name}/${file}: only one of the two writes it`);
    const expected = comparableLines(join(ofRuby, file));
    const actual = comparableLines(join(ofBun, file));
    for (let line = 0; line < Math.max(expected.length, actual.length); ++line) {
      if (expected[line] !== actual[line])
        throw new Error(`${name}/${file}:${line + 1}: make the .ts and the .rb agree\n  ruby: ${expected[line]}\n  bun:  ${actual[line]}`);
    }
    console.log(`same ${name}/${file} (${expected.length} lines)`);
  }
  return ofRuby;
}

function compareScript(name: string, script: string, args: string[]): Promise<string> {
  return compare(name, [join(jsc, `${script}.rb`), ...args], [join(jsc, `${script}.ts`), ...args]);
}

/** Both have to fail, with the same message but for the name of the generator in front of it. */
async function compareFailure(name: string, rubyArguments: string[], bunArguments: string[]): Promise<void> {
  const failure = async (directory: string, cmd: string[]) => {
    const cwd = join(work, directory, name);
    mkdirSync(cwd, { recursive: true });
    const child = Bun.spawn({ cmd, cwd, stdout: "inherit", stderr: "pipe" });
    const [stderr, exitCode] = await Promise.all([child.stderr.text(), child.exited]);
    if (exitCode === 0) throw new Error(`${name}: this has to fail\n${cmd.join(" ")}`);
    return stderr.replace(/^(\S+)\.(?:rb|ts)(?=: error: )/, "$1").trimEnd();
  };
  const expected = await failure("ruby", ["ruby", "-r", rubyPrelude, ...rubyArguments]);
  const actual = await failure("bun", [process.execPath, ...bunArguments]);
  if (expected !== actual) throw new Error(`${name}: make the .ts and the .rb agree\n  ruby: ${expected}\n  bun:  ${actual}`);
  console.log(`same ${name} (${expected})`);
}

/** Stands in for the value of a C++ expression. The magnitudes vary, because the backends pick instructions by them. */
function madeUpValue(expression: string): bigint {
  // These have to be small: the scale of an index, what is subtracted from another value, the amount of a shift.
  if (/^sizeof|Log2\(|Shift$/.test(expression)) return 8n;
  const hash = Bun.hash.wyhash(expression);
  return 8n + 8n * BigInt.asUintN([3, 6, 10, 20][Number(hash >> 62n)]!, hash);
}

/** Writes what a compiler would make of the rows of an extractor's table. */
function writeExtractor(name: string, source: string): string {
  const constants = new Map(
    Array.from(source.matchAll(/^constexpr int64_t (\w+) = static_cast<int64_t>\((.*)\);$/gm), m => [m[1]!, m[2]!]),
  );
  const table = BigInt64Array.from(Array.from(source.matchAll(/^(.+),$/gm)), ([, row]) => {
    const expression = constants.get(row!) ?? row!;
    const literal = /^(?:unsigned\()?(-?\d+)\)?$/.exec(expression);
    return literal ? BigInt(literal[1]!) : madeUpValue(expression);
  });
  return writeWorkFile(name, table);
}

async function compareOfflineasm({ name, backend, settings, flags, program }: Configuration, bytecodes: string): Promise<void> {
  const step = async (script: string, before: string[], output: string, after: string[]) => {
    const args = [`-I${bytecodes}/`, program ?? join(jsc, "llint/LowLevelInterpreter.asm"), ...before, output, ...after];
    const text = readFileSync(join(await compareScript(`${name}/${script}`, `offlineasm/${script}`, args), output), "latin1");
    const error = /^#error "Invalid configuration.*/m.exec(text);
    if (error) throw new Error(`${name}: ${error[0]}`);
    return text;
  };

  const desiredSettings = await step("generate_settings_extractor", [], "LLIntDesiredSettings.h", [backend]);
  const onForBackend = configurations.flatMap(other => (other.backend === backend ? other.settings : []));
  const knownSettings = new Set([backend, ...onForBackend, ...offForBackend[backend]!, ...offInEveryLane]);
  const unknown = desiredSettings.match(/(?<=OFFLINE_ASM_)\w+/g)?.find(setting => !knownSettings.has(setting));
  if (unknown) throw new Error(`${name}: add the new setting ${unknown} to a configuration of ${backend}, offForBackend or offInEveryLane`);

  const wanted = [backend, ...settings].sort().join();
  const block = desiredSettings.split("#if").find(
    text =>
      text
        .match(/(?<= OFFLINE_ASM_)\w+/g)
        ?.sort()
        .join() === wanted,
  );
  if (!block) throw new Error(`${name}: LLInt does not have all of the settings ${wanted}`);
  const settingsExtractor = writeExtractor(`${name}.settings`, block);
  const offsets = await step("generate_offset_extractor", [settingsExtractor], "LLIntDesiredOffsets.h", [backend, "normal"]);
  await step("asm", [writeExtractor(`${name}.offsets`, offsets)], "LLIntAssembly.h", ["normal", ...flags]);
}

function fail(error: Error): undefined {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
}

await compareScript("air", "b3/air/opcode_generator", [join(jsc, "b3/air/AirOpcode.opcodes")]).catch(fail);

const preferences = ["--outputDir", ".", join(wtfScripts, "Preferences/UnifiedWebPreferences.yaml")];
const template = join(jsc, "Scripts/PreferencesTemplates/JSCWebPreferenceOptions.h.erb");
await compare(
  "preferences",
  [join(wtfScripts, "GeneratePreferences.rb"), "--frontend", "JavaScriptCore", "--template", template, ...preferences],
  [join(jsc, "Scripts/generate-web-preference-options.ts"), ...preferences],
).catch(fail);

// Every kind of entry that GenerateAtomStrings.rb takes, and every kind of character that it escapes.
const madeUpAtomStrings = `\
# A comment.
- plain
- true # A string to Psych's nodes, and none to YAML.
- a
- string: "not an identifier"
  name: explicitName
- string: aliased
  aliases: [firstAlias, secondAlias]
- string: both
  name: named
  aliases:
    - listedAlias
- string: "$"
  name: dollar
- string: "\\xE9"
  name: eAcute
  aliases: [eWithAcute]
- string: "\\"\\\\\\t\\x7F\\xFF ~"
  name: escaped
- string: caf\u00e9
  name: notEscaped
- string: 'it''s'
  name: singleQuoted
- string: 1.0
  name: onePointZero
`;
// One for each error of GenerateAtomStrings.rb.
const rejectedAtomStrings = {
  "no-list": "string: a\n",
  "no-document": "# Nothing.\n",
  "list-as-entry": "- [a, b]\n",
  "list-as-key": "- [a, b]: c\n",
  "unknown-key": "- string: a\n  nickname: b\n",
  "duplicate-key": "- string: a\n  string: b\n",
  "aliases-without-list": "- string: a\n  aliases: b\n",
  "list-as-alias": "- string: a\n  aliases: [[b]]\n",
  "list-as-string": "- string: [a]\n",
  "no-string": "- name: a\n",
  "empty-string": '- ""\n',
  "wide-character": '- "\\u0100"\n',
  "no-identifier": "- not an identifier\n",
  "duplicate-string": "- a\n- string: a\n  name: b\n",
  "name-without-identifier": "- string: a\n  name: 1a\n",
  "reserved-name": "- string: a\n  name: empty\n",
  "duplicate-name": "- a\n- string: b\n  aliases: [a]\n",
};
const atomStrings = join(wtfScripts, "GenerateAtomStrings");
const bothAtomStrings = (args: string[]): [string[], string[]] => [
  [`${atomStrings}.rb`, ...args],
  [`${atomStrings}.ts`, ...args],
];
const atomStringsOf = (input: string) => bothAtomStrings(["--input", input, "--header", "AtomStrings.h", "--data", "AtomStringsData.h"]);
await compare("atom-strings", ...atomStringsOf(resolve(wtfScripts, "../wtf/text/AtomStrings.yaml"))).catch(fail);
await compare("atom-strings-made-up", ...atomStringsOf(writeWorkFile("AtomStrings.yaml", madeUpAtomStrings))).catch(fail);
for (const [name, yaml] of Object.entries(rejectedAtomStrings))
  await compareFailure(`atom-strings-${name}`, ...atomStringsOf(writeWorkFile(`${name}.yaml`, yaml))).catch(fail);
for (const [index, missing] of ["input", "header", "data"].entries()) {
  const given = ["--input", "a", "--header", "b"].slice(0, 2 * index);
  await compareFailure(`atom-strings-without-${missing}`, ...bothAtomStrings(given)).catch(fail);
}

const bytecodes = await compareScript("bytecodes", "generator/main", [
  join(jsc, "bytecode/BytecodeList.rb"),
  ...["--wasm_json", join(jsc, "wasm/wasm.json")],
  ...["--bytecodes_h", "Bytecodes.h"],
  ...["--init_bytecodes_asm", "InitBytecodes.asm"],
  ...["--bytecode_structs_h", "BytecodeStructs.h"],
  ...["--bytecode_indices_h", "BytecodeIndices.h"],
  ...["--bytecode_dumper", "BytecodeDumperGenerated.cpp"],
]).catch(fail);

if (bytecodes) {
  const queue = configurations.values();
  await Promise.all(
    Array.from({ length: availableParallelism() }, async () => {
      for (const configuration of queue) await compareOfflineasm(configuration, bytecodes).catch(fail);
    }),
  );
}

if (process.exitCode) console.error(`The outputs are kept in ${work}/ruby and ${work}/bun`);
else rmSync(work, { recursive: true });
