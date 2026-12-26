// Checks the runtime's C++ against what a callback, a getter or a valueOf can do: bun test/reentry.ts <build directory>
//
// The program's code may shorten any array, and move any elements or slots. So behind a call that can reach such code,
// no earlier pointer to those may be used, no element before the length has been read again, and no earlier position of a slot.
// reentry.txt has the exceptions, each with its reason. And what the emitter takes to be quiet must not reach such code at all.
//
// This compiles a copy whose macros call markers, and follows the LLVM IR of that. It does not see the engine calling back.

import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { NEVER_THROWS } from "../src/parts/emit";
import { scratch } from "./fuzzers/parts/batch";

const MARKED: Record<string, string> = {
  "DATA(p)": "mark_pointer((u64)(p))",
  "PROPERTIES(s)": "((Property*)mark_pointer((u64)(s)))",
  "LEN(p)": "(*(u32*)mark_length((u64)(p)))",
  "ELEMENT(a, n)": "UNTYPED(V, mark_element((u64)(a), n))",
  "SLOT(b, n)": "UNTYPED(V, mark_slot((u64)(b), n))",
};
function compile() {
  using copy = scratch();
  const commands = JSON.parse(readFileSync(`${process.argv[2]}/compile_commands.json`, "utf8"));
  const { file, directory: cwd, arguments: all } = commands.find((c: any) => c.file.endsWith("/BunStaticTier.cpp"));
  cpSync(`${dirname(file)}/static_tier`, copy.file("static_tier"), { recursive: true });
  const unseen = new Set(Object.keys(MARKED));
  for (const header of new Bun.Glob("*.h").scanSync({ cwd: copy.file("static_tier"), absolute: true })) {
    const mark = (line: string, name: string) => (unseen.delete(name) ? `#define ${name} ${MARKED[name]}` : line);
    writeFileSync(header, readFileSync(header, "utf8").replace(/^#define (\w+\(.*?\)) .*/gm, mark));
  }
  if (unseen.size) throw new Error(`no macro ${[...unseen]}`);
  const markers =
    'extern "C" char *mark_pointer(long), *mark_length(long), *mark_element(long, long), *mark_slot(long, long);';
  const table = `namespace Bun::StaticTier {\n#define X(name, _) void* entry_##name asm("entry." #name) = (void*)Fast::name;\nRUNTIME_FUNCTIONS(X) }`;
  writeFileSync(copy.file("main.cpp"), markers + readFileSync(file, "utf8") + table);
  const flags = ["-O1", "-w", "-gline-tables-only", "-fno-lto", "-S", "-emit-llvm", "-o", "-", copy.file("main.cpp")];
  const { success, stdout } = Bun.spawnSync([...all.slice(0, all.indexOf("-include-pch")), ...flags], {
    cwd,
    stderr: "inherit",
  });
  if (!success) throw new Error("cannot compile the runtime");
  return `${stdout}`;
}
const ir = compile();

interface Instruction {
  text: string;
  result?: string;
  op: string;
  callee?: string;
  operands: string[];
  next: Instruction[];
  /** The label of its block. */
  block: string;
}
const functions = new Map<string, { head: string; all: Instruction[]; by: Map<string | undefined, Instruction> }>();
for (const [, name, head, body] of ir.matchAll(/^define [^@]*(@[^(]+)(\(.*)\n([^]*?)^}/gm)) {
  if (!name.includes("StaticTier") || name.includes("7Checked")) continue;
  const [all, starts] = [[] as Instruction[], new Map<string, number>()];
  let block = "";
  for (const text of body.replace(/\n(    |  \])/g, " ").split("\n")) {
    if (/^\S+:/.test(text)) starts.set((block = "%" + text.split(":")[0]), all.length);
    const [, result, op, rest] = /^  (?:(%\S+) = )?(?:\w*tail )?(\w+)(.*)/.exec(text) ?? [];
    const callee = op === "call" ? /([@%][^ (]+)\(/.exec(rest)?.[1] : undefined;
    if (op) all.push({ text, result, op, callee, operands: rest.match(/%[\w.]+/g) ?? [], next: [], block });
  }
  all.forEach((i, n) => {
    const targets = Array.from(i.text.matchAll(/label (%[\w.]+)/g), ([, label]) => all[starts.get(label)!]);
    i.next = all[n + 1]?.block === i.block ? [all[n + 1]] : targets;
  });
  functions.set(name, { head, all, by: new Map(all.map(i => [i.result ?? "", i])) });
}
const metadata = new Map(ir.matchAll(/^(!\d+) = (.*)/gm).map(([, id, text]) => [id, text]));
const follow = (text: string, field: string) => metadata.get(new RegExp(`${field} (!\\d+)`).exec(text)?.[1]!);
/** The functions that it is inlined in, from the outermost. */
function placesOf({ text }: Instruction) {
  const places: { name: string; at: string }[] = [];
  for (let at = follow(text, "!dbg"); at; at = follow(at, "inlinedAt:")) {
    let scope = at;
    while (!scope.includes("DISubprogram")) scope = follow(scope, "scope:")!;
    const file = basename(/"(.*?)"/.exec(follow(scope, "file:")!)![1]);
    places.unshift({ name: /name: "~?(\w+)/.exec(scope)?.[1]!, at: `${file}:${/line: (\d+)/.exec(at)![1]}` });
  }
  return places;
}

type Definitions = Map<string | undefined, Instruction>;
/** Without conversions. */
function origin(value: string, by: Definitions): string {
  const i = by.get(value);
  const converts =
    i && (/^(inttoptr|ptrtoint|[sz]ext|trunc|freeze)$/.test(i.op) || /= and .*, 4294967295/.test(i.text));
  return converts ? origin(i.operands[0], by) : value;
}
/** By function, a call through which it reaches the program's code. */
const reenters = new Map<string, Instruction>();
function runsCode(i: Instruction, by: Definitions) {
  // That is a copy of the build's process, which exits instead of returning.
  if (i.callee?.includes("leave_step")) return false;
  // These only borrow the other stack for its collector, under which no JavaScript may run.
  if (i.callee?.includes("end_joint") || i.callee?.includes("collect_jointly")) return false;
  // They would only run code to complain that the bridge's table of ids is no Map.
  if (i.callee?.includes("sync_date") || i.callee?.includes("note_shared_reaction")) return false;
  if (!i.callee || i.callee[0] === "@") return reenters.has(i.callee!) || !!i.callee?.includes("switchStack");
  // The header of the image has the code that visits and frees objects, a matcher only reads, and "url_part" calls C++.
  const load = by.get(origin(i.callee, by));
  return (
    by.get(i.callee)?.op === "inttoptr" &&
    !(load?.op === "load" && !load.operands.length) &&
    !placesOf(i).some(({ name }) => /^(re_|search$|url_part$)/.test(name))
  );
}
for (let size = -1; size < (size = reenters.size);)
  for (const [name, { all, by }] of functions) {
    const call = !reenters.has(name) && all.find(i => runsCode(i, by));
    if (call) reenters.set(name, call);
  }

const findings = new Map<string, string>();
for (const [, name, symbol] of ir.matchAll(/^@entry\.part_(\w+) = .* ptr (@[^,]+)/gm)) {
  const chain: string[] = [];
  for (let call = reenters.get(symbol); call; call = reenters.get(call.callee!))
    chain.push(...placesOf(call).map(p => p.name));
  if (NEVER_THROWS.test(name) && chain.length) findings.set(`quiet ${name}`, chain.join(" > "));
}
/** What control can get to from there. It does not go past what "ends". */
function behind(start: Instruction, ends: (i: Instruction) => boolean) {
  const reached = new Set(start.next);
  for (const i of reached) if (!ends(i)) for (const next of i.next) reached.add(next);
  return reached;
}
for (const name of reenters.keys()) {
  const { all, by, head } = functions.get(name)!;
  const calls = all.filter(i => runsCode(i, by));
  // Code that has been merged has lost its place.
  const first = { name: /name: "~?(\w+)/.exec(follow(head, "!dbg")!)![1] };
  function report(kind: string, call: Instruction, use: Instruction) {
    const [from, to] = [call, use].map(placesOf);
    const parting = Math.max(
      from.findIndex((place, n) => place.at !== to[n]?.at || n === to.length - 1 || call === use),
      0,
    );
    const { name } =
      (from.length && to.length ? from.slice(0, parting + 1) : [first]).findLast(({ name }) => name !== "operator") ??
      first;
    findings.set(`${kind} ${name}`, `${to.at(parting)?.at} follows the call at ${from.at(parting)?.at}`);
  }
  const pointers = new Set(all.filter(i => /^@mark_(pointer|element|slot)/.test(i.callee!)).map(i => i.result!));
  const derives = (i: Instruction) => /^(getelementptr|phi|select|inttoptr|ptrtoint|add|freeze)$/.test(i.op);
  for (const pointer of pointers)
    for (const i of all) if (derives(i) && i.operands.includes(pointer)) pointers.add(i.result!);
  for (const call of calls) {
    /** The uses of a value that it has outlived. A phi uses it at the end of an earlier block. */
    function lateUses(value: string) {
      const reached = [...behind(call, i => i.result === value)];
      const passes = (phi: Instruction) =>
        reached.some(
          i =>
            i.op !== "phi" &&
            i.next.some(to => to.block === phi.block && to.op === "phi") &&
            phi.text.includes(`[ ${value}, ${i.block} ]`),
        );
      return all.filter(i => i.operands.includes(value) && (i.op === "phi" ? passes(i) : reached.includes(i)));
    }
    for (const pointer of pointers)
      for (const use of lateUses(pointer)) if (use.op !== "icmp") report("pointer", call, use);
    // That is the rare half of "call_on", and does no more with the arguments than the half that is in line.
    const onlyCalls = call.callee?.includes("call_at_limit");
    if (!onlyCalls && call.operands.some(value => pointers.has(value))) report("argument", call, call);
    for (const access of all) {
      if (!/^@mark_(pointer|element|slot)/.test(access.callee!)) continue;
      const [owner, position] = access.operands.map(value => origin(value, by));
      const measures = (i: Instruction) => i.callee === "@mark_length" && origin(i.operands[0], by) === owner;
      if (access.callee !== "@mark_slot") {
        if (behind(call, i => i.result === owner || measures(i)).has(access)) report("element", call, access);
      } else if (position && behind(call, i => i.result === position).has(access)) report("slot", call, access);
    }
  }
}

const excused = new Set(readFileSync(`${import.meta.dir}/reentry.txt`, "utf8").match(/^\w+ \S+(?=: )/gm));
for (const [key, detail] of findings)
  if (!excused.delete(key)) (console.log(`${key}: ${detail}`), (process.exitCode = 1));
for (const key of excused) console.log(`${key} needs no exception`);
console.log(`${reenters.size} of ${functions.size} functions can run the program's code`);
