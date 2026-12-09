"use dough";
// From V8CpuProfiler.cpp. js/profiles.js makes the tree.
import { u64, wrapU64 } from "dough";
import { foreignView } from "dough/foreign";
import * as E from "../../index.ts";
import type { JS } from "../../index.ts";
import { builtin } from "../builtins.ts";
import { local, textOf } from "./env.ts";
import { allocate, at, C, libc, low, peek, peek32, poke, poke32 } from "./memory.ts";
import { clock } from "./uv.ts";
import { localOf } from "./v8-handles.ts";
import { plain, textIn } from "./v8-rows.ts";

class Session {
  readonly began: number = Date.now() * 1000;

  constructor(
    readonly id: u32,
    readonly title: string,
    readonly keepsSamples: boolean,
  ) {}
}

class Profiler {
  sessions: Session[] = [];
  lastId: u32 = 0;
}

const profilers = new Map<u64, Profiler>();
/** From the time of day to that of `TimeTicks` */
let shift: number = 0;

/** All of it is in one block. */
const enum Profile {
  Title = 0,
  Start = 8,
  End = 16,
  Count = 24,
  /** For each the node and the time */
  Samples = 32,
  Root = 40,
}

const enum Node {
  Name = 0,
  Url = 8,
  Children = 16,
  /** For each the line and the count */
  Ticks = 24,
  Script = 32,
  Line = 36,
  Column = 40,
  Hits = 44,
  CountOfChildren = 48,
  CountOfTicks = 52,
  Size = 56,
}

const numbersIn = (list: JS): number[] => E.listOf(list).map(n => 0 + E.toNumber(n));

/** `tree` has the nodes, the numbers of nodes and the times of the samples, and the end. */
function layOut(session: Session, tree: JS): u64 {
  const nodes = E.listOf(E.getV(tree, 0)).map(node => E.listOf(node));
  const samples = session.keepsSamples ? numbersIn(E.getV(tree, 1)) : [];
  const texts = [session.title, ...nodes.flatMap(node => [E.toStr(node[0]), E.toStr(node[1])])].map(text => new TextEncoder().encode(text + "\0"));
  const lists = nodes.flatMap(node => [numbersIn(node[3]), numbersIn(node[4])]);
  const words = lists.reduce<int>((sum, list) => sum + list.length, samples.length);
  const bytes = texts.reduce<int>((sum, text) => sum + text.length, Profile.Root + nodes.length * Node.Size + words * 8);
  const made = allocate(local.common, u64(bytes));
  const nodeAt = (n: number): u64 => at(made, (Profile.Root + n * Node.Size) >>> 0);
  let end = nodeAt(nodes.length);
  const take = (length: int): u64 => {
    const from = end;
    end = wrapU64(end + u64(length));
    return from;
  };
  const time = (n: number): u64 => u64(Math.max(Math.trunc(n + shift), 0) as int);
  poke(made, Profile.Start, time(session.began));
  poke(made, Profile.End, time(E.toNumber(E.getV(tree, 2))));
  poke(made, Profile.Count, u64(samples.length >>> 1));
  poke(made, Profile.Samples, end);
  samples.forEach((n, i) => poke(take(8), 0, (i & 1) === 0 ? nodeAt(n) : time(n)));
  nodes.forEach((node, n) => {
    const it = nodeAt(n);
    const children = lists[n * 2];
    const ticks = lists[n * 2 + 1];
    numbersIn(node[2]).forEach((each, i) => poke32(it, (Node.Script + i * 4) >>> 0, each >>> 0));
    poke32(it, Node.CountOfChildren, children.length);
    poke32(it, Node.CountOfTicks, ticks.length >>> 1);
    poke(it, Node.Children, end);
    for (const child of children) poke(take(8), 0, nodeAt(child));
    poke(it, Node.Ticks, end);
    for (const each of ticks) poke32(take(4), 0, each >>> 0);
    take(ticks.length * 4);
  });
  texts.forEach((text, i) => {
    poke(i === 0 ? made : nodeAt((i - 1) >>> 1), i === 0 ? Profile.Title : ((i - 1) & 1) * 8, end);
    foreignView(take(text.length), text.length).set(text);
  });
  return made;
}

const isAnyOn = (): boolean => [...profilers.values()].some(p => p.sessions.length > 0);

function start(self: u64, title: u64, keepsSamples: u64): u64 {
  const [p, name] = [profilers.get(self)!, textIn(title)];
  const running = p.sessions.find(s => s.title === name);
  if (running !== undefined) return u64(running.id) | (1n << 32n);
  p.sessions.push(new Session(++p.lastId, name, (keepsSamples & 255n) !== 0n));
  E.invoke0(builtin("internal/profiles"), "startForAddon");
  return u64(p.lastId);
}

function stop(p: Profiler, session: Session | undefined): u64 {
  if (session === undefined) return 0n;
  p.sessions = p.sessions.filter(s => s !== session);
  return layOut(session, E.call2(E.getV(builtin("internal/profiles"), "treeForAddon"), undefined, session.began, isAnyOn()));
}

