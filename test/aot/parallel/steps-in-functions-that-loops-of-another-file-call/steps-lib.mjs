// Steps of a value of any kind, in functions that the loops of another file call.
export class Reader {
  constructor(list, position) {
    this.list = list;
    this.position = position;
  }
  next() {
    return this.list[this.position++];
  }
  back() {
    return this.list[this.position--];
  }
  ahead() {
    return this.list[++this.position];
  }
  step() {
    return --this.position;
  }
}
export function after(o) {
  return [o.x++, o.x];
}
export function before(o) {
  return [--o.x, o.x];
}
export function element(list, i) {
  const old = list[i]++;
  return [old, list[i]];
}
export function local(v) {
  let x = v;
  const old = x--;
  return [old, x];
}
export function inTry(o) {
  try {
    return [o.x++, o.x];
  } catch (e) {
    return [e.constructor.name, typeof o.x];
  }
}
