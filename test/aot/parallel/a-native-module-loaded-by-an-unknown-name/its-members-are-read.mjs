// The members of what a load by an unknown name gives are there to be read, and its names are listed. What throws is what code of Bun's library makes that only a use in the program brings along.
// Each name is made of its characters: a name that the program spells would bring the module along.
const word = (...characters) => String.fromCharCode(...characters);
const thrownBy = holder => {
  const thrown = [];
  for (const key of Object.getOwnPropertyNames(holder)) {
    try {
      void holder[key];
    } catch {
      thrown.push(key);
    }
  }
  return thrown.sort().join(" ") || "nothing throws";
};
for (const name of [
  word(112, 114, 111, 99, 101, 115, 115),
  word(110, 111, 100, 101, 58, 109, 111, 100, 117, 108, 101),
  word(98, 117, 110),
]) {
  console.log(thrownBy(require(name)), "|", thrownBy(await import(name)));
}
for (const name of [
  word(112, 114, 111, 99, 101, 115, 115),
  word(110, 111, 100, 101, 58, 109, 111, 100, 117, 108, 101),
]) {
  const found = await import(name);
  let listed = 0;
  for (const key in found) listed++;
  console.log(Object.keys(found).length === listed, listed > 10);
}
/* Output:
nothing throws | nothing throws
nothing throws | nothing throws
$ SQL postgres sql | $ SQL postgres sql
true true
true true
*/
