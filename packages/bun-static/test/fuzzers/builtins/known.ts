// Differences that are not fixed. A reduced case that matches one is counted, and is no finding. A crash never matches.

import type { Finding } from "./run";

/** How it was built and how it differs, what the case has to contain, and what that is. */
const KNOWN: [RegExp, RegExp[], string][] = [
  [
    /ticks/,
    [/\bthen\(|get then/, /yes\((p\d|Promise|\(\{ (get )?then)/],
    "the engine awaits a thenable that gives a promise in fewer jobs than specified",
  ],
  [/steps/, [/spy\(\{\}\)/], "a promise that follows another does not ask the value for `then` again"],
  [/./, [/(\d|ed)Array|View|Buffer/, /"length", \{ value/], "a typed array with a length of its own"],
  [/./, [/return arguments;/, /\.length = /], "a loop over `arguments` whose length is replaced"],
  [
    /^closed/,
    [
      /hit\(("valueOf"|"toString"|h)\) && [^0]/,
      /\.(slice|splice|toSpliced|with|fill|copyWithin|indexOf|lastIndexOf|includes)\b/,
    ],
    "what only may be an object as a position, and changes the array",
  ],
  [
    /./,
    [/structuredClone/, /\bget( \w+)?\(\)|get: |spy\(|Proxy|Iterator\.from/],
    "structuredClone of getters and proxies, where the engine has to take over",
  ],
  [/./, [/Iterator\.concat/, /\.next\.call\(/], "the `next` of a helper of the engine on a static one"],
  [/steps/, [/fromAsync/, /spy\(|get \[Symbol/], "Array.fromAsync asks for the iterator twice"],
  [
    /steps/,
    [/spy\(/, /Error|String/, /new f|construct/],
    "a built-in reads the prototype of new.target after its arguments",
  ],
  [
    /^closed/,
    [/function\* g|= \w+Error|extends/, /\.bind\(/, /\.prototype/],
    "what a bound generator function or subclass inherits as `prototype`",
  ],
  [/^closed/, [/defineProperties|get value\(\)/], "when descriptors are read and refused"],
  [/^closed/, [/return arguments;/, /\] = /], "an element of `arguments` past its length"],
  [
    /^closed/,
    [/bits & 1 \? .*(Int16|Uint8)Array/, /\[\]\.|seal|preventExt/],
    "what only may be a typed array, as an array or sealed",
  ],
  [
    /^closed/,
    [/early/, /\dArray|edArray/, /seal|preventExt/],
    "a typed array that the build has closed takes new names",
  ],
  [/^closed steps/, [/\bm: \[\]\./], "the order of conversions in a method of arrays that an object has as its own"],
  [
    /^closed/,
    [/Object\.seal|early.*preventExtensions\(new Array/, /\.length = |140000|, , |delete|new Array\(/],
    "shortening a sealed array with holes",
  ],
  [/wrong/, [/Float\d\dArray/, /[bB]uffer/, /sort|fill\(255\)|NaN/], "the payload of a NaN"],
  [/^closed/, [/o\d+ = \(?"/, /\dn\b|hit\(/], "asking a string about a key that is an object or a BigInt"],
  [/^closed/, [/return arguments;/, /Descriptor|ownKeys|Names|Symbols/], "the members of `arguments`"],
  [
    /./,
    [
      /patched/,
      /structuredClone|Float16|Big\w+Array|Shared|maxByteLength: |DOMException|Iterator\.concat|Atomics|Proxy|spy\(/,
    ],
    "a changed built-in, as the engine and descriptors for traps see it",
  ],
  [/steps/, [/revocable/, /spy\(|Proxy\(/], "a trap that runs before its revoked target is refused"],
  [
    /exception/,
    [/ownKeys: |revocable/, /return k;/],
    "a loop that leaves at its first key does not ask a proxy above for keys",
  ],
  [/steps/, [/spy\(|Proxy/, /return k;/], "the same"],
  [
    /^closed/,
    [/((\d|ed)Array|View)\)?\.from\(/, /hit\(|note\(/],
    "TypedArray.from calls its function while it iterates, and converts the results afterwards",
  ],
  [
    /./,
    [/Reflect\.construct\(.*, f\d+\)/, /\.bind\(|prototype/, /\b(Map|Set|WeakMap|Date|RegExp|Promise)\b/],
    "a new.target without a prototype gives a built-in that of Object",
  ],
  [
    /./,
    [/new (Date|ArrayBuffer|DOMException)\(/, /__proto__|Object\.create\(|setPrototypeOf/],
    "an heir of a date, a buffer or a DOMException passes for one",
  ],
  [
    /steps/,
    [/(new \w+Array|Array\.from|new View)\(/, /\blength\b/, /spy\(|get \d/],
    "a typed array reads all of an array-like before it converts any",
  ],
  [/./, [/\.drop\(/, /spy\(|Proxy|\bget\b/], "drop() does not read the elements of an array that it passes"],
  [
    /^closed/,
    [/new String\(/, /\[\]\.(unshift|splice)/],
    "what a method of arrays stores in the wrapper of a string before it fails",
  ],
  [
    /exception/,
    [/revocable/, /Array\.isArray/, /class |function |=> \w+\)/],
    "Array.isArray of a revoked proxy of a function",
  ],
  [
    /./,
    [
      /structuredClone/,
      /setPrototypeOf/,
      /new (Map|Set|\w*Error|Failure|Date|ArrayBuffer|String|Number|Boolean)|Object\(|= \//,
    ],
    "structuredClone of a built-in with a plain prototype",
  ],
  [
    /./,
    [/patched/, /WeakRef|FinalizationRegistry|Symbol\.iterator.*(BigInt|\dn\b)/],
    "the system library sees a changed built-in",
  ],
  [/^closed wrong/, [/yield\* [a-z]\d/, /return /], "yield* of a finished generator gives its result again"],
  [
    /steps|wrong/,
    [/\bthen\(yes|get then/, /yes\((p\d|Promise)/, /i < (\d\d|\()/],
    "the jobs of a thenable again, beside a loop that outlasts the log",
  ],
  [
    /./,
    [/return arguments;/, /\] = /, /Array\.from|\.\.\.l| of l/],
    "a loop over `arguments` that gets an element past its length",
  ],
  [/^closed/, [/freeze/, /140000/, /reverse/], "reversing a frozen sparse array without elements"],
  [
    /exception/,
    [/structuredClone/, /\.next\.call\(|return arguments;/],
    "iterators and arguments where the engine clones",
  ],
  [/^closed/, [/Int16Array/, /\.apply\(/], "a method of arrays that is applied to a typed array"],
  [
    /wrong/,
    [/new Uint8Array\(l\d/, /hit\(\S+\) && [^0]/],
    "a conversion changes the array-like that a typed array has read",
  ],
  [/wrong/, [/return arguments;/, /delete l/, /sort/], "the engine's order of the keys of `arguments`"],
  [
    /^closed/,
    [/o\d+ = \(bits.*(BigInt|\d+n)/, /Object\.assign\(o/],
    "Object.assign does not wrap what only may be a BigInt",
  ],
  [
    /^closed/,
    [/early/, /Uint8Array/, /__proto__|Object\.create/, / in o/],
    "the keys of an heir of a typed array from the build",
  ],
  [/./, [/spy\(\{\}\)/, /yes\((p\d|Promise)/], "both differences of promises at once"],
  [
    /^closed (wrong|steps)/,
    [/Reflect\.construct\(f\d+, \(\{ (length: \(\{|get length)/],
    "Reflect.construct reads its list before it refuses the callee",
  ],
  [
    /./,
    [/(t\d+) = new Big/, /new (Uint|Int|Float)\w+\(t\d+\)/],
    "a typed array of numbers is made from an empty one of BigInts",
  ],
  [/wrong/, [/= \/a\//, /setPrototypeOf/, /lastIndex/], "a pattern with a plain prototype gets a second lastIndex"],
  [
    /./,
    [/patched\(\w+\.prototype, 0/, /\.call\(\)/],
    "call() without a receiver takes an element of a prototype for one",
  ],
  [
    /./,
    [/patched\(Object\.prototype, "(get|set|value|writable)"/, /__define[GS]etter__/],
    "__defineGetter__ sees the fields of a descriptor in Object.prototype",
  ],
  [
    /^closed/,
    [/seal|preventExt/, /reverse/, /140000|, ,|\[, |delete|new Array\(|\.length \+?= /],
    "reversing moves the holes of an array that is not extensible",
  ],
  [
    /^closed/,
    [/new \w+\dArray\(a\d|\.set\(a\d/, /hit\(\S+\) && [^0]/],
    "a conversion changes the array that a typed array is reading",
  ],
  [
    /^closed wrong/,
    [/delete o\d+\["(name|length)"\]/, /freeze/, /o\d+ = \((a =>|function|class)/],
    "a function that is frozen later keeps a deleted name or length",
  ],
  [/^closed/, [/\.next\.call\(/], "the `next` of one kind of iterator on another"],
  [/^closed/, [/\{ length: \(?2 \*\* /], "push and slice on an object that is longer than 2^29"],
];

export const isKnown = (text: string, { built, kind }: Finding) =>
  /^(wrong|exception|steps|ticks)$/.test(kind) &&
  KNOWN.some(([how, parts]) => how.test(`${built} ${kind}`) && parts.every(part => part.test(text)));
