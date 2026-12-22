// A property whose value is undefined is a property of the object: a read in a loop does not go on to the prototype, and a store does not run its setter.
const out = [];

function Tagged(isPlain) {
  if (isPlain) this.tag = undefined;
}
Tagged.prototype.tag = "default";
function makeTagged(number) {
  const object = new Tagged(number);
  object.id = number;
  return object;
}
function showTags(list) {
  for (const object of list) out.push(String(object.tag));
}
showTags([makeTagged(0), makeTagged(1)]);
showTags([makeTagged(1), makeTagged(0), makeTagged(2)]);

const withGetter = {
  get shown() {
    return 9;
  },
};
function makeWithGetter(number) {
  const object = { id: number };
  if (number) object.shown = undefined;
  if (number > 5) object.a = object.b = object.c = object.d = object.e = 1;
  return Object.setPrototypeOf(object, withGetter);
}
function show(list) {
  for (const object of list) out.push(String(object.shown));
}
for (let turn = 0; turn < 3; turn++) show([makeWithGetter(0), makeWithGetter(1), makeWithGetter(0)]);
show([makeWithGetter(1), makeWithGetter(6)]);

const withSetter = {
  set stored(value) {
    out.push("setter " + value);
  },
};
function makeWithSetter(number) {
  const object = { id: number, b: 1, c: 2 };
  object.d = number;
  object.e = number;
  if (number) object.stored = undefined;
  return Object.setPrototypeOf(object, withSetter);
}
function fill(list) {
  for (const object of list) object.stored = 4;
}
for (const list of [
  [makeWithSetter(1), makeWithSetter(1)],
  [makeWithSetter(0), makeWithSetter(1), makeWithSetter(0)],
]) {
  fill(list);
  out.push(list.map(object => object.stored).join() + " " + Object.keys(list[0]));
}
const prototypeWithGetter = {
  get read() {
    return 9;
  },
};
function makeReadable(number) {
  const object = { id: number };
  if (number) object.read = undefined;
  if (number > 5) object.a = object.b = object.c = object.d = object.e = 1;
  return Object.setPrototypeOf(object, prototypeWithGetter);
}
function readAll(list) {
  for (const object of list) out.push(String(object.read));
}
readAll([makeReadable(0), makeReadable(1)]);

const prototypeWithSetter = {
  set written(value) {
    out.push("setter " + value);
  },
};
function makeWritable(number) {
  const object = { id: number, b: 1, c: 2 };
  object.d = number;
  object.e = number;
  object.written = undefined;
  return Object.setPrototypeOf(object, prototypeWithSetter);
}
function writeAll(list) {
  for (const object of list) object.written = 4;
}
const writables = [makeWritable(), makeWritable()];
writeAll(writables);
out.push(String(writables[0].written));
console.log(out.join("\n"));
