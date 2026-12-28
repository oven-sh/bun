// Uses of the language's built-ins whose every step only the prelude of an open program follows.

import { keyOf, type Class } from "./infer";
import { admits, keysOf } from "./keys";
import type { Plan } from "./plan";
import { HIDDEN } from "./scope";
import type { Instr } from "./ssa";
import { NULLISH, type Type } from "./types";

/** The members that built-ins read off a pattern or a promise. */
const FOLLOWED = /^(exec|flags|global|unicode|constructor|then)$/;

/** An error of a closed program inherits its `stack`. Code that asks mostly takes any object, so one class of errors is enough. */
function asksForOwnStack(inference: Plan["inference"], i: Instr) {
  const { realm, paths, prototypes } = inference.snapshot;
  const [f, receiver, ...given] = i.args
    .slice(+(i.args[0].type.only === realm.Function.prototype.call))
    .map(v => v.type);
  const name = `${paths.get(f.only)?.flat().at(-1)}`;
  const [object, key] = name === "hasOwnProperty" ? [receiver, ...given] : given;
  const asks = /^(hasOwn|hasOwnProperty|getOwnPropertyDescriptor)$/.test(name)
    ? key && realm.__mentions.stackKey && admits(keysOf(key), "stack")
    : /^(getOwnPropertyNames|getOwnPropertyDescriptors|ownKeys)$/.test(name);
  const isError = (c: Class) =>
    !c.host && inference.inherits(c, realm.Error.prototype) && !(c.singleton && prototypes.has(c.singleton));
  return asks && object?.cls.some(isError);
}

