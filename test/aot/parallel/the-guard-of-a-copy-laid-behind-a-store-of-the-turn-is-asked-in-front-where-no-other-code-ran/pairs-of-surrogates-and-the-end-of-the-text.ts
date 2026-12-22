// Letters outside the first plane, a lone half at the end, and a limit beyond the text: undefined comes round.
// STATISTIC: InlineeGuardsHoistedPastStores >= 1
const said: string[] = [];
function tell(what: () => unknown) {
  try {
    said.push(String(what()));
  } catch (error: any) {
    said.push(error.constructor.name + ": " + error.message);
  }
}
const through = new Function("x", "return x");
function pointOf(text: string, at: number): number {
  return text.codePointAt(at) as number;
}
function makeReader() {
  var letters: string;
  var place: number;
  var limit: number;
  var begun = 0;
  let meddler: ((at: number) => void) | undefined;
  function codeAt(at: number) {
    return letters.charCodeAt(at);
  }
  function pointAt(at: number) {
    return pointOf(letters, at);
  }
  function skim(quoted: boolean): number {
    begun = place;
    if (place >= limit) return -1;
    for (let code = codeAt(place); place < limit && code !== 10 && code !== 96; code = pointAt(++place)) {
      if (!quoted) {
        if (code === 123) break;
      }
    }
    return place - begun;
  }
  function reset(next: string, from = 0, to = next.length) {
    letters = next;
    place = from;
    limit = to;
  }
  return {
    skim,
    reset,
    where: () => place,
    meddle(with_: typeof meddler) {
      meddler = with_;
    },
    what: () => letters,
  };
}
(globalThis as any).kept = makeReader();
const reader: ReturnType<typeof makeReader> = (globalThis as any).kept;
for (const [text, to] of [
  ["a\u{1F600}b\u{1F601}", 6],
  ["ab\ud83d", 3],
  ["abc", 7],
  ["\ud83d\ude00{", 3],
] as [string, number][])
  tell(() => {
    reader.reset(text, 0, to);
    return reader.skim(false) + ":" + reader.where();
  });
console.log(said.join(" | "));
