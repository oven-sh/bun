//@ skip if !$isWasmPlatform
//@ runDefault("--useDollarVM=1", "--helperThreadPoolTargetCapacity=1", "--numberOfWasmCompilerThreads=4")

// new WebAssembly.Module() and WebAssembly.validate() compile on the thread that calls them (Wasm::Module::completeSync). That
// thread does not wait for a thread of the pool of helper threads, which another compile can keep for seconds. A module with
// work for one thread takes no task of the pool. A larger one is also given to the pool, and is through without it where the
// pool has no thread to give: here the pool may run one thread, and a compile that was asked for before keeps it.

function shouldBe(actual, expected, what) {
    if (actual !== expected)
        throw new Error(what + ": " + actual + ", expected " + expected);
}

function waitUntil(isTrue, what) {
    for (let turns = 0; !isTrue(); turns++) {
        if (turns > 10000)
            throw new Error("never: " + what + ". The pool: " + JSON.stringify($vm.helperThreadPoolStatistics()));
        $.agent.sleep(1);
    }
}

const leb = n => { const r = []; do r.push((n & 127) | (n > 127 ? 128 : 0)); while (n >>>= 7); return r; };
const section = (id, payload) => [id, ...leb(payload.length), ...payload];
// Every function takes an i32 and returns one. The last function is the export "f".
const head = count => [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [1, 96, 1, 127, 1, 127]), ...section(3, [...leb(count), ...new Array(count).fill(0)]), ...section(7, [1, 1, 102, 0, ...leb(count - 1)])];
const adds = k => [0, 32, 0, 65, k, 106, 11];
const returnsNothing = [0, 11];

function moduleOf(count, bodyOf) {
    const code = [];
    for (let i = 0; i < count; i++) {
        const body = bodyOf(i);
        code.push(...leb(body.length), ...body);
    }
    return Uint8Array.from([...head(count), 10, ...leb(leb(count).length + code.length), ...leb(count), ...code]);
}

// One function of millions of instructions: one task of the pool, and a long one.
function moduleOfOneLongFunction(instructions) {
    const tail = [32, 0, 11];
    const bodyLength = 1 + instructions + tail.length;
    const start = [...head(1), 10, ...leb(1 + leb(bodyLength).length + bodyLength), 1, ...leb(bodyLength), 0];
    const bytes = new Uint8Array(start.length + instructions + tail.length);
    bytes.set(start, 0);
    bytes.fill(1, start.length, start.length + instructions);
    bytes.set(tail, start.length + instructions);
    return bytes;
}

const wasm = () => $vm.helperThreadPoolStatistics().Wasm;
shouldBe($vm.helperThreadPoolStatistics().capacity, 1, "the capacity of the pool");

const empty = Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0]);
const small = moduleOf(3, adds);
// More bytes of functions than one thread takes at a time (wasmSmallPartialCompileLimit).
const large = moduleOf(1200, i => adds(i % 60));

// A module with work for one thread takes no task of the pool.
{
    const tasks = wasm().tasks;
    for (let i = 0; i < 100; i++) {
        shouldBe(WebAssembly.validate(small), true, "a small module is valid");
        new WebAssembly.Module(small);
        new WebAssembly.Module(empty);
    }
    shouldBe(wasm().tasks - tasks, 0, "tasks of the pool for 300 synchronous compiles of modules with work for one thread");
}

// The error is that of the first function that does not validate, whoever compiles it.
function indexInErrorOf(bytes) {
    shouldBe(WebAssembly.validate(bytes), false, "a module with functions that return nothing is valid");
    try {
        new WebAssembly.Module(bytes);
    } catch (error) {
        if (!(error instanceof WebAssembly.CompileError))
            throw error;
        const match = /in function at index (\d+)/.exec(error.message);
        if (!match)
            throw new Error("no index of a function in: " + error.message);
        return +match[1];
    }
    throw new Error("a module with functions that return nothing compiled");
}
shouldBe(indexInErrorOf(moduleOf(3, i => i ? returnsNothing : adds(1))), 1, "the function of the error in a small module");
for (let i = 0; i < 20; i++)
    shouldBe(indexInErrorOf(moduleOf(1200, i => i === 7 || i > 1000 ? returnsNothing : adds(1))), 7, "the function of the error in a large module");

// The only thread that the pool may run compiles one long function. Every synchronous compile is through before it is, and
// without a task of the pool. The long compile is asked for in two ways. WebAssembly.compile() makes a plan that stays in the
// queue of the worklist while it is compiled. A streaming compile makes a plan for one thread, which leaves the queue when
// the pool takes it: behind the synchronous compiles the worklist then asks the pool for that one thread only, because each
// larger module is out of the queue again (Wasm::Worklist::removeCompletedPlan).
function compileBesideALongCompile(startLongCompile, demandBehind) {
    for (let attempt = 1; ; attempt++) {
        // The pool has had the large modules of above, and a thread of it can still be on its way to one.
        waitUntil(() => !wasm().running && !wasm().demand, "the pool has no compile");
        const before = wasm();
        startLongCompile();
        waitUntil(() => wasm().tasks > before.tasks, "a thread of the pool takes the long function");

        new WebAssembly.Module(empty);
        shouldBe(WebAssembly.validate(small), true, "a small module is valid beside the long compile");
        const module = new WebAssembly.Module(large);
        shouldBe(WebAssembly.validate(large), true, "a large module is valid beside the long compile");

        const after = wasm();
        const isStillInTheLongFunction = after.running === 1 && after.tasks === before.tasks + 1;
        waitUntil(() => !wasm().running && !wasm().demand, "the long compile ends");
        if (isStillInTheLongFunction) {
            // The thread of the pool says that it has no more work before the pool counts it out: 0 is possible too.
            if (after.demand > demandBehind)
                throw new Error("the worklist asks the pool for " + after.demand + " threads behind two large synchronous compiles, expected at most " + demandBehind);
            shouldBe(new WebAssembly.Instance(module).exports.f(5), 5 + 1199 % 60, "the last function of the large module");
            return;
        }
        // The long function was through before the others: nothing is known. It takes a thread that does not run for that.
        if (attempt === 20)
            throw new Error("synchronous compiles were not through before a long compile on the pool in " + attempt + " attempts. The pool before and behind the last: " + JSON.stringify([before, after]));
    }
}
const long = moduleOfOneLongFunction(7000000);
const threadsOfTheWorklist = 4;
compileBesideALongCompile(() => { WebAssembly.compile(long); }, threadsOfTheWorklist);
compileBesideALongCompile(() => { $vm.createWasmStreamingCompilerForCompile(compiler => compiler.addBytes(long)); }, 1);
