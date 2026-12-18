// What a direct eval declares outlives the build, and hides the variables of the functions around it.
eval("var library = { size: 1 }; function twice(x) { return 2 * x; }");
const setting = "file";
function load(text) {
  eval(text);
  return [setting, eval("setting")].join();
}
console.log(process.argv.length > 0, twice(library.size));
console.log(load("var setting = 'text'"), load("var other = setting"), load("'use strict'; var setting = 1"), setting);

let [left, right, made] = [1, 2];
function change(text) {
  eval(text);
  left = right = left + 1;
  left += right *= (left++, --left);
  made = () => left;
  return [left, { right }.right, made.name, (inner => eval(inner))("left")].join();
}
for (const text of ["0", "var left = 10", "var { right } = { right: 7 }"]) console.log(change(text), left, right);
