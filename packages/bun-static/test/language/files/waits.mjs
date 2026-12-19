export const { late } = await new Promise(resolve => (globalThis.release = resolve));
export function sum() {
  return i + j;
}
export class Late {
  value = late;
}
for (var i of [1]) var j = 2;