function ofSample(self: u64, index: u64, offset: u32): u64 {
  return u64(low(index)) < peek(self, Profile.Count) ? peek(peek(self, Profile.Samples), low(index) * 16 + offset) : 0n;
}

function copyTicks(self: u64, to: u64, room: u64): u64 {
  const [count, ticks] = [peek32(self, Node.CountOfTicks), peek(self, Node.Ticks)];
  if (low(room) < count) return 0n;
  for (let i = 0; i < count; i++) {
    poke(to, i * 12, u64(peek32(ticks, i * 8)));
    poke32(to, i * 12 + 8, peek32(ticks, i * 8 + 4));
  }
  return 1n;
}

export function defineProfiler(): void {
  plain("_ZN2v811CpuProfiler3NewEPNS_7IsolateENS_22CpuProfilingNamingModeENS_23CpuProfilingLoggingModeE", () => {
    const made = allocate(local.common, 8n);
    profilers.set(made, new Profiler());
    shift ||= Number(clock(local.common) / 1000n) - Date.now() * 1000;
    return made;
  });
  plain("_ZN2v811CpuProfiler7DisposeEv", self => {
    const p = profilers.get(self)!;
    while (p.sessions.length > 0) libc(local.common, C.Free, stop(p, p.sessions[0]));
    profilers.delete(self);
    return libc(local.common, C.Free, self);
  });
  plain(
    "_ZN2v811CpuProfiler5StartENS_5LocalINS_6StringEEENS_16CpuProfilingModeEbj",
    (self, title, mode, keepsSamples) => start(self, title, keepsSamples),
  );
  plain(
    "_ZN2v811CpuProfiler14StartProfilingENS_5LocalINS_6StringEEENS_16CpuProfilingModeEbj",
    (self, title, mode, keepsSamples) => start(self, title, keepsSamples) >> 32n,
  );
  plain("_ZN2v811CpuProfiler14StartProfilingENS_5LocalINS_6StringEEEb", (self, title, keepsSamples) => start(self, title, keepsSamples) >> 32n);
  plain("_ZN2v811CpuProfiler4StopEj", (self, id) => {
    const p = profilers.get(self)!;
    return stop(p, p.sessions.find(s => s.id === low(id)));
  });
  plain("_ZN2v811CpuProfiler13StopProfilingENS_5LocalINS_6StringEEE", (self, title) => {
    const [p, name] = [profilers.get(self)!, textIn(title)];
    return stop(p, name === "" ? p.sessions.at(-1) : p.sessions.find(s => s.title === name));
  });
  plain("_ZN2v810CpuProfile6DeleteEv", self => libc(local.common, C.Free, self));
  plain("_ZNK2v810CpuProfile14GetTopDownRootEv", self => at(self, Profile.Root));
  plain("_ZNK2v810CpuProfile9GetSampleEi", (self, index) => ofSample(self, index, 0));
  plain("_ZNK2v810CpuProfile18GetSampleTimestampEi", (self, index) => ofSample(self, index, 8));
  plain("_ZNK2v814CpuProfileNode12GetLineTicksEPNS0_8LineTickEj", copyTicks);
  plain(
    "_ZNK2v814CpuProfileNode8GetChildEi",
    (self, index) => (low(index) < peek32(self, Node.CountOfChildren) ? peek(peek(self, Node.Children), low(index) * 8) : 0n),
  );
  const word = (name: string, offset: u32): void => plain(name, self => peek(self, offset));
  const half = (name: string, offset: u32): void => plain(name, self => u64(peek32(self, offset)));
  const text = (name: string, offset: u32): void => plain(name, self => localOf(textOf(peek(self, offset))));
  word("_ZNK2v810CpuProfile12GetStartTimeEv", Profile.Start);
  word("_ZNK2v810CpuProfile10GetEndTimeEv", Profile.End);
  word("_ZNK2v810CpuProfile15GetSamplesCountEv", Profile.Count);
  word("_ZNK2v814CpuProfileNode18GetFunctionNameStrEv", Node.Name);
  text("_ZNK2v810CpuProfile8GetTitleEv", Profile.Title);
  text("_ZNK2v814CpuProfileNode15GetFunctionNameEv", Node.Name);
  text("_ZNK2v814CpuProfileNode21GetScriptResourceNameEv", Node.Url);
  half("_ZNK2v814CpuProfileNode11GetScriptIdEv", Node.Script);
  half("_ZNK2v814CpuProfileNode13GetLineNumberEv", Node.Line);
  half("_ZNK2v814CpuProfileNode15GetColumnNumberEv", Node.Column);
  half("_ZNK2v814CpuProfileNode11GetHitCountEv", Node.Hits);
  half("_ZNK2v814CpuProfileNode16GetChildrenCountEv", Node.CountOfChildren);
  half("_ZNK2v814CpuProfileNode15GetHitLineCountEv", Node.CountOfTicks);
}
