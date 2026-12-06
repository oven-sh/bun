//@ requireOptions("--useDollarVM=1", "--useExecutableAllocationFuzz=false")
// close() takes effect in code that is compiled, and in code that is running.

function shouldBeClosed(call) {
    try {
        call();
    } catch (error) {
        if (error.message.startsWith("Closed:"))
            return;
        throw error;
    }
    throw new Error("a closed function was called");
}

const makeAdd = () => $vm.ffiStrictFunction({ args: ["i32", "i32"], returns: "i32" }, $vm.ffiFixture("ffi_add_i32"));

for (const iterations of [0, 1, 200, testLoopCount]) {
    const add = makeAdd();
    const hot = new Function("add", "return x => add(x, 1)")(add);
    noInline(hot);
    for (let i = 0; i < iterations; ++i) {
        if (hot(i) !== i + 1)
            throw new Error("bad sum");
    }
    $vm.ffiClose(add);
    $vm.ffiClose(add);
    for (let i = 0; i < 200; ++i)
        shouldBeClosed(() => hot(i));
    shouldBeClosed(() => add());
    shouldBeClosed(() => add("x", "y"));
}

{
    const add = makeAdd();
    let calls = 0;
    shouldBeClosed(() => {
        for (let i = 0; ; ++i) {
            if (i === testLoopCount * 10)
                $vm.ffiClose(add);
            calls = add(calls, 1);
        }
    });
    if (calls !== testLoopCount * 10)
        throw new Error("bad number of calls: " + calls);
}

{
    const add = makeAdd();
    const hot = x => add(x.value, 1);
    noInline(hot);
    const plain = { get value() { return 1; } };
    for (let i = 0; i < testLoopCount; ++i)
        hot(plain);
    shouldBeClosed(() => hot({ get value() { $vm.ffiClose(add); return 1; } }));
}

// One call site, many functions.
{
    const call = (f, x) => f(x, 1);
    noInline(call);
    const functions = Array.from({ length: 4 }, makeAdd);
    for (let i = 0; i < testLoopCount; ++i)
        call(functions[i & 3], i);
    $vm.ffiClose(functions[2]);
    for (let i = 0; i < testLoopCount; ++i) {
        if ((i & 3) === 2)
            shouldBeClosed(() => call(functions[2], i));
        else if (call(functions[i & 3], i) !== i + 1)
            throw new Error("bad sum");
    }
}

shouldBeClosed($vm.ffiStrictFunction({ args: [], returns: "void" }, 0));

if ($vm.useJIT()) {
    const callBack = $vm.ffiStrictFunction({ args: ["ptr", "i32"], returns: "i32" }, $vm.ffiFixture("ffi_call_cb_i32"));
    const last = testLoopCount * 5;
    const pointer = $vm.ffiPermanentCallback({ args: ["i32"], returns: "i32" }, x => {
        if (x === last)
            $vm.ffiClose(callBack);
        return x + 1;
    });
    let x = 0;
    shouldBeClosed(() => {
        while (true)
            x = callBack(pointer, x);
    });
    if (x !== last + 1)
        throw new Error("bad result: " + x);
}
