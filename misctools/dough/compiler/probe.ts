// Asks the C++ compiler and rustc where everything is.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { Program } from "./program.ts";

function askClang(p: Program, build: string) {
  const source = p.probeSource(),
    cache = `${build}/dough-probe-${Bun.hash(source + statSync(`${build}/obj/src/jsc/bindings/BunAOTRuntime.cpp.o`, { throwIfNoEntry: false })?.mtimeMs + ["packages/bun-usockets/src/internal/eventing/epoll_kqueue.h", "packages/bun-uws/src/HttpContextData.h", "src/jsc/bindings/ZigGlobalObject.h"].map(h => statSync(`${build}/../../${h}`).mtimeMs)).toString(36)}`;
  if (!existsSync(cache)) {
    const entry = JSON.parse(readFileSync(`${build}/compile_commands.json`, "utf8")).find((e: any) =>
      e.file.endsWith("bindings/ServerRouteList.cpp"),
    );
    const flags: string[] = (
      entry.arguments ?? entry.command.split(" ").map((s: string) => s.replaceAll("\\", ""))
    ).filter(
      (s: string) =>
        !/^-(c|g.*|O.|Werror.*|flto.*|fsanitize=(?!address).*|fprofile.*|fwhole.*)$|ServerRouteList/.test(s),
    );
    writeFileSync(`${build}/dough-probe.cpp`, source);
    const cc = Bun.spawnSync(
      [
        ...flags,
        "-O1",
        "-w",
        "-fno-access-control",
        "-fuse-ld=lld",
        "-Wl,--unresolved-symbols=ignore-all",
        "-Wl,--gc-sections",
        "-no-pie",
        `${build}/dough-probe.cpp`,
        "-o",
        `${build}/dough-probe`,
      ],
      { cwd: entry.directory },
    );
    if (cc.exitCode) throw new Error(cc.stderr.toString());
    const run = Bun.spawnSync([`${build}/dough-probe`]);
    if (run.exitCode !== 0) throw new Error("the probe has crashed");
    writeFileSync(cache, run.stdout);
  }
  const values = readFileSync(cache, "utf8").trim().split("\n");
  p.questions()
    .filter(q => q[0] === "c")
    .forEach((q, i) => p.facts.set(`c:${q[1]}`, BigInt(values[i])));
}

