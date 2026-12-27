/** Compares each census with the model that follows it. What is left over counts once, and as "lasting" if the next census has it too. */
export function judge(output) {
  const result = { censuses: 0, exact: 0, made: 0, alive: 0, lost: 0, leftOver: 0, lasting: 0 };
  const times = new Map();
  for (const [, found, made, wanted] of output.matchAll(/^census(.*)\nmodel (\d+):(.*)$/gm)) {
    const [heap, model] = [found, wanted].map(ids => new Set(ids.match(/\d+/g)));
    const extra = heap.difference(model);
    for (const id of extra) times.set(id, (times.get(id) ?? 0) + 1);
    (result.censuses++, (result.made = +made), (result.alive += model.size), (result.exact += !extra.size));
    result.lost += model.difference(heap).size;
  }
  return { ...result, leftOver: times.size, lasting: [...times.values()].filter(n => n > 1).length };
}
