export function name(e) {
  return e.name;
}
export const arrow = e => e.kind;
export let count = 0;
export function step() {
  count += 1;
  return count;
}
export let twice = "first";
twice = "second";
export let late;
export function setLate(v) {
  late = v;
}
export default function () {
  return "default";
}
export class Kind {
  static of() {
    return "kind";
  }
}
export const list = [1, 2, 3];
export const number = 2.5;
export var hoisted = "before";
hoisted = "after";
export const none = undefined;
export { name as alias };
setTimeout(() => {
  replaced = "by a timer";
}, 0);
export let replaced = "at first";
