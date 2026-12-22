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
        let error = new Error("rejected");
        let result = fulfilled(C.allSettledKeyed({
            a: Promise.resolve(1),
            b: Promise.reject(error),
            c: { then(resolve, reject) { reject(error); } },
            d: DerivedPromise.reject(error),
            e: 5,
            [symbol]: DerivedPromise.resolve(6),
        }));
        shouldBe(Object.getPrototypeOf(result), null);
        shouldBeKeys(result, ["a", "b", "c", "d", "e", symbol]);
        shouldBe(JSON.stringify(result.a), `{"status":"fulfilled","value":1}`);
        for (let key of ["b", "c", "d"]) {
            shouldBeKeys(result[key], ["status", "reason"]);
            shouldBe(result[key].status, "rejected");
            shouldBe(result[key].reason, error);
        }
        shouldBe(JSON.stringify(result.e), `{"status":"fulfilled","value":5}`);
        shouldBe(result[symbol].value, 6);
        shouldBe(Object.getPrototypeOf(result.a), Object.prototype);
    }

    {
        let resolveFirst;
        let promise = C.allSettledKeyed({
            b: new Promise(resolve => { resolveFirst = resolve; }),
            [symbol]: 1,
            a: 2,
            10: 3,
            2: 4,
            ["__proto__"]: 5,
            4294967295: 6,
        });
        shouldBe(promise instanceof C, true);
        shouldBe(settle(promise).status, "pending");
        resolveFirst("late");
        let result = fulfilled(promise);
        shouldBeKeys(result, ["2", "10", "b", "a", "__proto__", "4294967295", symbol]);
        shouldBe(result.b.value, "late");
        shouldBe(result.__proto__.value, 5);
    }

    for (let value of [undefined, null, 1, "string", true, 1n, symbol])
        shouldBe(rejected(C.allSettledKeyed(value)) instanceof TypeError, true);

    shouldBeKeys(fulfilled(C.allSettledKeyed({})), []);
    shouldBeKeys(fulfilled(C.allSettledKeyed(Object.create({ inherited: 1 }, { hidden: { value: 2, enumerable: false } }))), []);

    shouldBeKeys(fulfilled(C.allSettledKeyed([1, , 3])), ["0", "2"]);
    {
        // The storage is for the own elements, not for the length.
        let sparse = [];
        sparse.length = 0xffffffff;
        sparse[0xfffffffe] = 1;
        shouldBeKeys(fulfilled(C.allSettledKeyed(sparse)), ["4294967294"]);
    }
    shouldBeKeys(fulfilled(C.allSettledKeyed(Object.assign(function () { }, { x: 1 }))), ["x"]);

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
        let result = fulfilled(C.allSettledKeyed(input));
        shouldBeKeys(result, ["a", "d", "e"]);
        shouldBe(result.d.value, "changed");
    }

    {
        let proxy = new Proxy({ a: 1, b: 2, 5: 3, 1: 4, [symbol]: 5 }, {
            ownKeys() { return [symbol, "b", "5", "a", "1"]; },
        });
        let result = fulfilled(C.allSettledKeyed(proxy));
        shouldBeKeys(result, ["1", "5", "b", "a", symbol]);
        shouldBe(result[1].value, 4);
        shouldBe(result[5].value, 3);
        shouldBe(result.a.value, 1);
        shouldBe(result.b.value, 2);
        shouldBe(result[symbol].value, 5);
    }

    {
        let error = new Error("getter");
        shouldBe(rejected(C.allSettledKeyed({ a: 1, get b() { throw error; } })), error);
    }

    {
        let log = [];
        let proxy = new Proxy({ a: 1, b: 2 }, {
            ownKeys(target) { log.push("ownKeys"); return Reflect.ownKeys(target); },
            getOwnPropertyDescriptor(target, key) { log.push(`gopd ${key}`); return Reflect.getOwnPropertyDescriptor(target, key); },
            get(target, key, receiver) { shouldBe(receiver, proxy); log.push(`get ${key}`); return target[key]; },
        });
        shouldBeKeys(fulfilled(C.allSettledKeyed(proxy)), ["a", "b"]);
        shouldBe(log.join(), "ownKeys,gopd a,get a,gopd b,get b");
    }
}

{
    function Constructor(executor) {
        this.resolved = [];
        executor(value => { this.resolved.push(value); }, error => { throw error; });
    }
    Constructor.resolve = value => value;

    let both = {
        then(onFulfilled, onRejected) {
            for (let func of [onFulfilled, onRejected]) {
                shouldBe(func.length, 1);
                shouldBe(func.name, "");
            }
            onRejected("reason");
            onFulfilled("value");
        }
    };
    let { resolved } = Promise.allSettledKeyed.call(Constructor, { a: both, b: both });
    shouldBe(resolved.length, 1);
    shouldBe(JSON.stringify(resolved[0]), `{"a":{"status":"rejected","reason":"reason"},"b":{"status":"rejected","reason":"reason"}}`);
}

// The promise's own "then" takes the path with element functions, with the intrinsic constructor.
{
    let promise = Promise.resolve("own");
    promise.then = function (onFulfilled, onRejected) {
        return Promise.prototype.then.call(this, onFulfilled, onRejected);
    };
    shouldBe(JSON.stringify(fulfilled(Promise.allSettledKeyed({ a: promise }))), `{"a":{"status":"fulfilled","value":"own"}}`);
}

// Many properties, so that both the input and the result become dictionaries.
{
    let input = {};
    for (let i = 0; i < 520; ++i)
        input["key" + i] = i % 2 ? i : Promise.resolve(i);
    let result = fulfilled(Promise.allSettledKeyed(input));
    shouldBeKeys(result, Reflect.ownKeys(input));
    for (let i = 0; i < 520; ++i)
        shouldBe(result["key" + i].value, i);
}

{
    let resolvers = [];
    let input = {};
    for (let i = 0; i < 20; ++i)
        input["gc" + i] = new Promise(resolve => resolvers.push(resolve));
    let promise = Promise.allSettledKeyed(input);
    input = null;
    fullGC();
    for (let i = 19; i >= 0; --i)
        resolvers[i]({ i });
    let result = fulfilled(promise);
    for (let i = 0; i < 20; ++i)
        shouldBe(result["gc" + i].value.i, i);
}
