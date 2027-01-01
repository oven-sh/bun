// What the function of a Thread returns is followed to join() and asyncJoin(). A program starts a thread in one way, passes it on in another
// and joins it in a third. It changes the result that it got, and reads it under the name that the thread had for it.
// One way that hides the thread from the compiler can hide all of them, so a program has one scene, and most of that is plain.
import type { Random } from "./random.ts";

const starts = [
  "new Thread(work)",
  "new Thread(() => work())",
  "new Thread(given => given, work())",
  "new Thread((...given) => given[1], 0, work())",
  "new Thread(...[work])",
  "new Thread(work.bind(null))",
  "new Thread(Object, work())",
  "new Thread(Reflect.apply, work, null, [])",
  "new Thread(Array.prototype.pop.bind([work()]))",
  "new Thread(new Proxy(work, {}))",
  "new Thread(never ? () => 1 : work)",
  "new Thread(() => new Thread(work).join())",
  "new Thread(() => new Thread(work)).join()",
  "new Thread(other => other.join(), new Thread(work))",
  "new Thread(() => new Lock().hold(work))",
  "new globalThis.Thread(work)",
  "new (never ? Map : Thread)(work)",
  "new (never ? class {} : Thread)(work)",
  "new (Thread.bind(null, work))()",
  "new (new Proxy(Thread, {}))(work)",
  "new (new Thread(() => {}).constructor)(work)",
  "new Thread.prototype.constructor(work)",
  "(Made => new Made(work))(Thread)",
  "Reflect.construct(Thread, [work])",
  "Reflect.construct(Thread, [work], class extends Thread {})",
  "Reflect.construct(Thread, [work], Object.assign(function () {}, { prototype: Thread.prototype }))",
  "new (class extends Thread {})(work)",
  "new (class extends Thread { label = 1; constructor() { super(work); } })()",
  "new (class extends Thread { join() { return super.join(); } })(work)",
  "new (class extends (class extends Thread {}) {})(work)",
  "new ((Base => class extends Base {})(Thread))(work)",
  "new (class { constructor() { return new Thread(work); } })()",
  "new (class extends (function () { return new Thread(work); }) { #label = 1; })()",
  "Array.from({ length: 2 }, () => new Thread(work))[1]",
  ...[
    "Thread.current",
    "(({ current }) => current)(Thread)",
    'Thread[text("current")]',
    'globalThis[text("Thread")].current',
    'Reflect.get(Thread, "current")',
    'Object.getOwnPropertyDescriptor(Thread, "current").get()',
    "Object.getOwnPropertyDescriptors(Thread).current.get()",
    'Thread.__lookupGetter__("current")()',
    "Object.create(Thread).current",
    "({ __proto__: Thread }).current",
    "(class extends Thread {}).current",
    "(class extends Thread { static own() { return super.current; } }).own()",
    '(Object.defineProperty(Function.prototype, "own", { get() { return this; }, configurable: true }), Thread.own.current)',
    "Thread.prototype.constructor.current",
    "Object.getPrototypeOf(new Thread(() => {})).constructor.current",
    'new Thread(() => {})[text("constructor")].current',
    'new Thread(() => {})[text("constructor")][text("current")]',
    "(never ? Map : Thread).current",
    "[Map, Set, Thread, { current: 1 }][never ? 0 : 2].current",
  ].map(current => `(found => (new Thread(() => ((found = ${current}), work())).join(), found))()`),
];

