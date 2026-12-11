import { first } from "./main.mjs";

const reads = [
  () => `${[[false]][first][0]}`,
  () => [["key"]][first][0] + "s",
  () => ({ [[["key"]][first][0]]: 1 }),
  () => [[{ a: 5 }][first].a],
];

export function readAll() {
  return reads.map(read => {
    try {
      return read();
    } catch (error) {
      return error.name;
    }
  });
}

export const answers = readAll();
