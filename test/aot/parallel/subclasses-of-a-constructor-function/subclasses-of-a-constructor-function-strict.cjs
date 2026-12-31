// instanceof of constructor functions whose subclasses are linked in several ways, before and after the links change.
"use strict";
function Base() {
  this.parent = null;
}
Base.prototype.adopt = function (nodes, parent) {
  function set(node) {
    if (node && node instanceof Base) node.parent = parent;
  }
  if (Array.isArray(nodes)) nodes.forEach(set);
  else set(nodes);
};

function Other() {
  this.other = 1;
}

// Linked in four ways. Nothing makes an Unused until late.
function Assigned(value) {
  this.value = value;
}
Assigned.prototype = Object.assign(new Base(), { type: "Assigned" });
function Created(value) {
  Base.call(this);
  this.value = value;
}
Created.prototype = Object.create(Base.prototype);
Created.prototype.type = "Created";
function Linked(value) {
  this.value = value;
}
Object.setPrototypeOf(Linked.prototype, Base.prototype);
Linked.prototype.type = "Linked";
function Below(value) {
  this.value = value;
}
Below.prototype = Object.assign(new Assigned(0), { type: "Below" });
function Unused(value) {
  this.value = value;
}
Unused.prototype = Object.assign(new Base(), { type: "Unused" });

const isBase = value => value instanceof Base;
function isAssigned(value) {
  return value instanceof Assigned;
}

function ask(values) {
  let inLoops = "";
  for (let i = 0; i < values.length; i++) {
    inLoops += values[i] instanceof Base ? "b" : "-";
    inLoops += values[i] instanceof Assigned ? "a" : "-";
    inLoops += values[i] instanceof Created ? "c" : "-";
    inLoops += values[i] instanceof Below ? "w" : "-";
    inLoops += values[i] instanceof Unused ? "u " : "- ";
  }
  const inCallbacks = values.map(isBase).map(Number).join("") + " " + values.filter(isAssigned).length;
  const adopted = values.filter(value => value !== null && typeof value === "object");
  adopted.forEach(value => {
    if (Object.hasOwn(value, "parent")) value.parent = null;
  });
  Base.prototype.adopt(adopted, "adopted");
  for (const value of adopted) Base.prototype.adopt(value, value.parent === "adopted" ? "again" : "never");
  return `${inLoops}| ${inCallbacks} | ${adopted.map(value => String(value.parent)[0]).join("")}`;
}

const old = [new Base(), new Assigned(1), new Created(2), new Linked(3), new Below(4), new Other()];
function fresh() {
  return [new Base(), new Assigned(1), new Created(2), new Linked(3), new Below(4), new Other()];
}
const strange = [
  null,
  undefined,
  1,
  "text",
  {},
  [],
  Object.create(null),
  Object.create(old[1]),
  Assigned.prototype,
  Base.prototype,
];

function round(label) {
  for (const [name, values] of [
    ["old", () => old],
    ["fresh", fresh],
    ["strange", () => strange],
  ]) {
    let answer;
    try {
      answer = ask(values());
    } catch (error) {
      answer = error instanceof TypeError ? "TypeError" : String(error);
    }
    console.log(label, name, answer);
  }
}

// The compiler doesn't see which function this is, so it can't tell from the statements below what becomes of the classes.
const change = (name, ...operands) => Reflect[name](...operands);
const [link, store, define, remove] = "setPrototypeOf set defineProperty deleteProperty".split(" ");

for (const [object, above] of [
  [new Assigned(5), null],
  [new Assigned(6), Created.prototype],
  [new Assigned(8), Other.prototype],
  [new Other(), Below.prototype],
]) {
  change(link, object, above);
  strange.push(object);
}

round("as written");
for (let i = 0; i < 100; i++) ask(fresh());
round("after many");

strange.push(new Unused(7));
round("with the one that was unused");

// Links that change: one subclass away from the base and back, then the one between.
change(link, Created.prototype, Other.prototype);
round("Created below Other");
change(link, Created.prototype, Base.prototype);
round("Created below Base");
change(link, Assigned.prototype, null);
round("Assigned below nothing");
for (let i = 0; i < 100; i++) ask(fresh());
change(link, Assigned.prototype, Base.prototype);
round("Assigned below Base");
change(link, Unused.prototype, Below.prototype);
round("Unused below Below");

// Objects that another prototype object of their function stands above.
const first = Linked.prototype;
change(store, Linked, "prototype", { type: "other" });
round("another prototype of Linked");
change(store, Linked, "prototype", first);
round("the first prototype of Linked");

// The base itself.
const prototype = Base.prototype;
change(store, Base, "prototype", Other.prototype);
round("the prototype of Other");
change(store, Base, "prototype", prototype);
round("its own prototype");
change(define, Base, Symbol.hasInstance, { configurable: true, value: value => value === 1 });
round("Symbol.hasInstance");
change(remove, Base, Symbol.hasInstance);
round("without it");
change(store, Base, "prototype", 1);
round("no object");