/** `callee` is the path of the built-in that `i` calls. A type with other classes too may only be imprecise, and says nothing. */
export function unusualUse({ inference, owner }: Plan, i: Instr, callee: string): string | undefined {
  const { RegExp, Promise, Error } = inference.snapshot.realm;
  const [subject, , first, second] = i.args.map(v => v.type);
  const isA = (t: Type | undefined, C: Function) =>
    !!t?.cls.length && t.cls.every(c => inference.inherits(c, C.prototype));

  // Loggers copy an error this way. What is caught may also be of the engine.
  if (i.op === "call" && asksForOwnStack(inference, i)) return "the own properties of an error";

  if (
    i.op === "instanceof" &&
    inference.snapshot.prelude("FUNCTION_PROTOTYPES").findIndex((o: object) => o.constructor === i.args[1].type.only) >
      0
  )
    if (subject.cls.some(c => c.code?.fn.prelude && c.code.fn.parent?.name === "bind"))
      return "the kind of a bound function";

  // If anything that is read there may have been given such a property, the program means that one.
  const member = i.op === "get" || i.op === "has" ? keyOf(i.args[1]) : undefined;
  if (
    (member === "line" || member === "column" || member === "sourceURL") &&
    subject.cls.some(c => !c.host) &&
    subject.cls.every(
      c =>
        c.host ||
        (inference.inherits(c, Error.prototype) && !c.has(member) && !c.fields.has(member) && !(member in c.proto)),
    )
  )
    return "the place of an error";
  // The default, by way of a subclass.
  if (
    member === "setMaxListeners" &&
    subject.cls.length &&
    subject.cls.every(c => c.code && inference.inherits(c, inference.snapshot.prelude("EventEmitter"))) &&
    i.node.arguments?.length === 1
  )
    return "changing the default limit of listeners";

  // In Bun, an error has its own.
  if (i.op === "new" && isA(i.type, Error))
    for (const c of i.type.cls)
      for (let o = c.proto; c.fields.has(HIDDEN + "error") && o && o !== Error.prototype; o = Object.getPrototypeOf(o))
        if (Object.hasOwn(o, "stack")) return "a stack on the prototype of an error";

  const defines = callee.endsWith(",defineProperty") && second;
  const assigned =
    callee === "Object,value,assign" &&
    ["then", "exec"].find(key => second?.cls.length && second.cls.every(c => c.has(key)));
  const [changed, key] =
    defines || assigned ? [first, assigned || keyOf(i.args[3])] : [subject, i.op === "set" && keyOf(i.args[1])];
  const isFollowed = typeof key === "symbol" ? key in RegExp.prototype : FOLLOWED.test(`${key}`);
  if (
    (isFollowed || (defines && (key ?? "lastIndex") === "lastIndex")) &&
    (isA(changed, RegExp) || isA(changed, Promise))
  )
    return "a pattern or a promise with a protocol of its own";
  if (/,(freeze|create)$/.test(callee) && isA(first, RegExp) && /[gy]/.test(i.node.arguments?.[0]?.regex?.flags ?? "g"))
    return "a pattern with attributes";
  if (i.op === "get" && subject.only === RegExp.prototype && RegExp.prototype.__lookupGetter__(keyOf(i.args[1])))
    return "a flag of RegExp.prototype";
  if (/^RegExp,.*\[object Object\]$/.test(callee)) return "the protocol of patterns";
  if (
    callee === "JSON,value,rawJSON" ||
    (callee === "JSON,value,parse" && second?.cls.some(c => c.code?.fn.node.params.length > 2))
  )
    return "the source text of JSON";
  if (/^__define[GS]etter__$/.test(i.node?.callee?.property?.name)) return "an accessor that the engine would define";
  const receiver = i.args[1]?.type;

  if (callee.startsWith("Array,value,prototype,")) {
    const method = callee.slice(callee.lastIndexOf(",") + 1);
    const positions = (inference.snapshot.prelude("POSITIONS")[method] ?? []).map((n: number) => i.args[n + 2]?.type);
    if (!i.x.spread && positions.some((t?: Type) => t?.cls.length && !t.bits)) return "an object as a position";
    if (
      /^(concat|sort|splice|fill|copyWithin|push|pop|shift|unshift)$/.test(method) &&
      receiver.cls.length &&
      receiver.cls.every(c => c.kind === "typed")
    )
      return "a method of arrays on a typed array";
  }
  if (
    /^(valueOf|toString)$/.test(String(key)) &&
    changed?.cls.length &&
    changed.cls.every(c => c.fields.has(HIDDEN + "primitive"))
  )
    return "a wrapper with a conversion of its own";

  const isAskedFor = (c: Class, name: string) =>
    c.reflected ||
    owner
      .keys()
      .some(
        ({ op, args: [target, key] }) =>
          !/^(delete|call|new)$/.test(op) && target?.type.cls.includes(c) && key && admits(keysOf(key.type), name),
      );
  if (
    i.op === "delete" &&
    subject.cls.every(c => c.code) &&
    i.args[1].type.atoms?.some(
      name => /^(name|length)$/.test(name) && subject.cls.some(c => !c.singleton && !c.frozen && isAskedFor(c, name)),
    )
  )
    return "deleting the name or length of a function";
  // It is listed if it is stored again.
  const isStoredAgain = (c: Class, name: string) =>
    owner.entries().some(
      ([
        {
          op,
          x,
          init,
          args: [target, key],
        },
        { fn },
      ]) => {
        if (!/^(set|copy)$/.test(op) || !target.type.cls.includes(c)) return false;
        return op === "copy" || (!x && !(fn.prelude && (init || key.op === "const")) && admits(keysOf(key.type), name));
      },
    );
  if (
    i.op === "delete" &&
    isA(subject, Error) &&
    i.args[1].type.atoms?.some(name => /^(message|cause)$/.test(name) && subject.cls.some(c => isStoredAgain(c, name)))
  )
    return "deleting a property that an error starts with";
  if (/^(String|Number|Boolean)$/.test(callee) && i.x?.super) return "extending the class of a primitive";

  if (callee === "Array,value,isArray" && first?.only === inference.snapshot.realm.Array.prototype)
    return "Array.prototype as an array";
  if (/^Iterator(,value,from)?$/.test(callee)) return "an iterator of the program with helpers";
  if (
    callee === "Object,value,assign" &&
    first &&
    (first.cls.length
      ? isA(first, inference.snapshot.realm.Symbol) || isA(first, inference.snapshot.realm.BigInt)
      : first.bits & ~NULLISH)
  )
    return "assigning to a primitive";
}
