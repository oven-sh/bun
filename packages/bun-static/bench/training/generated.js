// Functions that are made of text, as validators and templates are, and proxies.

import { record, repeat, text } from "./common.js";

function validatorOf(example) {
  const checks = Object.entries(example).map(
    ([key, value]) => `if (data.${key} === undefined || typeof data["${key}"] !== "${typeof value}") {
      errors.push({ path: path + "/${key}", message: 'must be ${typeof value}' });
      count++;
    } else if (Array.isArray(data.${key})) {
      for (let i = 0; i < data.${key}.length; i++) if (!format(data.${key}[i])) break;
    }`,
  );
  return new Function(
    "format",
    `"use strict";
    return function validate(data, { path = "" } = {}) {
      const errors = [];
      var count = 0, out = "";
      ${checks.join("\n")}
      for (const key in data) out += key in data && data[key] != null ? String(data[key]) : "";
      try { return count > 0 ? { ...data, errors } : [out].map(x => x.length); } catch (e) { throw new Error(e); }
    };`,
  )(text);
}
const tracked = (target, seen) =>
  new Proxy(target, {
    get: (o, key, receiver) => (seen.add(key), Reflect.get(o, key, receiver)),
    set: (o, key, value, receiver) => (seen.delete(key), Reflect.set(o, key, value, receiver)),
    has: (o, key) => key in o,
    ownKeys: o => Reflect.ownKeys(o),
  });

await repeat(20, n => {
  const [validate, state] = [validatorOf(record(n)), tracked(record(n), new Set())];
  state.n = n;
  for (const data of [record(n), record(n + 1), state]) validate(data);
});
