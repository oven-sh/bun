// STATISTIC: GeneratorFramesBuilt >= 3
// STATISTIC: URLAllocationsElided >= 3
// Hidden code overrides the return of a generator while a loop runs it, and the override resumes the generator, which reads its URL again.
const notes = [];
function* paths(text) {
  const u = new URL("" + text);
  for (let i = 0; i < 4; i++) yield u.pathname + u.search + i;
}
function* values(text) {
  const query = new URL("" + text).searchParams;
  for (let i = 0; i < 4; i++) yield query.get("y") + i;
}
function* asked(text) {
  const u = new URL("" + text),
    query = u.searchParams;
  yield 0;
  yield u.pathname + query.get("y");
}
const engines = Object.getPrototypeOf(paths.prototype);
const next = paths("http://a.example/").next;
const override = prototype => ({
  get value() {
    Object.setPrototypeOf(prototype, {
      __proto__: engines,
      return: function () {
        notes.push(next.call(this).value);
        return {};
      },
    });
    return 1;
  },
});
const ofPaths = override(paths.prototype),
  ofValues = override(values.prototype),
  ofAsked = override(asked.prototype);
function overPaths(text) {
  let n = 0;
  for (const v of paths(text)) {
    n += ofPaths.value;
    if (n === 2) break;
  }
  return n;
}
function overValues(text) {
  let n = 0;
  for (const v of values(text)) {
    n += ofValues.value;
    if (n === 2) break;
  }
  return n;
}
function overAsked(text) {
  let n = 0;
  for (const v of asked(text)) {
    n += ofAsked.value;
    if (n === 1) break;
  }
  return n;
}
console.log(
  overPaths("http://a.example/x?y=1"),
  overValues("http://a.example/x?y=2"),
  overAsked("http://a.example/x?y=3"),
  notes,
);
console.log(
  overPaths("http://a.example/z?y=4"),
  overValues("http://a.example/z?y=5"),
  overAsked("http://a.example/z?y=6"),
  notes,
);
