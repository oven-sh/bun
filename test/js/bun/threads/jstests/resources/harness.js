function assert(condition, message = "assertion failed") {
    if (!condition)
        throw new Error(message);
}

function shouldBe(actual, expected) {
    if (!Object.is(actual, expected))
        throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}

function shouldThrow(func, errorType) {
    try {
        func();
    } catch (error) {
        assert(error instanceof errorType, `expected ${errorType.name}, got ${error}`);
        return error;
    }
    throw new Error(`expected ${errorType.name}, but nothing was thrown`);
}

// Calls func(index) on that many threads, which all start at the same time. Returns their results.
function inParallel(count, func) {
    const gate = { waiting: count };
    const threads = Array.from({ length: count }, (_, index) => new Thread(() => {
        if (Atomics.sub(gate, "waiting", 1) === 1)
            Atomics.notify(gate, "waiting");
        for (let waiting; waiting = Atomics.load(gate, "waiting");)
            Atomics.wait(gate, "waiting", waiting);
        return func(index);
    }));
    return threads.map(thread => thread.join());
}

async function shouldReject(promise, errorType) {
    try {
        await promise;
    } catch (error) {
        assert(error instanceof errorType, `expected ${errorType.name}, got ${error}`);
        return error;
    }
    throw new Error(`expected ${errorType.name}, but the promise was fulfilled`);
}

// The test fails unless the promise that func returns is fulfilled.
function asyncTest(func) {
    asyncTestStart(1);
    func().then(asyncTestPassed, error => {
        setTimeout(() => { throw error; });
    });
}

var Latch = class {
    isOpen = false;

    open() {
        Atomics.store(this, "isOpen", true);
        Atomics.notify(this, "isOpen");
    }

    wait() {
        Atomics.wait(this, "isOpen", false);
    }
};

// Then a plain flag can pass the accesses around it, so a test has to use Atomics. Set by the options of a test that asks.
globalThis.hasWeakMemoryOrder ??= false;