type Die = { tag: string; name?: string; type?: string; at: number; size?: number; value?: bigint; kids: Die[] };
/** The debug information of a crate that does no more than name the types has their private fields too. A question is `crate::Type.field.field`, or that behind `size` or `tag`. */
function askRustc(p: Program, build: string) {
  const questions = p
      .questions()
      .filter(q => q[0] === "rust")
      .map(q => q[1]),
    split = (q: string) => /^(size |tag )?([\w:]+)\.?(.*)$/.exec(q)!,
    types = [...new Set(questions.map(q => split(q)[2]))];
  const units = `${build}/rust-target/units`,
    unit = (crate: string) =>
      JSON.parse(
        readFileSync(
          `${units}/${
            readdirSync(units)
              .filter(f => f.startsWith(`${crate}-`))
              .sort((a, b) => statSync(`${units}/${b}`).mtimeMs - statSync(`${units}/${a}`).mtimeMs)[0]
          }`,
          "utf8",
        ),
      ),
    u = unit("bun_runtime"),
    args: string[] = [];
  for (let i = 0; i < u.args.length; i++) {
    const a: string = u.args[i];
    if (
      /^--(crate-name|crate-type|out-dir|extern)$/.test(a) ||
      (a === "-C" &&
        /^(debuginfo|extra-filename|metadata|opt-level|linker-plugin|split-|incremental|profile)/.test(u.args[i + 1]))
    ) {
      if (a === "--extern" && /^[\w,]+:/.test(u.args[i + 1])) args.push(a, u.args[i + 1]);
      i++;
    } else if (!/\.rs$|^--(emit|error-format|json|deny|allow|warn|forbid)|^-C(linker-plugin|profile)/.test(a))
      args.push(a);
  }
  writeFileSync(
    `${build}/dough-probe.rs`,
    `#![allow(warnings)]\n${types.map((t, i) => `#[unsafe(no_mangle)] pub fn t${i}(it: &${t}) {}`).join("\n")}\n`,
  );
  const cc = Bun.spawnSync(
    [
      u.rustc,
      "--crate-name=probe",
      "--crate-type=lib",
      `${build}/dough-probe.rs`,
      `--emit=obj=${build}/dough-probe.o`,
      "-Cdebuginfo=2",
      "-Copt-level=0",
      ...[...new Set(types.map(t => t.split("::")[0]))].flatMap(c => ["--extern", `${c}=${unit(c).rmeta}`]),
      ...args,
    ],
    { cwd: u.cwd, env: { ...process.env, ...u.env } },
  );
  if (cc.exitCode) throw new Error(cc.stderr.toString());
  const all = new Map<string, Die>(),
    open: Die[] = [{ tag: "", at: 0, kids: [] }];
  let die = open[0];
  for (const line of Bun.spawnSync([`${u.env.CC.replace(/clang$/, "")}llvm-dwarfdump`, `${build}/dough-probe.o`])
    .stdout.toString()
    .split("\n")) {
    const head = /^(0x[0-9a-f]+):( +)DW_TAG_(\w+)/.exec(line),
      attr = /^ +DW_AT_(\w+)\t\((.*)\)$/.exec(line);
    if (head) {
      const depth = (head[2].length + 1) / 2;
      die = { tag: head[3], at: 0, kids: [] };
      open[depth - 1].kids.push(die);
      open[depth] = die;
      all.set(head[1], die);
    } else if (attr?.[1] === "name") die.name = attr[2].slice(1, -1);
    else if (attr?.[1] === "type") die.type = attr[2].split(" ")[0];
    else if (attr?.[1] === "data_member_location") die.at = Number(attr[2]);
    else if (attr?.[1] === "byte_size") die.size = Number(attr[2]);
    else if (attr?.[1] === "discr_value" || attr?.[1] === "const_value") die.value = BigInt(attr[2]);
  }
  const typeOf = (d: Die) => all.get(d.type!)!,
    members = (t: Die) => t.kids.filter(k => k.tag === "member"),
    variants = (t: Die) => t.kids.find(k => k.tag === "variant_part")?.kids.filter(k => k.tag === "variant") ?? [];
  for (const q of questions) {
    const [, how, type, path] = split(q),
      named = [...all.values()].find(d => d.tag === "subprogram" && d.name === `t${types.indexOf(type)}`)!;
    let t = typeOf(typeOf(named.kids.find(k => k.tag === "formal_parameter")!)),
      at = 0,
      tag: bigint | undefined;
    for (const name of path ? path.split(".") : [])
      for (;;) {
        const plain = t.kids.find(k => k.tag === "enumerator" && k.name === name);
        if (plain) {
          tag = plain.value;
          break;
        }
        const v = variants(t).find(v => v.kids[0].name === name),
          m = v?.kids[0] ?? members(t).find(m => m.name === name),
          only = members(t).filter(m => typeOf(m).size);
        if (m) {
          at += m.at;
          t = typeOf(m);
          tag = v?.value;
          break;
        }
        // A cell is what is in it.
        if (only.length !== 1) throw new Error(`${q}: ${t.name} has no ${name}`);
        at += only[0].at;
        t = typeOf(only[0]);
      }
    p.facts.set(`rust:${q}`, how === "tag " ? tag! : BigInt(how ? (t.size ?? 8) : at));
  }
}

export function probe(p: Program, build: string) {
  const asked = (lang: string) => p.questions().some(q => q[0] === lang);
  if (asked("c")) askClang(p, build);
  if (asked("rust")) askRustc(p, build);
  p.checkSizes();
}
