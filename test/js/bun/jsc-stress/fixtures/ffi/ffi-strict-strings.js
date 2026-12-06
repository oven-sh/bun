//@ requireOptions("--useDollarVM=1", "--useExecutableAllocationFuzz=false")
// The copies of strings last as long as their call, whatever happens in it.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`got ${String(actual)} instead of ${String(expected)}`);
}

const strlen = $vm.ffiStrictFunction({ args: ["ptr"], returns: "u64" }, $vm.ffiFixture("ffi_strlen"));
const strings = [["", 0n], ["abc", 3n], ["\xe9", 2n], ["€", 3n], ["😀", 4n], ["\ud83d", 3n], ["x".repeat(100000), 100000n]];
for (let i = 0; i < testLoopCount; ++i) {
    const [string, length] = strings[i % 997 ? i % (strings.length - 1) : strings.length - 1];
    shouldBe(strlen(string), length);
    shouldBe(strlen(string + (i & 7)), length + 1n);
}

// An error behind a string that was copied.
const lastByte = $vm.ffiStrictFunction({ args: ["ptr", "u64"], returns: "i32" }, $vm.ffiFixture("ffi_view_last_byte"));
const hot = (string, length) => lastByte(string, length);
noInline(hot);
for (let i = 0; i < testLoopCount; ++i) {
    try {
        shouldBe(hot("abc", i % 5 ? 3 : -1), 99);
        shouldBe(!(i % 5), false);
    } catch (error) {
        shouldBe(error.message, "InvalidValue:1");
    }
    shouldBe($vm.ffiArenaDepth(), 0);
}

if ($vm.useJIT()) {
    const callThenStrlen = $vm.ffiStrictFunction({ args: ["ptr", "ptr"], returns: "u64" }, $vm.ffiFixture("ffi_call_cb_then_strlen"));
    let depth = 0;
    let throws = false;
    const nest = () => {
        const length = 3000 >> depth;
        shouldBe(callThenStrlen("y".repeat(length), pointer), BigInt(length));
    };
    const pointer = $vm.ffiPermanentCallback({ args: [], returns: "void" }, () => {
        if (depth === 4) {
            if (throws)
                throw new Error("thrown");
            shouldBe(strlen("z".repeat(5000)), 5000n);
            return;
        }
        ++depth;
        try {
            nest();
        } finally {
            --depth;
        }
    });
    for (let i = 0; i < testLoopCount; ++i) {
        throws = !(i % 11);
        try {
            nest();
            shouldBe(throws, false);
        } catch (error) {
            shouldBe(error.message, "thrown");
        }
        shouldBe($vm.ffiArenaDepth(), 0);
    }
}
