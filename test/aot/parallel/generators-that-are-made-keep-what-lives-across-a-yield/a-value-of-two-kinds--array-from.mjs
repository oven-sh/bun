const said = [];
function note(line) {
  said.push(String(line));
}
function show(value) {
  return typeof value === "bigint"
    ? value + "n"
    : typeof value === "object" && value
      ? JSON.stringify(value)
      : Object.is(value, -0)
        ? "-0"
        : String(value);
}
function* steps(limit) {
  let mixed = 0;
  for (let i = 0; i < limit; i++) {
    mixed = i & 1 ? "t" + i : i * 1.5;
    yield mixed;
  }
  yield typeof mixed;
}
function run() {
  const it = steps(5);
  globalThis.held = it;
  try {
    note(Array.from(it, show).join(" "));
  } catch (error) {
    note("left: " + ((error && error.message) || error));
  }
}
for (let round = 0; round < 3; round++) {
  run();
  note("--");
}
console.log(said.join("\n"));
