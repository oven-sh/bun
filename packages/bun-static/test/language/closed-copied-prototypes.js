// Text from outside must not end a program that copies its members.
class Options {}
for (const value of ['{"admin":true}', "null", "[1]", "5"]) {
  const input = JSON.parse(`{"a":${process.argv.length},"__proto__":${value},"b":2}`);
  console.log(JSON.stringify(Object.freeze(Object.assign(new Options(), input))));
  const copy = {};
  for (const key of Object.keys(input)) copy[key] = input[key];
  console.log(JSON.stringify([copy, { ...copy }, Object.assign({}, input)]), Object.keys(copy).join(), {}.admin);
  for (const key of Object.keys(input)) console.log(key, Object.hasOwn(copy, key), copy[key] === input[key]);
}
