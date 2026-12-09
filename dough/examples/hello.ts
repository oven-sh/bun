"use dough";

interface Entry {
  readonly word: string;
  readonly count: int;
}

function tally(text: string): Entry[] {
  const counts = new Map<string, int>();
  for (const word of text.split(" "))
    counts.set(word, (counts.get(word) ?? 0) + 1);
  const entries = [...counts].map<Entry>(([word, count]) => ({
    word,
    count,
  }));
  entries.sort((a, b) => b.count - a.count);
  return entries;
}

for (const { word, count } of tally("a rose is a rose is a rose"))
  console.log(`${word}: ${count}`);
