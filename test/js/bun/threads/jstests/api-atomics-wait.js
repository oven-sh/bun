//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

{
    const object = { key: NaN };
    shouldBe(Atomics.wait(object, "key", 1), "not-equal");
    shouldBe(Atomics.wait(object, "key", NaN, 0), "timed-out");
    shouldBe(Atomics.wait(object, "key", NaN, -1), "timed-out");
    shouldBe(Atomics.wait(object, "key", NaN, 1), "timed-out");
    shouldBe(JSON.stringify(Atomics.waitAsync(object, "key", 1)), `{"async":false,"value":"not-equal"}`);
    shouldBe(JSON.stringify(Atomics.waitAsync(object, "key", NaN, 0)), `{"async":false,"value":"timed-out"}`);
    shouldBe(Atomics.notify(object, "key"), 0);
}

// Two spellings of a key are one place.
{
    const symbol = Symbol();
    const object = { 7: null, name: null, [symbol]: null };
    for (const [waited, notified] of [[7, "7"], ["7", 7], [["na", "me"].join(""), "name"], [symbol, symbol]]) {
        const thread = new Thread(() => Atomics.wait(object, waited, null));
        while (!Atomics.notify(object, notified))
            sleepSeconds(0.0001);
        shouldBe(thread.join(), "ok");
    }
}

// A mutex made of one property.
{
    const mutex = { state: "free" };
    let count = 0;
    inParallel(4, () => {
        for (let i = 0; i < 3000; i++) {
            if (Atomics.compareExchange(mutex, "state", "free", "held") !== "free") {
                while (Atomics.exchange(mutex, "state", "contended") !== "free")
                    Atomics.wait(mutex, "state", "contended");
            }
            count++;
            if (Atomics.exchange(mutex, "state", "free") === "contended")
                Atomics.notify(mutex, "state", 1);
        }
    });
    shouldBe(count, 12000);
}

// A wait that times out as it is notified counts on both sides or on neither.
{
    const object = { key: 0 };
    let isDone = false;
    const [woken, notified] = inParallel(2, index => {
        let count = 0;
        if (index) {
            for (; !isDone; sleepSeconds(0.00005))
                count += Atomics.notify(object, "key");
        } else {
            for (let i = 0; i < 200; i++)
                count += Atomics.wait(object, "key", 0, 0.05) === "ok";
            isDone = true;
        }
        return count;
    });
    shouldBe(woken, notified);
}

asyncTest(async () => {
    const object = { key: 0, other: 0 };
    shouldBe(await Atomics.waitAsync(object, "key", 0, 1).value, "timed-out");

    // As many as asked for, in order, of that property of that object.
    const order = [];
    const waits = [0, 1, 2, 3].map(i => {
        const result = Atomics.waitAsync(object, "key", 0);
        shouldBe(result.async, true);
        return result.value.then(value => order.push(i + value + Thread.current.id));
    });
    fullGC();
    shouldBe(Atomics.notify(object, "other"), 0);
    shouldBe(Atomics.notify({ key: 0 }, "key"), 0);
    shouldBe(Atomics.notify(object, "key", 0), 0);
    shouldBe(Atomics.notify(object, "key", -1), 0);
    shouldBe(new Thread(() => Atomics.notify(object, "key", 1)).join(), 1);
    await waits[0];
    shouldBe(order.join(), "0ok0");
    shouldBe(Atomics.notify(object, "key", Infinity), 3);
    await Promise.all(waits);
    shouldBe(order.join(), "0ok0,1ok0,2ok0,3ok0");

    // It keeps its thread alive and settles there. A timeout that was not needed does not.
    const isWaiting = new Latch;
    const thread = new Thread(async () => {
        shouldBe(await Atomics.waitAsync(object, "key", 0, 1).value, "timed-out");
        const { value } = Atomics.waitAsync(object, "key", 0, 1e9);
        isWaiting.open();
        shouldBe(await value, "ok");
        return Thread.current;
    });
    isWaiting.wait();
    shouldBe(Atomics.notify(object, "key"), 1);
    shouldBe(await thread.asyncJoin(), thread);
});
