// answers: with-library
// # Patterns over rows that array literals make: defaults, holes, rests, nested patterns, and rows that change before or inside the loop.
// # At the end the shell runs the same text itself: every answer is the same.
// # RUN: run-in-shell $SHELL
// # CHECK: 22 of 22 of 22
// # CHECK-NEXT: exited with 0
declare function report(value: unknown): void;
function say(...values: unknown[]) { report(values.join(" ")); }
function tell(f: () => unknown) { try { say(f()); } catch (e) { say((e as Error).name); } }
const all: any = globalThis;
const size: number = all.sizeOfLists ?? 7;
tell(() => { const rows: [string, number][] = []; for (let i = 0; i < size; i++) rows.push(["r" + i, i * 1.5]); let s = "", n = 0; for (const [k, v] of rows) { s += k; n += v; } return s + n; });
tell(() => { const rows = []; for (let i = 0; i < size; i++) rows.push([i, { x: i }]); let n = 0; for (const [k, v] of rows) n += (k as number) + (v as any).x; return n; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, "t" + i]); rows[2]![1] = 99; let s = ""; for (const [k, v] of rows) s += v + k; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, i]); all.seen = rows; all.eval?.("0"); all.seen[3][0] = "changed"; let s = 0; for (const [k, v] of rows) s += k + v; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, i]); rows[1].length = 1; let s: any = ""; for (const [k, v] of rows) s += k + v + ","; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([, i]); let s: any = ""; for (const [k = "none", v] of rows) s += k + v; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i]); let s: any = ""; for (const [k, v = k * 2, w = v + 1] of rows) s += k + "," + v + "," + w + " "; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) { rows.push(i % 2 ? [i, "odd"] : [String(i), i]); } let s: any = ""; for (const [k, v] of rows) s += k + v; return s; });
tell(() => { const rows: [number, [string, number]][] = []; for (let i = 0; i < size; i++) rows.push([i, ["a" + i, i]]); let s = "", n = 0; for (const [k, [t, v]] of rows) { s += t; n += k * v; } return s + n; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, i + 1, i + 2, i + 3]); let s: any = ""; for (const [a, , ...c] of rows) s += a + ":" + c + " "; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, 1]); let s = 0; for (const [k, v] of rows) { if (k === 2) rows[4] = ["four", "!"]; s += k + v; } return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, 1]); let s: any = 0; for (const row of rows) { if (row[0] === 2) row.push("x"), (rows[5][1] = "five"); const [k, v, x] = row; s += k + v + (x ?? ""); } return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, 1]); rows.sort((a, b) => b[0] - a[0]); rows.reverse(); rows[0].reverse(); let s: any = ""; for (const [k, v] of rows) s += k * 2 + v; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, 1]); rows[3][Symbol.iterator] = function* () { yield "own"; yield "two"; }; let s: any = ""; for (const [k, v] of rows) s += k + v; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, i]); Object.setPrototypeOf(rows[2], { *[Symbol.iterator]() { yield 70; yield 71; } }); let s: any = 0; for (const [k, v] of rows) s += k + v; return s; });
tell(() => { const rows: any[] = []; for (let i = 0; i < size; i++) rows.push([i, i]); rows.push(5); let s: any = 0; for (const [k, v] of rows) s += k + v; return s; });
function take(rows: [number, string][]) { let s = ""; for (const [k, v] of rows) s += k + 1 + v; return s; }
all.take = take;
tell(() => take([[1, "a"], [2, "b"]])); tell(() => all.take([["x", 1], [null, undefined]])); tell(() => all.take(new Map([[1, "m"]])));
const kept: [number, number][] = []; function keep(k: number, v: number) { kept.push([k, v]); }
for (let i = 0; i < size; i++) keep(i, i * i); all.keep = keep;
tell(() => { let s = 0; for (const [k, v] of kept) s += k * v; return s; }); all.keep("text", 2.5); tell(() => { let s: any = 0; for (const [k, v] of kept) s += k + v; return s; });
report("end");
