//@ runDefaultWasm("--thresholdForOMGOptimizeAfterWarmUp=2000", "--thresholdForOMGOptimizeSoon=100")

// Agents that share one module share its callees. One agent may be about to ask for a BBQ compile of a
// function while the others take that function through BBQ to OMG, which retires the BBQCallee and
// resets the tier-up status. That agent must not start a second BBQ compile while the retired
// BBQCallee is alive.

const agentCount = 8;
const functionCount = Math.max(1, Math.floor(wasmTestLoopCount / 20));
const callCount = Math.max(1, Math.floor(wasmTestLoopCount / 25));
const iterationCount = 20;

function encodeULEB(value) {
    const result = [];
    do {
        let byte = value & 0x7f;
        value >>>= 7;
        if (value)
            byte |= 0x80;
        result.push(byte);
    } while (value);
    return result;
}

function section(id, payload) {
    return [id, ...encodeULEB(payload.length), ...payload];
}

// (func (param i32) (result i32) (local i32)
//   (loop
//     (local.set 0 (i32.add (local.get 0) (i32.const 1)))
//     (br_if 0 (i32.lt_s (local.tee 1 (i32.add (local.get 1) (i32.const 1))) (i32.const 20))))
//   (local.get 0))
function makeModuleBytes() {
    const body = [
        1, 1, 0x7f,
        0x03, 0x40,
        0x20, 0, 0x41, 1, 0x6a, 0x21, 0,
        0x20, 1, 0x41, 1, 0x6a, 0x22, 1, 0x41, iterationCount, 0x48, 0x0d, 0,
        0x0b,
        0x20, 0, 0x0b,
    ];
    const functions = [...encodeULEB(functionCount)];
    const exports = [...encodeULEB(functionCount)];
    const code = [...encodeULEB(functionCount)];
    for (let i = 0; i < functionCount; ++i) {
        const name = [..."f" + i].map(character => character.charCodeAt(0));
        functions.push(0);
        exports.push(name.length, ...name, 0, ...encodeULEB(i));
        code.push(...encodeULEB(body.length), ...body);
    }
    return new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
        ...section(1, [1, 0x60, 1, 0x7f, 1, 0x7f]), ...section(3, functions), ...section(7, exports), ...section(10, code)]);
}

const agentSource = `
    let module, gate;
    $262.agent.receiveBroadcast(value => { module = value; });
    $262.agent.receiveBroadcast(value => { gate = new Int32Array(value); });
    const { exports } = new WebAssembly.Instance(module);
    Atomics.add(gate, 0, 1);
    while (Atomics.load(gate, 0) < ${agentCount});
    let x = 0;
    for (let i = 0; i < ${functionCount}; ++i) {
        const f = exports["f" + i];
        for (let k = 0; k < ${callCount}; ++k)
            x = f(x);
    }
    $262.agent.report(String(x));
`;

for (let i = 0; i < agentCount; ++i)
    $262.agent.start(agentSource);

$262.agent.broadcast(new WebAssembly.Module(makeModuleBytes()), 0);
$262.agent.broadcast(new SharedArrayBuffer(4), 0);
for (let i = 0; i < agentCount; ++i) {
    let report;
    while ((report = $262.agent.getReport()) === null)
        $262.agent.sleep(1);
    if (report !== String(functionCount * callCount * iterationCount))
        throw new Error("bad result: " + report);
}
