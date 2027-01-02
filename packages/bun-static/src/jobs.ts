// The image cannot hold a promise job of the engine, so the snapshot has to stop at whatever would queue one.

import { Checked } from "./parse";
import { children, isFunction, type Node } from "./scope";
import { applyEdits, type Edit } from "./sloppy";

/** Replaces the built-ins that queue one. The program's own `Promise` is the prelude's. */
export const WATCH_JOBS = `(__build_stop, remake) => {
  const { then } = Promise.prototype, stack = AsyncDisposableStack.prototype, generator = (async function* () {}).prototype.__proto__;
  for (const [o, key] of [[Promise.prototype, "then"], [stack, "disposeAsync"], [generator, "return"], [generator, "throw"]]) {
    // An unhandled rejection would fail the build.
    const watched = { [key]() { return key === "then" && then.call(this, undefined, () => {}), __build_stop(); } }[key];
    o[key] = Object.defineProperty(watched, "length", { value: o[key].length });
  }
  stack[Symbol.asyncDispose] = stack.disposeAsync;
  // What these make of a string would not stop at its first await.
  for (const f of [async () => {}, async function* () {}]) {
    const original = f.constructor, { name, prototype } = original, { toString } = prototype, { construct } = Reflect;
    const watched = function (_) {
      "use strict";
      const text = toString.call(construct(original, arguments));
      return ((new.target ?? watched) === watched && remake(text)) || __build_stop();
    };
    Object.defineProperties(watched, { name: { value: name }, prototype: { value: prototype, writable: false } });
    Object.defineProperty(prototype, "constructor", { value: Object.setPrototypeOf(watched, Function) });
  }
}`;

/** For a parameter of an async function: one that counts the same for `length`, and cannot reject before the body has stopped. */
export function idleParameter(n: Node, f: Node) {
  if (!f.async || f.generator || n.type === "Identifier" || !f.params?.includes(n)) return;
  return `${n.type === "RestElement" ? "..." : ""}__build_${n.start}${n.type === "AssignmentPattern" ? "=void 0" : ""}`;
}
/** What an async function returns. Its real parameters still run, since a statement in which they touch the host may be postponed. */
export function stopOf(f: Node, textOf: (n: Node) => string) {
  if (!f.params.some((p: Node) => idleParameter(p, f))) return "__build_never()";
  const given = f.params.map((p: Node) => idleParameter(p, f)?.split("=")[0] ?? p.name);
  return `__build_never(()=>((${f.params.map(textOf)})=>{})(${given}))`;
}

/** It carries the text that it replaces. See `textWithoutStops`. */
const reversible = (now: string, was: string) =>
  `/*__build_${now.length}_${Buffer.from(was, "utf16le").toHex()}*/${now}`;

/** For text that the build evaluates, which is not instrumented otherwise. */
export function stopAsyncFunctions(text: unknown) {
  if (typeof text !== "string" || !/\basync\b/.test(text)) return text;
  const edits: Edit[] = [];
  const visit = (n: Node) => {
    if (!isFunction(n) || !n.async) return children(n).forEach(visit);
    for (const p of n.params) edits.push([p.start, p.end, idleParameter(p, n) ?? text.slice(p.start, p.end)]);
    // The body stays, since the engine may have to refuse it.
    const { start, end } = n.body;
    if (n.expression) edits.push([start, end, `__build_never()||(${text.slice(start, end)})`]);
    else edits.push([start + 1, start + 1, "return __build_never();"]);
  };
  try {
    visit(Checked.parse(text, { ecmaVersion: "latest" }));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  for (const edit of edits) edit[2] = reversible(edit[2], text.slice(edit[0], edit[1]));
  return applyEdits(text, edits);
}
/** An expression to take the place of what `Function` has made, if that needs one. Its name is no variable either. */
export function stopInsideOf(made: string) {
  const text = `({ anonymous: ${made.replace("anonymous", name => reversible("", name))} }).anonymous`;
  const stopping = stopAsyncFunctions(text);
  return stopping !== text && (stopping as string);
}
/** What `toString` has to give for a function that has been changed here. */
export function textWithoutStops(f: Function) {
  const text = Function.prototype.toString.call(f);
  if (/__build_(stop\(\)|marks\.|hide\()/.test(text)) return `function ${f.name}() { [native code] }`;
  const edits = Array.from(text.matchAll(/\/\*__build_(\d+)_(\w*)\*\//g), (found): Edit => {
    const [mark, length, was] = found;
    return [found.index, found.index + mark.length + +length, Buffer.from(was, "hex").toString("utf16le")];
  });
  return applyEdits(text, edits);
}
