// The constructor lays `works` by a data descriptor, read-only and not configurable, and its slot is held to what is seen defined. Code out of a text defines the name first, writable, enumerable and configurable. The constructor's definition changes the value and hides the name; the rest stays.
// STATISTIC: FieldTypesEnforced >= 1
// COUNTER: FieldsEvictedByRedefinition >= 1
// Under: --aot-testing=CheckProofsAtRunTime: what is proven is asked again at run time
class Works {
  constructor(teeth) {
    this.teeth = teeth;
    this.turns = 1;
  }
}
let refusals = 0;
function Clock(teeth, early) {
  if (early !== null) early(this);
  try {
    Object.defineProperty(this, "works", { value: new Works(teeth), enumerable: false });
  } catch (error) {
    refusals++;
  }
  this.face = teeth;
}
function tell(clock) {
  let teeth = 0,
    texts = 0,
    absent = 0;
  for (let i = 0; i < 9; i++) {
    const works = clock.works;
    if (typeof works === "string") texts++;
    else if (works === undefined) absent++;
    else teeth = (teeth + works.teeth) | 0;
  }
  return teeth + ":" + texts + ":" + absent;
}
function show(clock) {
  const found = Object.getOwnPropertyDescriptor(clock, "works");
  if (found === undefined) return "absent";
  return typeof found.value + " " + found.writable + " " + found.enumerable + " " + found.configurable;
}
const slot = "h" + (Date.now() > 0 ? "idden" : "");
function hide(value) {
  globalThis[slot] = value;
  return globalThis[slot];
}
const define = (0, eval)(
  "(it, value) => { Object.defineProperty(it, 'works', { value, writable: true, enumerable: true, configurable: true }); }",
);
function early(it) {
  kept = it;
  define(it, hide("text"));
}
const when = Number(process.argv[2] ?? 299);
let kept = null,
  said = "";
for (let turn = 0; turn < 300; turn++) {
  let clock,
    thrown = "";
  try {
    clock = new Clock(turn & 7, turn === when ? early : null);
  } catch (error) {
    clock = kept;
    thrown = error.constructor.name + " ";
  }
  said = thrown + tell(clock) + " " + show(clock) + " " + Object.keys(clock).join() + " " + refusals;
}
console.log(said);
