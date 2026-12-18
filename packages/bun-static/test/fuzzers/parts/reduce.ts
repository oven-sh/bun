// Makes findings small: bun test/fuzzers/parts/reduce.ts <finding.json>...
// Each file is replaced. Many candidates share a build. With AGAIN=1 it only says which still fail.

import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { compare, type Finding, type Mode } from "./batch";
import type { Case } from "./programs";
import { edited, guarded, reductions, type Edit } from "./syntax";

export interface Saved extends Finding {
  mode: Mode;
  case: Case;
}
function isValid(text: string) {
  try {
    return !!guarded(text) && text.includes("function run_$");
  } catch {}
}

export async function reduce(saved: Saved): Promise<Saved | undefined> {
  const failing = async (texts: string[], mode = saved.mode, plan = saved.plan) =>
    (
      await compare(
        texts.map(text => ({ ...saved.case, text })),
        mode,
        [plan],
      )
    ).filter(f => f.kind === saved.kind);
  const plain: Mode = { flags: saved.mode.flags.filter(f => f === "--check"), isSloppy: saved.mode.isSloppy };
  let first: Finding | undefined;
  for (const mode of process.env.AGAIN ? [saved.mode] : [plain, saved.mode]) {
    [first] = await compare([saved.case], mode, [{ ...saved.plan, change: -1 }, saved.plan]);
    if (first && (saved = { ...saved, ...first, mode })) break;
  }
  if (!first || process.env.AGAIN) return first && saved;
  const hopeless = new Set<string>();
  const nameOf = (text: string, [start, end, other]: Edit) =>
    text.slice(Math.max(0, start - 8), end + 4) + "\0" + other;
  const size = saved.kind === "build" ? 1 : Math.max(40, Math.min(250, 400e3 / saved.case.text.length));
  for (const end = performance.now() + 60e3 * Number(process.env.MINUTES ?? 4); performance.now() < end;) {
    const { text } = saved.case;
    const edits = reductions(text)
      .values()
      .filter(e => !hopeless.has(nameOf(text, e)) && isValid(edited(text, [e])))
      .take(size)
      .toArray();
    if (!edits.length) break;
    const found = (await failing(edits.map(e => edited(text, [e])))).sort((a, b) => a.index - b.index);
    const good = found.map(f => edits.at(f.index)!);
    for (const e of edits) if (!good.includes(e)) hopeless.add(nameOf(text, e));
    if (!good.length) continue;
    const apart: Edit[] = [];
    for (const e of good)
      if (apart.every(([start, end]) => e[1] <= start || e[0] >= end) && isValid(edited(text, [...apart, e])))
        apart.push(e);
    const texts = apart
      .flatMap((e, n) => [apart.slice(0, n + 1), apart.filter(o => o !== e), apart.filter(() => Math.random() < 0.7)])
      .map(some => edited(text, some))
      .filter(t => t.length < text.length);
    const more = apart.length > 1 ? await failing(texts) : [];
    const [best] = more.sort((a, b) => texts[a.index].length - texts[b.index].length);
    const smaller = best ? texts[best.index] : edited(text, [good[0]]);
    saved = { ...saved, ...(best ?? found[0]), case: { ...saved.case, text: smaller } };
  }
  return saved;
}
export function describe({ kind, mode, plan, detail, case: { text, kinds } }: Saved) {
  const params = text.match(/run_\$\((.*?)\)/)![1];
  const used = params
    .split(", ")
    .flatMap((v, n) => (text.split(new RegExp(v + "\\b")).length > 2 ? `${v}: ${kinds[n]}` : []));
  const short = text
    .replace(`run_$(${params})`, `run(${used.join(", ")})`)
    .replace(/\s+/g, " ")
    .replaceAll("_$", "");
  const how = [
    kind,
    ...mode.flags,
    mode.profile,
    mode.isSloppy && "sloppy",
    plan.change >= 0 && "change " + plan.change,
  ];
  return `${how.filter(Boolean).join(" ")}\n${short.slice(0, 700)}\n${detail}`;
}
/** Findings that have become the same but for their names are one. */
export const signatureOf = (saved: Saved) => saved.kind + saved.case.text.replace(/v\d+(_\$)?|[\s()]/g, "");

if (import.meta.main) {
  const [files, seen] = [process.argv.slice(2).values(), new Set<string>()];
  const work = async () => {
    for (const file of files) {
      const small = await reduce(JSON.parse(readFileSync(file, "utf8")));
      if (small) writeFileSync(file, JSON.stringify(small));
      if (!small) console.log(file, "passes");
      else if (seen.size < seen.add(signatureOf(small)).size) console.log(file, describe(small));
    }
  };
  await Promise.all(Array.from({ length: Number(process.env.JOBS ?? availableParallelism()) }, work));
}
