import { readFileSync } from "fs";
import { dirname, join } from "path";

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const WORD = /^[\p{ID_Continue}$]+/u;

type Segment = { line: number; column: number; source?: { line: number; column: number } };

/**
 * Reads the map that `tsc --declarationMap` and `bun build --dts` write beside the declaration file at `path`.
 * Lines and columns count from 0, and a column counts UTF-16 code units. `sourceText` is the source, if it isn't the
 * file that the map names.
 */
export function readDeclarationMap(path: string, sourceText?: string) {
  const map = JSON.parse(readFileSync(`${path}.map`, "utf8"));
  const generated = readFileSync(path, "utf8").split("\n");
  const source = (sourceText ?? readFileSync(join(dirname(path), map.sources[0]), "utf8")).split("\n");
  const segments: Segment[] = [];
  let [sourceLine, sourceColumn] = [0, 0];
  map.mappings.split(";").forEach((text: string, line: number) => {
    let column = 0;
    for (const segment of text.split(",").filter(Boolean)) {
      const fields: number[] = [];
      let [value, shift] = [0, 0];
      for (const digit of segment) {
        const bits = DIGITS.indexOf(digit);
        value |= (bits & 31) << shift;
        shift += 5;
        if (bits & 32) continue;
        fields.push(value & 1 ? -(value >> 1) : value >> 1);
        [value, shift] = [0, 0];
      }
      column += fields[0];
      if (fields.length === 1) {
        segments.push({ line, column });
        continue;
      }
      sourceLine += fields[2];
      sourceColumn += fields[3];
      segments.push({ line, column, source: { line: sourceLine, column: sourceColumn } });
    }
  });

  const wordAt = (lines: string[], at: { line: number; column: number }) => {
    const text = lines[at.line] ?? "";
    const startsWord = at.column === 0 || !WORD.test(text[at.column - 1]);
    return startsWord ? (WORD.exec(text.slice(at.column))?.[0] ?? "") : "";
  };
  const named: string[] = [];
  const wrong: string[] = [];
  // The start of the file leads to the start of the source, whatever is there.
  for (const [index, segment] of segments.entries()) {
    const word = wordAt(generated, segment);
    if (!segment.source || !word || (segment.line === 0 && segment.column === 0)) continue;
    const place = `${word} ${segment.line}:${segment.column} -> ${segment.source.line}:${segment.source.column}`;
    named.push(place);
    if (wordAt(source, segment.source) !== word) wrong.push(place);
    // An editor maps the end of a name too, and TypeScript takes the next segment for it.
    const end = segments[index + 1];
    const isEnd = end?.line === segment.line && end.column === segment.column + word.length;
    const sourceEnd = segment.source.column + word.length;
    if (!isEnd || (end.source && (end.source.line !== segment.source.line || end.source.column !== sourceEnd))) {
      wrong.push(`the end of ${place}`);
    }
  }
  return {
    map,
    /** Each segment of "mappings": `line:column` in the declaration file, and in the source if the segment has one. */
    segments: segments.map(it => {
      const at = `${it.line}:${it.column}`;
      return it.source ? `${at} -> ${it.source.line}:${it.source.column}` : at;
    }),
    /** `word line:column -> line:column`, for each word of the declaration file that leads to the source. */
    named,
    /** The words that the source doesn't have there, and those whose end leads elsewhere than to the end of the word. */
    wrong,
  };
}
