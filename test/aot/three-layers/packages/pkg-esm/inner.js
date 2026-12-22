export function inner() {
  return "inner";
}
export function callsInner() {
  return inner();
}
