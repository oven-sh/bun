// Names that are laid on an object after it's made, each with a getter and a setter. What is stored under them goes to the setter.
const out = [];
function numbers() {
  let held = 1,
    stores = 0;
  const lay = space =>
    Object.defineProperty(space, "value", {
      get: () => held,
      set: next => {
        stores++;
        held = next;
      },
      enumerable: true,
      configurable: true,
    });
  const space = {};
  lay(space);
  let sum = 0;
  for (let i = 0; i < 60; i++) {
    space.value = i & 1 ? i : i + 0.5;
    sum += space.value;
  }
  space.value += 2;
  out.push(sum, space.value, stores);
}
function otherTypes() {
  let held = 1;
  const lay = space =>
    Object.defineProperty(space, "value", {
      get: () => held,
      set: next => {
        held = next;
      },
      enumerable: true,
      configurable: true,
    });
  const space = {};
  lay(space);
  for (const next of ["text", { x: 4 }, undefined, null, [1, 2], 2n, true]) {
    space.value = next;
    out.push(typeof space.value, String(space.value));
  }
}
function deletedAndDefinedAgain() {
  let held = 1,
    stores = 0;
  const lay = space =>
    Object.defineProperty(space, "value", {
      get: () => held,
      set: next => {
        stores++;
        held = next;
      },
      enumerable: true,
      configurable: true,
    });
  const space = {};
  lay(space);
  space.value = 2;
  delete space.value;
  space.value = "plain";
  out.push(space.value, stores);
  Object.defineProperty(space, "value", { value: "data", writable: true });
  space.value += "!";
  out.push(space.value, stores);
}
function thrown() {
  let held = 1,
    throws = false;
  const lay = space =>
    Object.defineProperty(space, "value", {
      get: () => {
        if (throws) throw new RangeError("get");
        return held;
      },
      set: next => {
        if (throws) throw new RangeError("set");
        held = next;
      },
      enumerable: true,
      configurable: true,
    });
  const space = {};
  lay(space);
  space.value = 5;
  throws = true;
  try {
    space.value = 6;
  } catch (error) {
    out.push(error.message);
  }
  try {
    out.push(space.value);
  } catch (error) {
    out.push(error.message);
  }
  out.push(held);
}
function copied() {
  let held = 1,
    stores = 0;
  const lay = space =>
    Object.defineProperty(space, "value", {
      get: () => held,
      set: next => {
        stores++;
        held = next;
      },
      enumerable: true,
      configurable: true,
    });
  const space = {};
  lay(space);
  const copy = { ...space };
  copy.value = 9;
  Object.assign(space, { value: 3 });
  Object.freeze(space);
  space.value = 4;
  out.push(copy.value, space.value, stores);
}
numbers();
otherTypes();
deletedAndDefinedAgain();
thrown();
copied();
console.log(out.join(" "));
