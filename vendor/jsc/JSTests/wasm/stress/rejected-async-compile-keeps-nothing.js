//@ skip if !$isWasmPlatform
// AddressSanitizer keeps 256 MB of what the process frees, and that is all this test reads.
//@ skip if $asan
//@ runDefault("-m", "--useDollarVM=1")

// WebAssembly.compile() of a module that does not parse rejects where its plan is made. The plan is complete then and does
// not go to the worklist (Wasm::Worklist::enqueue): no thread of the pool of helper threads comes for a queue without work,
// so each such plan would stay there with its module of 1 MB.

const leb = n => { const r = []; do r.push((n & 127) | (n > 127 ? 128 : 0)); while (n >>>= 7); return r; };
const section = (id, payload) => [id, ...leb(payload.length), ...payload];

// A custom section of 1 MB, and behind it a type section with a result type that is none.
const megabyte = 1024 * 1024;
const start = [0, 97, 115, 109, 1, 0, 0, 0, 0, ...leb(megabyte + 2), 1, 120];
const types = section(1, [1, 96, 1, 127, 1, 64]);
const bytes = new Uint8Array(start.length + megabyte + types.length);
bytes.set(start, 0);
bytes.set(types, start.length + megabyte);

async function rejectedCompiles(count) {
    for (let i = 0; i < count; i++) {
        let error;
        try {
            await WebAssembly.compile(bytes);
        } catch (caught) {
            error = caught;
        }
        if (!(error instanceof WebAssembly.CompileError))
            throw new Error("compile " + i + " of a module that does not parse: " + error);
    }
}

const tasks = $vm.helperThreadPoolStatistics().Wasm.tasks;
await rejectedCompiles(10);
fullGC();
const before = MemoryFootprint().current;
await rejectedCompiles(150);
fullGC();
const grown = MemoryFootprint().current - before;
if ($vm.helperThreadPoolStatistics().Wasm.tasks !== tasks)
    throw new Error("a thread of the pool had work: the module is to fail where it is parsed");
if (grown > 100 * megabyte)
    throw new Error("150 rejected compiles of a module of 1 MB keep " + (grown / megabyte).toFixed(0) + " MB");
