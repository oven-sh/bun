//@ requireOptions("--useShadowRealm=1", "--useDollarVM=1")

// https://tc39.es/ecma262/#sec-newpromiseresolvethenablejob
function shouldBe(actual, expected, label) {
    if (actual !== expected)
        throw new Error(`${label}: expected ${expected} but got ${actual}`);
}

function outcomeOf(promise) {
    let outcome = "pending";
    promise.then(() => { outcome = "fulfilled"; }, error => { outcome = error; });
    drainMicrotasks();
    return outcome;
}

const other = createGlobalObject();
other.eval(`
    var isOwn;
    function then(resolve, reject) {
        isOwn = resolve instanceof Function && reject instanceof Function;
        resolve(1);
    }
    function revoked() {
        const { proxy, revoke } = Proxy.revocable(then, {});
        revoke();
        return proxy;
    }
`);

const consumers = {
    async await(value) { await value; },
    async return(value) { return value; },
    resolve: value => Promise.resolve(value),
    finally: value => Promise.resolve().finally(() => value),
    async forAwait(value) { for await (const item of [value]); },
    yield: value => (async function* () { yield value; })().next(),
    all: value => Promise.all([value]),
    race: value => Promise.race([value]),
};

const thens = {
    plain: other.then,
    bound: Function.prototype.bind.call(other.then),
    proxy: new other.Proxy(other.then, {}),
    nested: resolve => resolve({ then: other.then }),
    revokedTarget: other.eval("new Proxy(revoked(), { apply: (target, receiver, args) => then(...args) })"),
};

for (const [consumerName, consume] of Object.entries(consumers)) {
    for (const [thenName, then] of Object.entries(thens)) {
        other.isOwn = undefined;
        shouldBe(outcomeOf(consume({ then })), "fulfilled", `${consumerName} ${thenName}`);
        shouldBe(other.isOwn, true, `${consumerName} ${thenName}`);
    }
    shouldBe(outcomeOf(consume(other.eval("({ then(resolve, reject) { reject(2); resolve(3); } })"))), 2, consumerName);
    shouldBe(outcomeOf(consume(other.eval("({ then() { throw 4; } })"))), 4, consumerName);
    shouldBe(outcomeOf(consume({ then: other.revoked() })).name, "TypeError", consumerName);
}

other.promise = Promise.resolve(other.eval("({ then(resolve) { resolve(promise); } })"));
shouldBe(outcomeOf(other.promise) instanceof other.TypeError, true, "resolved with itself");

// The trap of a Proxy of this realm gets functions of this realm, whatever its target is.
for (const target of [other.then, other.revoked(), new ShadowRealm().evaluate("() => {}")]) {
    for (const [consumerName, consume] of Object.entries(consumers)) {
        let isOwn;
        outcomeOf(consume({ then: new Proxy(target, { apply(target, receiver, [resolve]) { isOwn = resolve instanceof Function; } }) }));
        shouldBe(isOwn, true, `${consumerName} trap`);
    }
}

// Each global object has its own async context here. A nested thenable runs in that of the promise's realm.
const resolvingWith = other.eval("value => ({ then(resolve) { resolve(value); } })");
for (const [consumerName, consume] of Object.entries(consumers)) {
    let context;
    $vm.setAsyncContext(consumerName);
    const promise = consume(resolvingWith({ then(resolve) { context = $vm.asyncContext(); resolve(); } }));
    $vm.setAsyncContext(undefined);
    shouldBe(outcomeOf(promise), "fulfilled", `${consumerName} async context`);
    shouldBe(context, consumerName, `${consumerName} async context`);
}

// As in the specification, awaiting another realm's thenable takes as many jobs as Promise.resolve().then().
{
    const order = [];
    Promise.resolve(resolvingWith(Promise.resolve())).then(() => order.push("before"));
    (async () => { await resolvingWith(Promise.resolve()); order.push("await"); })();
    Promise.resolve(resolvingWith(Promise.resolve())).then(() => order.push("after"));
    drainMicrotasks();
    shouldBe(order.join(), "before,await,after", "order");
}

// Resolved later, a nested thenable runs in the async context of that call, and the await continues in its own.
{
    const contexts = [];
    const deferred = other.eval("({ then(resolve) { this.resolve = resolve; } })");
    $vm.setAsyncContext("await");
    (async () => { await deferred; contexts.push($vm.asyncContext()); })();
    $vm.setAsyncContext(undefined);
    drainMicrotasks();
    $vm.setAsyncContext("resolve");
    deferred.resolve({ then(resolve) { contexts.push($vm.asyncContext()); resolve(); } });
    $vm.setAsyncContext(undefined);
    drainMicrotasks();
    shouldBe(contexts.join(), "resolve,await", "deferred");
}
