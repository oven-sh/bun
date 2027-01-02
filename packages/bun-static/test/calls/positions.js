// Walks and spreads where the position of the call matters.

const ring = {
  left: 3e6,
  map() {
    return this.left-- ? this.map(x => x + this.left) : "map";
  },
  spread: (n, ...rest) => (n ? ring.spread(...[n - 1, ...rest]) : rest),
  twice: x => [x, x],
  flat: (list, f) => list.flatMap(x => f(x)),
  sum: (list, f) => list.reduce((a, x) => f(a, x), 0),
  /** The stack is deep by then, and the last call of a callback is no tail call of the walk. */
  deep: n => (n ? ring.deep(n - 1) : [0, 1, 2].map(x => [ring.flat([x, 5], ring.twice), ring.sum([x, 1], Math.max)])),
};
console.log(JSON.stringify([ring.map(), ring.spread(5e6, 1), ring.spread(5e6, 1, 2, 3, 4, 5), ring.deep(5e6)]));

for (const list of [[], undefined, null])
  try {
    // prettier-ignore
    [list][0]
      .map(x => list);
  } catch (error) {
    console.log(error.message, /positions.js:(\d+)/.exec(error.stack)[1]);
  }
