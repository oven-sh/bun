// Env: BUN_JSC_useAwaitDictionary=0
// BUN_JSC_useAwaitDictionary=0 takes Promise.allKeyed and Promise.allSettledKeyed away. The table of built-ins has rows for both and says that they may be absent: compiled code reads undefined where the realm has none, and calls what a program lays there.
const out = [];
const log = text => out.push(String(text));

log(
  typeof Promise.allKeyed +
    " " +
    typeof Promise.allSettledKeyed +
    " " +
    ("allKeyed" in Promise) +
    " " +
    Object.getOwnPropertyNames(Promise).filter(name => name.endsWith("Keyed")).length,
);
try {
  await Promise.allKeyed({ a: 1 });
} catch (error) {
  log(error.constructor.name);
}
try {
  await Promise.allSettledKeyed({ a: 1 });
} catch (error) {
  log(error.constructor.name);
}
log((await Promise.all([1, Promise.resolve(2)])).join());
log(JSON.stringify(await Promise.allSettled([Promise.reject(3)])));

Promise.allKeyed = async function (promises) {
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(promises)) result[key] = await promises[key];
  return result;
};
const result = await Promise.allKeyed({ a: 1, b: Promise.resolve(2) });
log(Object.getPrototypeOf(result) + " " + JSON.stringify(result) + " " + typeof Promise.allSettledKeyed);
console.log(out.join("\n"));
