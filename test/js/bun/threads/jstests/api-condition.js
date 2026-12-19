//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

const lock = new Lock, condition = new Condition;

shouldBe(condition.notify(), 0);
shouldBe(condition.notifyAll(), 0);
for (const wait of ["wait", "asyncWait"]) {
    shouldThrow(() => condition[wait](), TypeError);
    shouldThrow(() => condition[wait]({}), TypeError);
    shouldThrow(() => condition[wait](lock), TypeError);
    lock.hold(() => new Thread(() => shouldThrow(() => condition[wait](lock), TypeError)).join());
}

// notify() wakes one and notifyAll() the rest. Each has the lock again when it wakes.
{
    const changed = new Condition;
    let waiting = 0;
    const threads = Array.from({ length: 4 }, () => new Thread(() => lock.hold(() => {
        waiting++;
        changed.notify();
        condition.wait(lock);
        shouldThrow(() => lock.hold(() => {}), Error);
        waiting--;
        changed.notify();
    })));
    lock.hold(() => {
        while (waiting < 4)
            changed.wait(lock);
        fullGC();
        shouldBe(condition.notify(), 1);
        while (waiting > 3)
            changed.wait(lock);
        shouldBe(condition.notifyAll(), 3);
    });
    threads.forEach(thread => thread.join());
    shouldBe(waiting, 0);
}

// A bounded queue, which hangs if a notification is lost between releasing the lock and blocking.
{
    const notEmpty = new Condition, notFull = new Condition;
    const queue = [];
    const sums = inParallel(4, index => {
        let sum = 0;
        for (let i = 1; i <= 200; i++) {
            lock.hold(() => {
                if (index < 2) {
                    while (queue.length === 2)
                        notFull.wait(lock);
                    queue.push({ i });
                    notEmpty.notify();
                } else {
                    while (!queue.length)
                        notEmpty.wait(lock);
                    sum += queue.shift().i;
                    notFull.notify();
                }
            });
        }
        return sum;
    });
    shouldBe(sums[2] + sums[3], 200 * 201);
}

asyncTest(async () => {
    const notifyFromThread = () => new Thread(() => lock.hold(() => condition.notify()));
    async function shouldBeHeldUntil(release) {
        let wasGranted = false;
        const next = lock.asyncHold(() => { wasGranted = true; });
        for (let i = 0; i < 3; i++)
            await new Promise(resolve => setTimeout(resolve));
        assert(!wasGranted);
        release();
        await next;
    }

    // Under asyncHold(). Either release function ends the hold.
    for (const useFirst of [true, false]) {
        const first = await lock.asyncHold();
        const notifier = notifyFromThread();
        const second = await condition.asyncWait(lock);
        shouldBe(Thread.current.id, 0);
        shouldBe(notifier.join(), 1);
        await shouldBeHeldUntil(useFirst ? first : second);
        shouldThrow(useFirst ? second : first, Error);
    }

    // Under asyncHold(fn), which ends the hold as usual.
    await lock.asyncHold(async () => {
        for (let i = 0; i < 3; i++) {
            notifyFromThread();
            await condition.asyncWait(lock);
        }
    });

    // Under hold(), whose end leaves alone whoever has the lock by then.
    {
        const isHeld = new Latch, mayNotify = new Latch;
        let notifier;
        const promise = lock.hold(() => {
            const promise = condition.asyncWait(lock);
            notifier = new Thread(() => lock.hold(() => {
                isHeld.open();
                mayNotify.wait();
                shouldThrow(() => lock.hold(() => {}), Error);
                condition.notify();
            }));
            isHeld.wait();
            return promise;
        });
        mayNotify.open();
        notifier.join();
        await shouldBeHeldUntil(await promise);
    }

    // Another thread cannot give up this one's hold.
    {
        const release = await lock.asyncHold();
        for (const wait of ["asyncWait", "wait"]) {
            new Thread(() => {
                try {
                    shouldThrow(() => condition[wait](lock), TypeError);
                } finally {
                    condition.notify();
                }
            }).join();
        }
        await shouldBeHeldUntil(release);
    }

    // wait() under asyncHold(fn).
    await lock.asyncHold(() => {
        notifyFromThread();
        condition.wait(lock);
        shouldThrow(() => lock.hold(() => {}), Error);
    });

    // It keeps its thread alive, and goes on there.
    {
        const isWaiting = new Latch;
        const thread = new Thread(() => lock.asyncHold(async () => {
            isWaiting.open();
            await condition.asyncWait(lock);
            return Thread.current;
        }));
        isWaiting.wait();
        lock.hold(() => { fullGC(); shouldBe(condition.notifyAll(), 1); });
        shouldBe(await thread.asyncJoin(), thread);
    }
});
