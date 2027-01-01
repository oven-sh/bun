export const isWordPart = c =>
  (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36;

export function endOfWord(text, i) {
  while (i < text.length && isWordPart(text.charCodeAt(i))) i++;
  return i;
}

export const mix = (hash, value) => Math.imul(hash ^ value, 16777619);

/** Each step waits for the one before it, so this takes the same time from any compiler: about 1 us for 600 steps. */
export function churn(seed, steps) {
  let value = seed | 0;
  for (let i = 0; i < steps; i++) value = mix(value, value >> 15) ^ 1;
  return value;
}

export function hashOf(text) {
  let hash = 17;
  for (let i = 0; i < text.length; i++) hash = mix(hash, text.charCodeAt(i));
  return hash;
}

/** "Did you mean": of the `candidates` words after `words[index]`, the one with the least edit distance from it. */
export function suggest(words, index, candidates) {
  const word = words[index];
  const row = new Int32Array(word.length + 1);
  let best = { index: -1, distance: 1000 };
  for (let k = 1; k <= candidates; k++) {
    const at = (index + k) % words.length;
    const other = words[at];
    for (let j = 0; j < row.length; j++) row[j] = j;
    for (let i = 0; i < other.length; i++) {
      const c = other.charCodeAt(i);
      let diagonal = i;
      let left = i + 1;
      for (let j = 0; j < word.length; j++) {
        const above = row[j + 1];
        if (word.charCodeAt(j) !== c) diagonal++;
        left = Math.min(diagonal, Math.min(above, left) + 1);
        row[j + 1] = left;
        diagonal = above;
      }
    }
    if (row[word.length] < best.distance) best = { index: at, distance: row[word.length] };
  }
  return best;
}
