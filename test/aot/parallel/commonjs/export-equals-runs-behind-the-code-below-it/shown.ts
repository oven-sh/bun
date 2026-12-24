const placeOf = (error: Error) => /shown\.ts:\d+:\d+/.exec(error.stack!)![0];
export = {
  add(a: number): number {
    return a + below.n;
  },
  place: () => ["é", placeOf(new Error())],
  placeOfExport: ["é", placeOf(new Error())],
  Failure: class extends Error {},
  // @ts-expect-error
  missing: () => below.missing(),
  placeOf,
};
const below = { n: 2 };
