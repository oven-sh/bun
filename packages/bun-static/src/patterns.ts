// Translates the patterns that are known during the build from the instructions of regexp.js to C.

import type { Image } from "./image";

// In the order of regexp.js and text.h.
const [
  MATCH,
  CHAR,
  RUN,
  FORK,
  FORK_LAZY,
  JUMP,
  SAVE,
  UNSET,
  PROGRESS,
  START,
  END,
  BOUNDARY,
  BACKREF,
  LOOK,
  PEEK,
  STEP,
  POINT,
] = Array(17).keys();
const MAX_INSTRUCTIONS = 1500;
const MAX_TOTAL_INSTRUCTIONS = 20000;

const sizeAt = (code: Int32Array, pc: number) =>
  code[pc] === RUN || code[pc] === POINT ? code[pc + 1] : code[pc] === LOOK ? 3 : 2;
const overlap = (a: number[], b: number[]) =>
  a.some((lo, i) => !(i & 1) && b.some((from, j) => !(j & 1) && from <= a[i + 1] && lo <= b[j + 1]));

export function compilePatterns(image: Image): string {
  const { objects, snapshot } = image.plan.inference;
  const [Pattern, firstCharacters, runOf] = ["Pattern", "firstCharacters", "runOf"].map(name => snapshot.prelude(name));

  const tests = new Map<string, string>();
  function inSet(ranges: number[]): string {
    const run: number[] = runOf(ranges);
    const sorted = run.slice(12);
    if (sorted.length === 2) return `(c-${sorted[0]}<=${sorted[1] - sorted[0]})`;
    if (!tests.has(`${sorted}`)) {
      const table = Uint8Array.from({ length: 256 }, (_, c) => (run[4 + (c >> 5)] >> c) & 1);
      const wide = !(sorted.at(-1)! > 255) ? "0" : `in_wide_set((i32*)${image.array(run)},c)`;
      tests.set(`${sorted}`, `(LIKELY(c<256)?((u8*)${image.array(new Uint32Array(table.buffer))})[c]:${wide})`);
    }
    return tests.get(`${sorted}`)!;
  }
  const nextIs = (ranges: number[]) => `(at<length&&(c=UNIT(at),${inSet(ranges)}))`;

  function matcher(code: Int32Array, positions: number[]): string {
    const resumed = new Set<string>();
    const looks: number[] = [];
    const push = (label: string, at = "at", lowest = at) =>
      `PUSH(${[...resumed.add(label)].indexOf(label)},${at},${lowest});`;
    const first = (pc: number) => {
      const ranges: number[] = [];
      return firstCharacters(code, pc, ranges, new Uint8Array(code.length)) ? ranges : undefined;
    };
    const instruction = (pc: number): string => {
      const [op, x] = code.subarray(pc);
      const expect = (condition: string) => `if(!(${condition}))goto fail;`;
      switch (op) {
        case MATCH: {
          const look = looks.pop();
          if (look === undefined) return "re_registers[1]=at;return re_registers[0]=from;";
          const [matched, failed] = code[look + 2] ? [`L${pc + 2}`, "fail"] : ["fail", `L${pc + 2}`];
          return `top=look${look};at=re_stack.items[top+1];goto ${matched};M${look}:goto ${failed};`;
        }
        case LOOK:
          looks.push(pc);
          return `look${pc}=top;${push(`M${pc}`)}`;
        case CHAR:
          return `${expect(`at<length&&UNIT(at)==${x}`)}at++;`;
        case RUN: {
          const [min, max] = code.subarray(pc + 2);
          const ranges = [...code.subarray(pc + 12, pc + x)];
          if (min === 1 && max === 1) return `${expect(nextIs(ranges))}at++;`;
          const after = first(pc + x);
          const retries = min < max && (!after || overlap(after, ranges));
          return `{i64 lowest=at+${min},limit=i64_min(length,at+${max});while(at<limit&&(c=UNIT(at),${inSet(ranges)}))at++;
            ${expect("at>=lowest")}${retries ? `if(at>lowest)${push(`L${pc + x}`, "at-1", "lowest")}` : ""}}`;
        }
        case POINT:
          return expect(`(at=match_point((i32*)${image.array(code.subarray(pc, pc + x))},s,at))>=0`);
        case FORK:
        case PEEK:
        case FORK_LAZY: {
          const [now, later] = op === FORK_LAZY ? [pc + x, pc + 2] : [pc + 2, pc + x];
          const [a, b] = [first(now), first(later)];
          return `${a ? `if(!${nextIs(a)})goto L${later};` : ""}${a && b && !overlap(a, b) ? "" : push(`L${later}`)}goto L${now};`;
        }
        case JUMP:
          return `goto L${pc + x};`;
        case SAVE:
        case UNSET:
          return `PUSH(${~x},re_registers[${x}],0);re_registers[${x}]=${op === SAVE ? "at" : -1};`;
        case PROGRESS:
          return expect(`re_registers[${x}]!=at`);
        case START:
          return expect(`!at||${x}&&is_newline(UNIT(at-1))`);
        case END:
          return expect(`at==length||${x}&&is_newline(UNIT(at))`);
        case BOUNDARY:
          return expect(`at_boundary(s,at,${x})`);
        case BACKREF:
          return expect(`(at=match_again(s,at,${x}))>=0`);
        case STEP:
          return expect(`(at=step_back(s,at,${x}))>=0`);
      }
      throw new Error(`unknown pattern instruction ${op}`);
    };
    const start = first(positions[0]);
    const body = positions.map(pc => `L${pc}:${instruction(pc)}\n`).join("");
    const locals = positions.filter(pc => code[pc] === LOOK).map(pc => `u64 look${pc};`);
    const cases = [...resumed].map((label, n) => `case ${n}:goto ${label};`);
    return `MATCHER_LOCALS;${locals.join("")}for(;from<=last;from++){i64 at=from;${start ? `if(c=UNIT(at),!${inSet(start)})continue;` : ""}
      ${body}fail:BACKTRACK(${cases.join("")});}return -1;`;
  }

  const enabled = !image.plan.options.without.includes("patterns");
  const patterns = [...objects.keys()].filter((o: any) => enabled && o instanceof Pattern && !o.error) as {
    code: Int32Array;
  }[];
  const functions: string[] = [];
  let total = 0;
  for (const { code } of patterns.sort((a, b) => a.code.length - b.code.length)) {
    const positions: number[] = [];
    for (let pc = 1 + code[2]; pc < code.length - 1; pc += sizeAt(code, pc)) positions.push(pc);
    if (positions.length > MAX_INSTRUCTIONS || (total += positions.length) > MAX_TOTAL_INSTRUCTIONS) continue;
    code[code.length - 1] = functions.push(
      `static i64 pattern${functions.length}(P s,i64 from,i64 last){${matcher(code, positions)}}\n`,
    );
  }
  return `${functions.join("")}static Matcher* compiled_pattern(u32 n){static Matcher*const all[]={0,${functions.map((_, n) => `pattern${n}`)}};return all[n];}\n`;
}
