import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";

// The loop of each program runs once, so optimized code enters it at its header (OSR entry) with work() and
// %ArrayIteratorPrototype%.next inlined into it. There the { value, done } object of each step must not be allocated,
// as it is not when work() is compiled alone. BUN_JSC_logGC prints "Requesting GC" each time the allocations of the
// program fill the heap, which these programs do not do unless each step allocates.
const tierUpSoon = {
  BUN_JSC_useConcurrentJIT: "0",
  BUN_JSC_thresholdForJITAfterWarmUp: "10",
  BUN_JSC_thresholdForOptimizeAfterWarmUp: "100",
  BUN_JSC_thresholdForFTLOptimizeAfterWarmUp: "1000",
};

const setup = `
  const values = new Uint32Array(1024);
  for (let i = 0; i < values.length; i++) values[i] = i;
`;
const loop = `
  let checksum = 0;
  for (let i = 0; i < 20000; i++) checksum += work();
  console.log(checksum);
`;

const programs: Record<string, [source: string, output: string]> = {
  "for-of over a typed array": [
    `${setup} function work() { let sum = 0; for (const value of values) sum += value; return sum; } ${loop}`,
    "10475520000",
  ],
  "for-of over the keys of a typed array": [
    `${setup} function work() { let sum = 0; for (const key of values.keys()) sum += key; return sum; } ${loop}`,
    "10475520000",
  ],
  "for-of over a Buffer": [
    `const values = Buffer.alloc(1024, 3);
     function work() { let sum = 0; for (const value of values) sum += value; return sum; } ${loop}`,
    "61440000",
  ],
  "for-of over the values of an array-like": [
    `const values = { length: 1024 }; for (let i = 0; i < 1024; i++) values[i] = i;
     function work() { let sum = 0; for (const value of Array.prototype.values.call(values)) sum += value; return sum; }
     ${loop}`,
    "10475520000",
  ],
  "for-of over a typed array after an exhausted iterator was stepped": [
    `${setup} const exhausted = values.values(); for (const value of exhausted); exhausted.next();
     function work() { let sum = 0; for (const value of values) sum += value; return sum; } ${loop}`,
    "10475520000",
  ],
};

for (const [name, [source, output]] of Object.entries(programs)) {
  test.concurrent(`${name} allocates no iterator result in a loop entered by OSR`, async () => {
    using dir = tempDir("for-of-osr-entry", { "program.mjs": source });

    await using proc = Bun.spawn({
      cmd: [bunExe(), "program.mjs"],
      env: { ...bunEnv, ...tierUpSoon, BUN_JSC_logGC: "1" },
      cwd: String(dir),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const lines = (stdout + stderr).split("\n");

    expect(lines.filter(line => /^\d+$/.test(line))).toEqual([output]);
    // With 32 bytes allocated at each of the 20,480,000 steps, a run requests 40 to 78 collections.
    expect(lines.filter(line => line.startsWith("Requesting GC")).length).toBeLessThan(5);
    expect(exitCode).toBe(0);
  });
}