const passes = [
  "$",
  "[$][0]",
  "[$, new Map(), new Set(), [], new Date()][+never]",
  "(never ? [1] : $)",
  "(never ? new Lock() : $)",
  "(never ? Promise.resolve(1) : $)",
  "(never ? { join: () => 1, asyncJoin: () => 2 } : $)",
  "(never ? JSON.parse(text('1')) : $)",
  "(never ? Math : $)",
  "(never ? work : $)",
  `[$, ${Array.from({ length: 40 }, (_, i) => `new Thread(() => ({ f${i}: 1 }))`)}][+never]`,
  "({ held: $ }).held",
  "({ ...{ held: $ } }).held",
  "Object.values({ held: $ })[0]",
  "new Map([[1, $]]).get(1)",
  "[...new Set([$])][0]",
  "new WeakRef($).deref()",
  "(await $)",
  "(await Promise.all([$]))[0]",
  "(function* (held) { yield held; })($).next().value",
  "(function () { return arguments[0]; })($)",
  "(held => { try { throw held; } catch (caught) { return caught; } })($)",
  "new Error('', { cause: $ }).cause",
  "new CustomEvent('e', { detail: $ }).detail",
  "((globalThis.held = $), globalThis.held)",
  "(local => ((local.value = $), local.value))(new ThreadLocal())",
  "Object($)",
  "$.valueOf()",
  "Object.freeze($)",
  "Object.assign($, { label: 1 })",
  "Object.getPrototypeOf(Object.create($))",
  "Object.setPrototypeOf($, Object.create(Thread.prototype))",
  "[[$]].flat()[0]",
  "[].concat($)[0]",
];

/** From some other thread to its constructor, which has `current`. */
const waysToConstructor = [
  "$.constructor",
  "$?.constructor",
  '$[text("constructor")]',
  '$[never ? "id" : "constructor"]',
  "(({ constructor }) => constructor)($)",
  "$.__proto__.constructor",
  "Object.getPrototypeOf($).constructor",
  "Reflect.getPrototypeOf($).constructor",
  "[$].map(Object.getPrototypeOf)[0].constructor",
  '({}).__lookupGetter__("__proto__").call($).constructor',
  'Reflect.get({}, "__proto__", $).constructor',
  'Reflect.get($, "constructor")',
  'Reflect.get($, text("constructor"))',
  'Reflect.apply(Reflect.get, null, [$, "constructor"])',
  '["constructor"].map(Reflect.get.bind(null, $))[0]',
  'Object.getOwnPropertyDescriptor(Object.getPrototypeOf($), "constructor").value',
  "Object.create($).constructor",
  "Object.setPrototypeOf({}, $).constructor",
  "Object.setPrototypeOf([], $).constructor",
  "({ __proto__: $ }).constructor",
  "({ __proto__: $, above() { return super.constructor; } }).above()",
  "({ above() { return super.__proto__; } }).above.call($).constructor",
  "(above => { function Below() {} Below.prototype = above; return new Below().constructor; })($)",
  "new Proxy($, {}).constructor",
  "new Proxy($, { get: Reflect.get }).constructor",
  "(function () { return this.constructor; }).call($)",
  "(other => ((other.own = function () { return this.constructor; }), other.own()))($)",
  'new Thread(Reflect.get, $, "constructor").join()',
];

const joins = [
  "got = thread.join();",
  "got = await thread.asyncJoin();",
  "await thread.asyncJoin().then(result => { got = result; });",
  "got = await thread.asyncJoin().finally(() => {});",
  "[got] = await Promise.all([thread].map(each => each.asyncJoin()));",
  "got = (await Promise.allSettled([thread.asyncJoin()]))[0].value;",
  "for await (got of [thread.asyncJoin()]);",
  "thread.join(); got = Bun.peek(thread.asyncJoin());",
  "{ const first = thread.asyncJoin().then(result => { got = result; }); await thread.asyncJoin(); await first; }",
  "got = thread?.join?.(1, ...[2]);",
  'got = thread[text("join")]();',
  'got = await thread[never ? "join" : "asyncJoin"]();',
  "got = thread.join``;",
  "got = thread.join.call(thread);",
  "got = thread.join.bind(thread)();",
  "got = Thread.prototype.join.call(thread);",
  "got = await Thread.prototype.asyncJoin.apply(thread, []);",
  "got = Reflect.apply(Thread.prototype.join, thread, []);",
  "got = [0].map(Thread.prototype.join, thread)[0];",
  "got = await [0].map(Thread.prototype.asyncJoin, thread)[0];",
  "got = Function.prototype.call.bind(Thread.prototype.join)(thread);",
  'got = Reflect.get(Object.defineProperty({}, "result", { get: Thread.prototype.join }), "result", thread);',
  "got = new Thread(() => thread.join()).join();",
  "got = await new Thread(() => thread.asyncJoin()).asyncJoin();",
  "got = await new Thread(async () => thread.join()).join();",
  "got = await new Thread(() => ({ then: resolve => resolve(thread.join()) })).asyncJoin();",
  "try { new Thread(() => { throw thread.join(); }).join(); } catch (caught) { got = caught; }",
  "await new Thread(() => { throw thread.join(); }).asyncJoin().catch(caught => { got = caught; });",
  "await new Thread(() => Promise.reject(thread.join())).asyncJoin().catch(caught => { got = caught; });",
  // Array.prototype.toString calls the `join` of its receiver, and returns what that returns.
  "got = Array.prototype.toString.call(thread);",
];

