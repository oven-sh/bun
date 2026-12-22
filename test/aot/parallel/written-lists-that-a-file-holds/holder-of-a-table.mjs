export const TABLE = [3, 10, 17, 24, 31, 38, 45, 52];
export function sum() {
  let s = 0;
  for (let i = 0; i < TABLE.length; i++) s += TABLE[i];
  return s;
}
