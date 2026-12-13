// A loop calls a predicate that asks Boolean(value) again behind a test for null or undefined.
function keepOfAny(value: any): boolean {
  if (Boolean(value)) return false;
  if (value === null) return Boolean(value);
  return Boolean(value);
}
function countOfAny(list: any[]): number {
  let count = 0;
  for (let index = 0; index < list.length; index++) {
    if (keepOfAny(list[index])) count++;
  }
  return count;
}

function keepOfText(value: string | null): boolean {
  if (Boolean(value)) return false;
  if (value == null) return Boolean(value);
  return !Boolean(value);
}
function countOfText(list: (string | null)[]): number {
  let count = 0;
  for (const value of list) {
    if (keepOfText(value)) count++;
  }
  return count;
}

function keepOfObject(value: { id: number } | undefined): boolean {
  const first = Boolean(value);
  if (Boolean(value)) return false;
  if (value === undefined && first) return Boolean(value);
  return Boolean(value) || value === undefined;
}
function countOfObject(list: ({ id: number } | undefined)[]): number {
  let count = 0;
  let index = 0;
  while (index < list.length) {
    count += keepOfObject(list[index]) ? 10 : 1;
    index++;
  }
  return count;
}

console.log(countOfAny([undefined, "x", null, { id: 1 }, 0, NaN, ""]), countOfAny(["a", "b"]));
console.log(countOfText(["x", null, "", ""]), countOfText([]));
console.log(countOfObject([undefined, { id: 1 }, undefined]), countOfObject([{ id: 2 }]));
