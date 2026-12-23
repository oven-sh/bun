// default, open, parts
const around = (depth, text) => '[0,{"a":1,"b":'.repeat(depth) + text + ',"c":[]},{}]'.repeat(depth);
function inside(depth, text) {
  try {
    let value = JSON.parse(around(depth, text));
    for (let n = 0; n < depth; n++) value = value.length === 3 && value[1].c.length === 0 ? value[1].b : "broken";
    return JSON.stringify(value);
  } catch (error) {
    return error.name;
  }
}
const texts = [
  '{ "__proto__" : [ 1 , null ] , "1":{ }, "1":"x"}',
  "[ ]",
  "[1,]",
  '{"a"}',
  "[1}",
  '{"a":1]',
  "",
  "{,}",
  "[[]",
];
for (const text of texts)
  for (const depth of [499, 500, 501, 600]) if (inside(depth, text) !== inside(1, text)) console.log(depth, text);
console.log(JSON.parse(inside(1e6 * process.argv.length, '"done"')));
