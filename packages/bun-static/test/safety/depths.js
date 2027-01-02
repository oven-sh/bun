// The stack runs out at each point of a message.
const n = process.argv.length;
for (const send of [
  () => Bun.inspect({ list: [{ text: "a" + n }], map: new Map([[1, [n]]]) }),
  () => Bun.inspect(Object.assign(new Date(n), { list: [n] })),
  () => Bun.JSON5.parse(`[[[[{ a: [${n}] }]]]]`).flat(3)[0].a[0],
]) {
  const results = new Set([send()]);
  let left = 100;
  (function descend() {
    try {
      descend();
    } catch {}
    if (left) (results.add(send()), left--);
  })();
  console.log(left, results.has(send()));
}
