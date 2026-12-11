// Loops that take turns over the words of a text and the gaps between them stop at the same places for any text, width and bound.
const isWord = c => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95;
const mix = (hash, value) => Math.imul(hash ^ value, 16777619);

function endOfWord(text, i) {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

function nested(text) {
  let hash = 1;
  for (let i = 0; i < text.length; i++) {
    const end = endOfWord(text, i);
    if (end === i) continue;
    hash = mix(mix(hash, i), end);
    i = end;
  }
  return hash;
}

function inTurn(text) {
  let hash = 1;
  for (let i = 0; i < text.length; ) {
    while (i < text.length && text.charCodeAt(i) < 48) i++;
    const start = i;
    while (i < text.length && text.charCodeAt(i) >= 48) i++;
    hash = mix(mix(hash, start), i);
  }
  return hash;
}

function bounded(text, start, endOfGaps, endOfWords) {
  let hash = 1;
  let i = start;
  text = String(text);
  for (; i < endOfGaps; i++) {
    let end = i;
    while (end < endOfWords && end < text.length && text.charCodeAt(end) >= 48) end++;
    if (end === i) continue;
    hash = mix(mix(hash, i), end);
    i = end;
  }
  return mix(hash, i);
}

function lexer(text) {
  let hash = 1;
  let lines = 0;
  for (let i = 0; i < text.length; ) {
    const c = text.charCodeAt(i);
    switch (c) {
      case 9:
      case 32:
        i++;
        break;
      case 10:
        lines = (lines + 1) | 0;
        i++;
        break;
      default:
        i = isWord(c) ? endOfWord(text, i + 1) : i + 1;
        hash = mix(mix(hash, i), lines);
    }
  }
  return mix(hash, lines);
}

function goesBack(text) {
  let hash = 1;
  let jumps = 5;
  for (let i = 0; i < text.length; i++) {
    const end = endOfWord(text, i);
    if (end === i) continue;
    hash = mix(mix(hash, i), end);
    i = end;
    if ((hash & 7) === 3 && jumps > 0) {
      jumps = (jumps - 1) | 0;
      i >>= 1;
    }
  }
  return hash;
}

function changesText(text, other) {
  let hash = 1;
  for (let i = 0; i < text.length; i++) {
    const end = endOfWord(text, i);
    if (end === i) continue;
    hash = mix(mix(hash, i), end);
    i = end;
    [text, other] = [other, text];
  }
  return hash;
}

function overAll(texts) {
  let hash = 1;
  for (let at = 0; at < texts.length; at++) {
    const text = String(texts[at]);
    for (let i = 0; i < text.length; i++) {
      const end = endOfWord(text, i);
      if (end > i) hash = mix(mix(hash, i), end);
      i = end;
    }
  }
  return hash;
}

let seed = 1;
const random = below => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % below;
for (const gaps of [" ", " \t\n", " /:@[`{\x7f", " \0\x01\xfe\xff", " Āš聡￿†"]) {
  for (const longest of [2, 9, 40, 150]) {
    const texts = [];
    for (const length of [0, 1, 15, 17, 47, 48, 63, 64, 65, 66, 111, 112, 127, 128, 129, 700]) {
      let text = "";
      for (let turn = random(2); text.length <= length; turn++) {
        const units = turn & 1 ? gaps : "azAZ09_e";
        for (let count = 1 + random(longest); count--; ) text += units[random(units.length)];
      }
      texts.push(text.slice(1, length + 1), text + "x");
    }
    const all = each => texts.reduce((hash, text) => mix(hash, each(String(text))), 0);
    console.log(
      all(nested),
      all(inTurn),
      all(text => bounded(text, random(9) & 15, random(text.length + 9) & 0xffff, random(text.length + 9) & 0xffff)),
      all(lexer),
      all(goesBack),
      all(text => changesText(text, texts[random(texts.length)])),
      overAll(texts),
    );
  }
}
