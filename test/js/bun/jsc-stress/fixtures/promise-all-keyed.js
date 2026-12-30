// @bun
//@ requireOptions("--useAwaitDictionary=1")

function shouldBe(actual, expected) {
    if (!Object.is(actual, expected))
        throw new Error(`expected ${String(expected)} but got ${String(actual)}`);
}

function shouldBeKeys(object, expected) {
    let keys = Reflect.ownKeys(object);
    shouldBe(keys.length, expected.length);
    for (let i = 0; i < keys.length; ++i)
        shouldBe(keys[i], expected[i]);
}

function settle(promise) {
    let result = { status: "pending" };
    promise.then(value => { result = { status: "fulfilled", value }; }, reason => { result = { status: "rejected", reason }; });
    drainMicrotasks();
    return result;
}

function fulfilled(promise) {
    let result = settle(promise);
    if (result.status !== "fulfilled")
        throw new Error(`expected fulfilled but got ${result.status}: ${String(result.reason)}`);
    return result.value;
}

function rejected(promise) {
    let result = settle(promise);
    shouldBe(result.status, "rejected");
    return result.reason;
}

const symbol = Symbol("symbol");

class DerivedPromise extends Promise { }
const constructors = [Promise, DerivedPromise];

for (let C of constructors) {
    {
        let resolveFirst;
        let input = {
            b: new Promise(resolve => { resolveFirst = resolve; }),
            [symbol]: Promise.resolve("symbol"),
            a: 42,
            10: { then(resolve) { resolve("thenable"); } },
            2: DerivedPromise.resolve("derived"),
            ["__proto__"]: "proto",
            4294967295: "not an index",
        };
        let promise = C.allKeyed(input);
        shouldBe(promise instanceof C, true);
        shouldBe(settle(promise).status, "pending");
        resolveFirst("late");
        let result = fulfilled(promise);
        shouldBe(Object.getPrototypeOf(result), null);
        shouldBeKeys(result, ["2", "10", "b", "a", "__proto__", "4294967295", symbol]);
        shouldBe(result[2], "derived");
        shouldBe(result[10], "thenable");
        shouldBe(result.b, "late");
        shouldBe(result.a, 42);
        shouldBe(result.__proto__, "proto");
        shouldBe(result[4294967295], "not an index");
        shouldBe(result[symbol], "symbol");
        let descriptor = Object.getOwnPropertyDescriptor(result, "a");
        shouldBe(descriptor.writable && descriptor.enumerable && descriptor.configurable, true);
    }

    for (let value of [undefined, null, 1, "string", true, 1n, symbol])
        shouldBe(rejected(C.allKeyed(value)) instanceof TypeError, true);

    shouldBeKeys(fulfilled(C.allKeyed({})), []);
    shouldBeKeys(fulfilled(C.allKeyed(Object.create({ inherited: 1 }, { hidden: { value: 2, enumerable: false } }))), []);

    shouldBeKeys(fulfilled(C.allKeyed([1, , 3])), ["0", "2"]);
    {
        // The storage is for the own elements, not for the length.
        let sparse = [];
        sparse.length = 0xffffffff;
        sparse[0xfffffffe] = 1;
        shouldBeKeys(fulfilled(C.allKeyed(sparse)), ["4294967294"]);
    }
    shouldBeKeys(fulfilled(C.allKeyed(Object.assign(function () { }, { x: 1 }))), ["x"]);

    {
        let input = {
            get a() {
                delete this.b;
                Object.defineProperty(this, "c", { enumerable: false });
                this.d = "changed";
                this.f = "added";
                return "a";
            },
            b: 1,
            c: 2,
            d: 3,
            e: 4,
        };
        let result = fulfilled(C.allKeyed(input));
        shouldBeKeys(result, ["a", "d", "e"]);
        shouldBe(result.d, "changed");
    }

    {
        let proxy = new Proxy({ a: 1, b: 2, 5: 3, 1: 4, [symbol]: 5 }, {
            ownKeys() { return [symbol, "b", "5", "a", "1"]; },
        });
        let result = fulfilled(C.allKeyed(proxy));
        shouldBeKeys(result, ["1", "5", "b", "a", symbol]);
        shouldBe(result[1], 4);
        shouldBe(result[5], 3);
        shouldBe(result.a, 1);
        shouldBe(result.b, 2);
        shouldBe(result[symbol], 5);
    }

    {
        let error = new Error("getter");
        shouldBe(rejected(C.allKeyed({ a: 1, get b() { throw error; } })), error);
    }

    {
        let log = [];
        let proxy = new Proxy({ a: 1, b: 2 }, {
            ownKeys(target) { log.push("ownKeys"); return Reflect.ownKeys(target); },
            getOwnPropertyDescriptor(target, key) { log.push(`gopd ${key}`); return Reflect.getOwnPropertyDescriptor(target, key); },
            get(target, key, receiver) { shouldBe(receiver, proxy); log.push(`get ${key}`); return target[key]; },
        });
        shouldBeKeys(fulfilled(C.allKeyed(proxy)), ["a", "b"]);
        shouldBe(log.join(), "ownKeys,gopd a,get a,gopd b,get b");
    }

    // The result goes through the resolve function, so an own "then" makes it a thenable.
    shouldBe(fulfilled(C.allKeyed({ then: resolve => resolve("from then") })), "from then");

    {
        let error = new Error("first");
        shouldBe(rejected(C.allKeyed({ a: new Promise(() => { }), b: Promise.reject(error), c: Promise.reject(new Error("second")) })), error);
    }
}

{
    function Constructor(executor) {
        this.resolved = [];
        executor(value => { this.resolved.push(value); }, error => { throw error; });
    }
    Constructor.resolve = value => value;

    let thenable = {
        then(onFulfilled) {
            shouldBe(onFulfilled.length, 1);
            shouldBe(onFulfilled.name, "");
            onFulfilled("first");
            onFulfilled("second");
        }
    };
    let { resolved } = Promise.allKeyed.call(Constructor, { a: thenable, b: thenable });
    shouldBe(resolved.length, 1);
    shouldBe(JSON.stringify(resolved[0]), `{"a":"first","b":"first"}`);
}

// The promise's own "then" takes the path with element functions, with the intrinsic constructor.
{
    let promise = Promise.resolve("own");
    promise.then = function (onFulfilled, onRejected) {
        return Promise.prototype.then.call(this, onFulfilled, onRejected);
    };
    shouldBe(JSON.stringify(fulfilled(Promise.allKeyed({ a: promise, b: 1 }))), `{"a":"own","b":1}`);
}

// Many properties, so that both the input and the result become dictionaries.
{
    let input = {};
    for (let i = 0; i < 520; ++i)
        input["key" + i] = i % 2 ? i : Promise.resolve(i);
    let result = fulfilled(Promise.allKeyed(input));
    shouldBeKeys(result, Reflect.ownKeys(input));
    for (let i = 0; i < 520; ++i)
        shouldBe(result["key" + i], i);
}

{
    let resolvers = [];
    let input = {};
    for (let i = 0; i < 20; ++i)
        input["gc" + i] = new Promise(resolve => resolvers.push(resolve));
    let promise = Promise.allKeyed(input);
    input = null;
    fullGC();
    for (let i = 19; i >= 0; --i)
        resolvers[i]({ i });
    let result = fulfilled(promise);
    for (let i = 0; i < 20; ++i)
        shouldBe(result["gc" + i].i, i);
}
