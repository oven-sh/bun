//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

const lock = new Lock;

// Starts a thread that has the lock until the returned function is called.
function holdElsewhere() {
    const isHeld = new Latch, mayRelease = new Latch;
    const thread = new Thread(() => lock.hold(() => { isHeld.open(); mayRelease.wait(); }));
    isHeld.wait();
    return () => { mayRelease.open(); thread.join(); };
}
const nextTask = () => new Promise(resolve => setTimeout(resolve));

shouldBe(lock.hold((...args) => args.length), 0);
shouldThrow(() => lock.hold(), TypeError);
shouldThrow(() => lock.asyncHold(1), TypeError);

// Released as by `finally`.
shouldThrow(() => lock.hold(() => { throw new RangeError; }), RangeError);
shouldThrow(() => lock.hold(function recurse() { recurse(); }), RangeError);
shouldBe(new Thread(() => lock.hold(() => 1)).join(), 1);

// Not recursive, and still held after the attempt.
lock.hold(() => {
    for (let i = 0; i < 2; i++)
        shouldBe(shouldThrow(() => lock.hold(() => {}), Error).message, "Lock is not recursive");
    shouldBe(new Lock().hold(() => 1), 1);
});

// Mutual exclusion.
{
    let count = 0, inside = 0;
    inParallel(6, () => {
        for (let i = 0; i < 5000; i++) {
            lock.hold(() => {
                shouldBe(++inside, 1);
                count++;
                inside--;
            });
        }
    });
    shouldBe(count, 30000);
}

// Threads that wait for it do not hold up a collection.
{
    let thread;
    lock.hold(() => {
        thread = new Thread(() => lock.hold(() => 1));
        fullGC();
        fullGC();
    });
    shouldBe(thread.join(), 1);
}

asyncTest(async () => {
    // With a function.
    let didRun = false;
    const promise = lock.asyncHold(() => { didRun = true; return 1; });
    assert(!didRun);
    shouldBe(await promise, 1);
    await shouldReject(lock.asyncHold(() => { throw new RangeError; }), RangeError);
    await shouldReject(lock.asyncHold(async () => { await 1; throw new RangeError; }), RangeError);
    await shouldReject(lock.asyncHold(() => ({ get then() { throw new RangeError; } })), RangeError);
    shouldBe((await shouldReject(lock.asyncHold(() => lock.hold(() => {})), Error)).message, "Lock is not recursive");

    // It is held until the function's promise or thenable settles, and granted in the order asked for.
    {
        const log = [];
        await Promise.all([
            lock.asyncHold(async () => { log.push(1); await nextTask(); await nextTask(); log.push(2); }),
            lock.asyncHold(() => ({ then(resolve) { setTimeout(() => { log.push(3); resolve(); }, 1); } })),
            lock.asyncHold().then(async release => { await nextTask(); log.push(4); release(); }),
            lock.asyncHold(() => log.push(5)),
        ]);
        shouldBe(log.join(), "1,2,3,4,5");
    }

    // A release function works once, on any thread, and never on somebody else's hold.
    {
        const first = await lock.asyncHold();
        new Thread(first).join();
        const second = await lock.asyncHold();
        shouldThrow(first, Error);
        second();
    }

    // It does not block, and runs on the thread that asked.
    {
        const release = holdElsewhere();
        let ranOn;
        const promise = lock.asyncHold(() => { ranOn = Thread.current; });
        await nextTask();
        fullGC();
        shouldBe(ranOn, undefined);
        release();
        await promise;
        shouldBe(ranOn.id, 0);
    }

    // The function stays there even if another thread settles what it awaits.
    {
        const id = await lock.asyncHold(async () => {
            const { promise, resolve } = Promise.withResolvers();
            setTimeout(() => new Thread(resolve));
            await promise;
            return Thread.current.id;
        });
        shouldBe(id, 0);
        shouldBe(Thread.current.id, 0);
    }

    // A request of a thread that is blocked does not keep the lock from others, however long it has waited.
    {
        const release = holdElsewhere();
        const promise = lock.asyncHold(() => 1);
        const other = new Thread(() => lock.hold(() => 2));
        sleepSeconds(0.005);
        release();
        shouldBe(other.join(), 2);
        shouldBe(await new Thread(() => lock.asyncHold(() => 3)).join(), 3);
        shouldBe(await promise, 1);
    }

    // hold() would block the event loop that has to end this thread's asynchronous hold. One that has not begun is no obstacle.
    {
        const pending = lock.asyncHold();
        shouldBe(lock.hold(() => 1), 1);
        const release = await pending;
        shouldThrow(() => lock.hold(() => {}), Error);
        release();
        await lock.asyncHold(async () => {
            await 1;
            shouldThrow(() => lock.hold(() => {}), Error);
        });
        shouldBe(lock.hold(() => 2), 2);
    }

    // Threads that take it back at once starve neither kind of waiter.
    {
        let stop = false;
        const isBusy = new Latch;
        const hogs = Array.from({ length: 2 }, () => new Thread(() => {
            while (!stop)
                lock.hold(() => { isBusy.open(); sleepSeconds(0.002); });
        }));
        isBusy.wait();
        for (let i = 0; i < 5; i++) {
            lock.hold(() => {});
            await lock.asyncHold(() => {});
        }
        stop = true;
        hogs.forEach(thread => thread.join());
    }

    // Both kinds exclude each other.
    {
        let count = 0;
        await Promise.all(inParallel(4, async index => {
            for (let i = 0; i < 200; i++) {
                if (index % 2)
                    lock.hold(() => { count++; });
                else
                    await lock.asyncHold(async () => { const before = count; await 1; count = before + 1; });
            }
        }));
        shouldBe(count, 800);
    }
});