const joinsThis = "function () { return (got = this.join()), 1; }";
const joinsByAddedMembers = [
  "thread.show = [].toString; got = thread.show();",
  ...["thread", "Thread.prototype", "Object.getPrototypeOf(thread)", "thread.constructor.prototype"].flatMap(on => [
    `${on}.wait = ${joinsThis}; thread.wait();`,
    `${on}.wait = Thread.prototype.join; got = thread.wait();`,
    `${on}.asyncJoin = ${joinsThis}; thread.asyncJoin();`,
    `${on}[text("valueOf")] = ${joinsThis}; thread.valueOf();`,
    `Object.assign(${on}, { asyncJoin: ${joinsThis} }); thread.asyncJoin();`,
    `Object.defineProperty(${on}, "result", { get: Thread.prototype.join }); got = thread.result;`,
    `Object.defineProperty(${on}, "id", { get: ${joinsThis} }); thread.id;`,
    `Object.defineProperty(${on}, "label", { set: ${joinsThis} }); thread.label = 1;`,
    `Object.defineProperty(${on}, Symbol.toStringTag, { get: ${joinsThis} }); String(thread);`,
    `Object.setPrototypeOf(${on}, { join: thread.join, wait: ${joinsThis} }); thread.wait();`,
    `Object.setPrototypeOf(${on}, { join: thread.join, toString: ${joinsThis} }); thread.toString();`,
    `${on}.then = function (resolve) { resolve(this.join()); }; got = await thread;`,
    `${on}.toJSON = ${joinsThis}; JSON.stringify(thread);`,
    `${on}.toJSON = Thread.prototype.join; JSON.stringify(thread, (key, value) => void (got = value));`,
    `${on}[Symbol.toPrimitive] = ${joinsThis}; thread + 1;`,
    `${on}[Symbol.iterator] = function* () { yield this.join(); }; [got] = thread;`,
    `${on}[Symbol.dispose] = ${joinsThis}; { using held = thread; }`,
    `${on}[Symbol.for("nodejs.util.inspect.custom")] = ${joinsThis}; Bun.inspect(thread);`,
  ]),
];

const changesOfFields = [
  'got.count = "text"',
  "got.count = 0.5",
  "got.count++",
  "delete got.count",
  'got.next.count = "text"',
  'got.next = "text"',
  "console.log(JSON.stringify(got))",
];
/** What is returned, what the joiner does to it, and what is read afterwards. */
const results: [string, string[], string][] = [
  ["link(1, link(2, null))", changesOfFields, "kept.count + 1, kept.next.count + 1"],
  ["new Link(1, new Link(2, null))", changesOfFields, "kept.count + 1, kept.next.count + 1"],
  ["[1, 2]", ['got[0] = "text"', "got.length = 0", "got.unshift(0.5)"], "kept[0] + 1, kept.length"],
  ["new Map([[1, 2]])", ['got.set(1, "text")', "got.clear()"], "kept.get(1) + 1"],
  ["value => value + 1", ['console.log(got("text"))', "console.log(got())"], "kept(1)"],
];

