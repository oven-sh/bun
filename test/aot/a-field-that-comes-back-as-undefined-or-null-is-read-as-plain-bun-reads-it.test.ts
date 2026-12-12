// A field written as a number or as a boolean that holds a value of another type and then gets undefined or null is read as plain Bun reads it, turn after
// turn: the way back into its slot is remembered from a turn in which it got a value of its own type.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
enum Shade { Dim = 1, Warm = 2, Bright = 4 }
class Lamp { v: Shade = Shade.Bright; }
class Dial { v: number = 1.5; }
class Flag { v: boolean = true; }
class Pair { late: any; v: number = 1; }
class Late { v!: number; other: any = null; constructor(n: number) { this.v = n | 0; } }
class Step { v: number = 0; end: number = 9; next() { return ++this.v; } }
class Two { v: number = 0.5; w: number = 2.5; }
const odd: any = JSON.parse('{"nothing":null,"good":3,"half":2.5,"yes":false,"text":"text"}');
const key: string = Object.keys(new Lamp())[0]!;
const out: any = {}; const note = (k: string, v: any) => { const n = k + " " + String(v); out[n] = (out[n] ?? 0) + 1; };
function setLamp(o: Lamp, v: any): void { o.v = v as any; }
function getLamp(o: Lamp): any { let s: any = (o.v & 7) + o.v; for (let k = 0; k < 2; k++) s = (o.v & 7) + o.v; return s; }
function runLamp(turns: number): void {
  const kept: Lamp[] = []; for (let k = 0; k < 8; k++) kept.push(new Lamp()); (globalThis as any).shelfLamp = kept;
  for (let t = 0; t < turns; t++) {
    const o = kept[t & 7]!;
    (o as any)[key] = odd.text; setLamp(o, odd.good); note("Lamp", getLamp(o));
    (o as any)[key] = odd.text; setLamp(o, odd.missing); note("Lampu", getLamp(o)); note("Lampu", o.v);
    (o as any)[key] = odd.text; setLamp(o, odd.nothing); note("Lampn", getLamp(o)); note("Lampn", o.v);
    setLamp(o, odd.good); note("Lamp", getLamp(o));
  }
}
runLamp(4000);
function setDial(o: Dial, v: any): void { o.v = v as any; }
function getDial(o: Dial): any { let s: any = o.v * 2 + 1; for (let k = 0; k < 2; k++) s = o.v * 2 + 1; return s; }
function runDial(turns: number): void {
  const kept: Dial[] = []; for (let k = 0; k < 8; k++) kept.push(new Dial()); (globalThis as any).shelfDial = kept;
  for (let t = 0; t < turns; t++) {
    const o = kept[t & 7]!;
    (o as any)[key] = odd.text; setDial(o, odd.half); note("Dial", getDial(o));
    (o as any)[key] = odd.text; setDial(o, odd.missing); note("Dialu", getDial(o)); note("Dialu", o.v);
    (o as any)[key] = odd.text; setDial(o, odd.nothing); note("Dialn", getDial(o)); note("Dialn", o.v);
    setDial(o, odd.half); note("Dial", getDial(o));
  }
}
runDial(4000);
function setFlag(o: Flag, v: any): void { o.v = v as any; }
function getFlag(o: Flag): any { let s: any = o.v ? "yes" : o.v === false ? "no" : "none"; for (let k = 0; k < 2; k++) s = o.v ? "yes" : o.v === false ? "no" : "none"; return s; }
function runFlag(turns: number): void {
  const kept: Flag[] = []; for (let k = 0; k < 8; k++) kept.push(new Flag()); (globalThis as any).shelfFlag = kept;
  for (let t = 0; t < turns; t++) {
    const o = kept[t & 7]!;
    (o as any)[key] = odd.text; setFlag(o, odd.yes); note("Flag", getFlag(o));
    (o as any)[key] = odd.text; setFlag(o, odd.missing); note("Flagu", getFlag(o)); note("Flagu", o.v);
    (o as any)[key] = odd.text; setFlag(o, odd.nothing); note("Flagn", getFlag(o)); note("Flagn", o.v);
    setFlag(o, odd.yes); note("Flag", getFlag(o));
  }
}
runFlag(4000);
function setPair(o: Pair, v: any): void { o.v = v as any; }
function getPair(o: Pair): any { let s: any = o.v + 1; for (let k = 0; k < 2; k++) s = o.v + 1; return s; }
function runPair(turns: number): void {
  const kept: Pair[] = []; for (let k = 0; k < 8; k++) kept.push(new Pair()); (globalThis as any).shelfPair = kept;
  for (let t = 0; t < turns; t++) {
    const o = kept[t & 7]!;
    (o as any)[key] = odd.text; setPair(o, odd.good); note("Pair", getPair(o));
    (o as any)[key] = odd.text; setPair(o, odd.missing); note("Pairu", getPair(o)); note("Pairu", o.v);
    (o as any)[key] = odd.text; setPair(o, odd.nothing); note("Pairn", getPair(o)); note("Pairn", o.v);
    setPair(o, odd.good); note("Pair", getPair(o));
  }
}
runPair(4000);
function setLate(o: Late, v: any): void { o.v = v as any; }
function getLate(o: Late): any { let s: any = o.v + 1; for (let k = 0; k < 2; k++) s = o.v + 1; return s; }
function runLate(turns: number): void {
  const kept: Late[] = []; for (let k = 0; k < 8; k++) kept.push(new Late(1 as any)); (globalThis as any).shelfLate = kept;
  for (let t = 0; t < turns; t++) {
    const o = kept[t & 7]!;
    (o as any)[key] = odd.text; setLate(o, odd.good); note("Late", getLate(o));
    (o as any)[key] = odd.text; setLate(o, odd.missing); note("Lateu", getLate(o)); note("Lateu", o.v);
    (o as any)[key] = odd.text; setLate(o, odd.nothing); note("Laten", getLate(o)); note("Laten", o.v);
    setLate(o, odd.good); note("Late", getLate(o));
  }
}
runLate(4000);
function setStep(o: Step, v: any): void { o.v = v as any; }
function getStep(o: Step): any { let s: any = o.v + o.end; for (let k = 0; k < 2; k++) s = o.v + o.end; return s; }
function runStep(turns: number): void {
  const kept: Step[] = []; for (let k = 0; k < 8; k++) kept.push(new Step()); (globalThis as any).shelfStep = kept;
  for (let t = 0; t < turns; t++) {
    const o = kept[t & 7]!;
    (o as any)[key] = odd.text; setStep(o, odd.good); note("Step", getStep(o));
    (o as any)[key] = odd.text; setStep(o, odd.missing); note("Stepu", getStep(o)); note("Stepu", o.v);
    (o as any)[key] = odd.text; setStep(o, odd.nothing); note("Stepn", getStep(o)); note("Stepn", o.v);
    setStep(o, odd.good); note("Step", getStep(o));
  }
}
runStep(4000);
function setTwo(o: Two, v: any): void { o.v = v as any; }
function getTwo(o: Two): any { let s: any = o.v * 2 + o.w; for (let k = 0; k < 2; k++) s = o.v * 2 + o.w; return s; }
function runTwo(turns: number): void {
  const kept: Two[] = []; for (let k = 0; k < 8; k++) kept.push(new Two()); (globalThis as any).shelfTwo = kept;
  for (let t = 0; t < turns; t++) {
    const o = kept[t & 7]!;
    (o as any)[key] = odd.text; setTwo(o, odd.half); note("Two", getTwo(o));
    (o as any)[key] = odd.text; setTwo(o, odd.missing); note("Twou", getTwo(o)); note("Twou", o.v);
    (o as any)[key] = odd.text; setTwo(o, odd.nothing); note("Twon", getTwo(o)); note("Twon", o.v);
    setTwo(o, odd.half); note("Two", getTwo(o));
  }
}
runTwo(4000);
console.log(JSON.stringify(out));
`;

test("a field that comes back as undefined or null is read as plain Bun reads it", async () => {
  using folder = tempDir("a-field-that-comes-back-as-undefined-", { "app.ts": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.ts", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([run([bunExe(), "app.ts"], cwd), run([executable], cwd)]);
  expect(plain.exitCode).toBe(0);
  expect({ stdout: compiled.stdout, exitCode: compiled.exitCode }).toEqual({ stdout: plain.stdout, exitCode: 0 });
});
