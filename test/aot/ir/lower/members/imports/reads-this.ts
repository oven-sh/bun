export function own(this: object) {
  return Object.keys(this);
}