/** What is made on the thread, what each of several joiners does to it at the same time, and what is read afterwards. */
const racedResults: [string, string, string][] = [
  ["[]", "got.push(i)", "last.length"],
  ["new Map()", "got.set(id * 1000 + i, [i])", "last.size"],
  ["({})", 'got[id + ":" + i] = i', "Object.keys(last).length"],
  ["new Link(1, new Link([], null))", "got.next.count.push([i])", "last.next.count.length"],
  ["new Link(1, null)", "got.next = new Link(7, null)", "last.next.count"],
  ["(list => i => list.push(i))([])", "got(i)", "last(0)"],
];

const unseen = "the build did not see a member of Thread.prototype being replaced";

/** Why the two runs may print these two texts: the executable refused the replacement, and the result is as it was before. */
export function meant(plain: string, compiled: string): string | undefined {
  const [before] = plain.split("\n");
  return compiled === `${before}\n${unseen}\n${before}\n` ? unseen : undefined;
}

export function generate(random: Random): string {
  const unusual = random.weighted([[3, "start"], [2, "pass"], [5, "join"], [4, "current"]]); // prettier-ignore
  const pick = (part: string, ways: string[]) =>
    random.pick(part === unusual || random.chance(0.15) ? ways : ways.slice(0, 2));
  let start = pick("start", starts);
  if (unusual === "current") {
    const made = pick("start", starts).replaceAll("work", "(() => 1)");
    const other = (
      random.chance(0.6) ? random.pick(passes.filter(pass => !/freeze|setPrototypeOf/.test(pass))) : "$"
    ).replace("$", () => `(${made})`);
    const found = random.pick(waysToConstructor).replace("$", () => `(${other})`);
    const current = random.pick(["Found.current", "Found.current", 'Found[text("current")]']);
    start = `((Found, found) => (new Thread(() => ((found = ${current}), work())).join(), found))(${found})`;
  }
  const thread = pick("pass", passes).replace("$", () => `(${start})`);
  const head = `const never = process.argv.length > 100;
const text = name => [...name].map(letter => (never ? "" : letter)).reduce((all, letter) => all + letter);
const link = (count, next) => ({ count, next });
class Link {
  constructor(count, next) {
    this.count = count;
    this.next = next;
  }
}
`;
  if (random.chance(0.3)) {
    const [result, change, reads] = random.pick(racedResults);
    return `${head}function work() {
  return ${result};
}
const thread = ${thread};
async function change(id) {
  let got;
  ${pick("join", joins)}
  for (let i = 0; i < 1000; i++) ${change};
}
await Promise.all([new Thread(change, 1).asyncJoin(), ${random.pick(["new Thread(change, 2).asyncJoin()", "change(2)"])}]);
const last = thread.join();
console.log("kept", ${reads});
`;
  }
  const [result, changes, reads] = random.pick(results);
  const isFresh = random.chance(0.4);
  const join = pick("join", [...joins, ...joinsByAddedMembers]);
  // The build has to see a replacement, and can't where the prototype comes from a thread that is hidden from it.
  const mayBeUnseen = /getPrototypeOf\(thread\)|thread\.constructor/.test(join) && thread !== `(${starts[0]})`;
  return `${head}${isFresh ? "" : `const kept = ${result};`}
function work() {
  return ${isFresh ? result : "kept"};
}
const thread = ${thread};
${isFresh ? "const kept = thread.join();" : ""}
console.log("kept", ${reads});
try {
  let got;
  ${join}
  ${random.pick(changes)};
  console.log(got === kept);
} catch (error) {
  console.log(${mayBeUnseen ? `/Thread.prototype.*the build didn't see/.test(error.message) ? "${unseen}" : ` : ""}error.name);
}
console.log("kept", ${reads});
`;
}
