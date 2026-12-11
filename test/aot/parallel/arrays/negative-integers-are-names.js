// A negative integer is a name and no index, on arrays and other objects. The keys are more than the cache of numeric strings holds.
const keys = JSON.parse("[-1, -2, -2147483648, 0, 3]");
for (let i = 3; i < 3000; i += 7) keys.push(-i);
const heard = [];
const proxy = new Proxy({}, { set: (target, key, value) => (heard.push(typeof key), Reflect.set(target, key, value)) });
for (const holder of [[], [1.5], ["a"], {}, proxy]) {
  for (let round = 0; round < 3; round++) for (const key of keys) holder[key] = key + round;
  console.log(holder.length, Object.keys(holder).slice(0, 6).join());
  console.log(keys.every(key => key in holder && holder[key] === key + 2 && holder[String(key)] === key + 2));
  console.log(delete holder[keys[0]], keys[0] in holder, holder[keys[0]]);
}
const list = [];
for (let i = 2; i > -3; i--) list[i] = i;
console.log(list.length, Object.entries(list).join(" "), [...new Set(heard)].join());
