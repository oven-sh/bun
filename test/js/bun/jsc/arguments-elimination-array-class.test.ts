import { numberOfDFGCompiles } from "bun:jsc";
import { expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";

const results = new Set<string | number>();

// https://github.com/oven-sh/bun/issues/50400 and https://github.com/oven-sh/bun/issues/50192
//
// The FTL eliminates an `arguments` object, a rest array or the array of a spread that only the frame reads, and
// removes the checks on it. A check on the eliminated allocation that cannot pass has to stay: constant folding
// has already compiled the code after it as code that does not run. Each program trains one kind of array or
// object at one helper and then reads the other kind through it.
const programs: Record<string, [source: string, output: string]> = {
  // Effect's `Pipeable.pipe`: one helper reads the arguments object of `.pipe()` and the rest array of a function.
  "an arguments object read with the array mode of a rest array": [
    `const pipeArguments = (self, args) => { let ret = self; for (let i = 0; i < args.length; i++) ret = args[i](ret); return ret; };
     function pipe(a, ...args) { return pipeArguments(a, args); }
     const Pipeable = { pipe() { return pipeArguments(this, arguments); } };
     const addOne = n => n + 1, timesTen = n => n * 10, minusThree = n => n - 3;
     const box = Object.create(Pipeable);
     box.valueOf = () => 0;
     for (let warm = 0; numberOfDFGCompiles(Pipeable.pipe) < 1 && warm < 1e6; warm++) box.pipe(addOne, timesTen);
     results.add(pipe(0, addOne, timesTen));
     for (let i = 0; i < 20000; i++) results.add(box.pipe(addOne, timesTen)).add(box.pipe(addOne, timesTen, minusThree));`,
    "10 7",
  ],
  // The code after the check is compiled for the first turn of the loop only: its offsets are those of the first object.
  "an arguments object read in a loop that carries another object": [
    `const helper = (self, args) => {
       const turns = { count: 0 };
       let object = { a: 1 }, sum = 0;
       for (let i = 0; i < args.length; i++) {
         if (++turns.count > 100) throw new Error("the loop does not end");
         sum += object.a;
         object.a = sum;
         object = args[i];
       }
       return sum + object.a;
     };
     function viaRest(self, ...args) { return helper(self, args); }
     const box = { viaArguments() { return helper(this, arguments); } };
     const run = () => box.viaArguments({ b: 2, a: 10 }, { c: 3, d: 4, a: 100 });
     for (let warm = 0; numberOfDFGCompiles(box.viaArguments) < 1 && warm < 1e6; warm++) run();
     results.add(viaRest(0, { b: 2, a: 10 }, { c: 3, d: 4, a: 100 }));
     for (let i = 0; i < 20000; i++) results.add(run());`,
    "111",
  ],
  "an arguments object read on a path that never ran": [
    `const helper = (args, flag) => { if (flag) return args[1]; return 1; };
     const array = [true, 7];
     array.tag = 1;
     const box = { f(flag, x) { return helper(arguments, flag); } };
     for (let i = 0; i < 50; i++) helper(array, true);
     for (let i = 0; i < 20000; i++) results.add(box.f(false, 5));
     results.add(box.f(true, 5));`,
    "1 5",
  ],
  "a rest array read on a path that never ran": [
    `const helper = (args, flag) => { if (flag) return args[0]; return 1; };
     const object = { 0: "zero", 1: "one" };
     function f(flag, ...rest) { return helper(rest, flag); }
     for (let i = 0; i < 50; i++) helper(object, true);
     for (let i = 0; i < 20000; i++) results.add(f(false, 5));
     results.add(f(true, 5));`,
    "1 5",
  ],
  "the array of a single spread read on a path that never ran": [
    `const helper = (array, flag) => { if (flag) return array.length; return 1; };
     const o = {};
     const array = [o, o, o];
     function f(flag, ...rest) { return helper([...rest], flag); }
     for (let i = 0; i < 50; i++) helper(array, true);
     for (let i = 0; i < 20000; i++) results.add(f(false, o, o));
     results.add(f(true, o, o));`,
    "1 2",
  ],
};

// A build without the JIT (`BUN_JSC_useJIT=0`) has no FTL: numberOfDFGCompiles answers 1000000 for every function
// that ran, and each program would pass in the interpreter.
function ranOnce() {}
ranOnce();
const hasOptimizingJIT = numberOfDFGCompiles(ranOnce) < 1000000;

for (const [name, [source, output]] of Object.entries(programs)) {
  test.skipIf(!hasOptimizingJIT).concurrent(name, async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `import { numberOfDFGCompiles } from "bun:jsc"; const results = new Set(); ${source} console.log([...results].join(" "));`,
      ],
      env: {
        ...bunEnv,
        BUN_JSC_useFTLJIT: "1",
        BUN_JSC_useConcurrentJIT: "0",
        BUN_JSC_thresholdForJITAfterWarmUp: "20",
        BUN_JSC_thresholdForJITSoon: "20",
        BUN_JSC_thresholdForOptimizeAfterWarmUp: "100",
        BUN_JSC_thresholdForOptimizeSoon: "100",
        BUN_JSC_thresholdForFTLOptimizeAfterWarmUp: "400",
        BUN_JSC_thresholdForFTLOptimizeSoon: "400",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: output + "\n", stderr: "", exitCode: 0 });
  });
}
