// @bun
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error("bad value: " + actual + " expected: " + expected);
}

function expectedSum(generation, n) {
    return n * (n - 1 + 2 * generation);
}

function makeModuleSource(generation) {
    return `(function () {
        function leaf(x) { return x + ${generation}; }
        noInline(leaf);
        function middle(x) { return leaf(x) * 2; }
        noInline(middle);
        function top(n) {
            let result = 0;
            for (let i = 0; i < n; ++i)
                result += middle(i);
            return result;
        }
        noInline(top);
        return top;
    })()`;
}

const innerN = 25;
const warmupCalls = Math.max(4, Math.min(Math.ceil(testLoopCount / innerN), 160));

// Direct eval pins FunctionExecutables in the eval cache so dead callers and callees are jettisoned in GC End.
{
    let survivors = [];
    for (let generation = 0; generation < 12; ++generation) {
        let top = eval(makeModuleSource(generation));
        let expected = expectedSum(generation, innerN);
        for (let i = 0; i < warmupCalls; ++i)
            shouldBe(top(innerN), expected);
        if (generation % 4 === 0)
            survivors.push({ top, expected });
        if (generation % 4 === 3) {
            if (generation % 8 === 3)
                edenGC();
            else
                gc();
            for (let { top, expected } of survivors)
                shouldBe(top(innerN), expected);
        }
    }
}

// Indirect eval lets FunctionExecutables die alongside CodeBlocks under incremental sweeping.
{
    let survivors = [];
    for (let generation = 0; generation < 16; ++generation) {
        let top = (0, eval)(makeModuleSource(generation));
        let expected = expectedSum(generation, innerN);
        for (let i = 0; i < warmupCalls; ++i)
            shouldBe(top(innerN), expected);
        if (generation % 8 === 0)
            survivors.push({ top, expected });
        let pressure = new Array(2048);
        pressure[0] = generation;
    }
    gc();
    for (let { top, expected } of survivors)
        shouldBe(top(innerN), expected);
}

// A dead caller's CodeBlock can be swept before its surviving callee's CodeBlock is later jettisoned.
{
    let liveCallees = [];
    for (let round = 0; round < 6; ++round) {
        let proto = { p: round };
        let obj = Object.create(proto);
        obj["d" + round] = 0;
        obj.x = 1;
        let box = [obj];
        let pair = (0, eval)(`(function (box) {
            function callee(x) {
                let o = box[0];
                return o.x + o.p + x;
            }
            noInline(callee);
            function deadCaller(n) {
                let sum = 0;
                for (let i = 0; i < n; ++i)
                    sum += callee(i);
                return sum;
            }
            noInline(deadCaller);
            return { callee, deadCaller };
        })`)(box);
        let expected = innerN * (1 + round) + innerN * (innerN - 1) / 2;
        for (let i = 0; i < warmupCalls; ++i)
            shouldBe(pair.deadCaller(innerN), expected);
        liveCallees.push({ callee: pair.callee, box, proto, obj });
        pair = null;
        proto = null;
        obj = null;
    }
    gc();
    for (let i = 0; i < 16; ++i) {
        let filler = (0, eval)(`(function f${i}(x) { return x + ${i}; })`);
        shouldBe(filler(1), 1 + i);
    }
    for (let entry of liveCallees) {
        entry.box[0] = { x: 2, p: 3 };
        entry.proto = null;
        entry.obj = null;
    }
    gc();
    for (let { callee } of liveCallees)
        shouldBe(callee(7), 12);
}

// A live caller's direct call site must still be repatched when its callee's optimized CodeBlock is jettisoned during GC.
{
    let liveCallers = [];
    for (let round = 0; round < 6; ++round) {
        let proto = { p: round };
        let obj = Object.create(proto);
        obj["k" + round] = 0;
        obj.x = 1;
        let box = [obj];
        let liveCaller = (0, eval)(`(function (box) {
            function callee(x) {
                let o = box[0];
                return o.x + o.p + x;
            }
            noInline(callee);
            function liveCaller(n) {
                let sum = 0;
                for (let i = 0; i < n; ++i)
                    sum += callee(i);
                return sum;
            }
            noInline(liveCaller);
            return liveCaller;
        })`)(box);
        let expected = innerN * (1 + round) + innerN * (innerN - 1) / 2;
        for (let i = 0; i < warmupCalls; ++i)
            shouldBe(liveCaller(innerN), expected);
        box[0] = { x: 2, p: 3 };
        proto = null;
        obj = null;
        if (round % 2 === 0)
            edenGC();
        else
            gc();
        let postExpected = innerN * 5 + innerN * (innerN - 1) / 2;
        for (let i = 0; i < 10; ++i)
            shouldBe(liveCaller(innerN), postExpected);
        liveCallers.push({ liveCaller, postExpected });
    }
    gc();
    for (let { liveCaller, postExpected } of liveCallers)
        shouldBe(liveCaller(innerN), postExpected);
}
