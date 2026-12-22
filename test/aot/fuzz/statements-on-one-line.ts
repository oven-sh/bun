// `bun fmt` breaks a long statement over lines. The tools that change a stored program go by its lines, and by patterns
// that end where a line ends. `withStatementsOnOneLine` joins the lines again: those of every list and expression, and
// those of a short statement with the blocks in it. Other blocks keep their lines, and so does a comment.
import { tokenize } from "./tokens";

const longest = 200;
const opens = /^[([{]$/;
const closes = /^[)\]}]$/;

export function withStatementsOnOneLine(text: string, loader: "ts" | "js"): string {
  const tokens = tokenize(text);
  const wordAt = (at: number) => tokens[at]?.text ?? "";
  const indentAt = (at: number) => text.slice(text.lastIndexOf("\n", tokens[at].start) + 1).search(/\S/);
  const behind = tokens.map(({ end }, at) => text.slice(end, tokens[at + 1]?.start));

  // A list in braces that the formatter has broken ends in a comma.
  const blocks = new Set<number | undefined>();
  const open: number[] = [];
  tokens.forEach(({ text: word }, at) => {
    if (opens.test(word)) open.push(at);
    else if (word === "}" && wordAt(at - 1) !== ",") blocks.add(open.pop());
    else if (closes.test(word)) open.pop();
  });

  const joined = new Set<number>();
  const joinIfShort = (start: number, end: number) => {
    let length = 0;
    for (let at = start; at < end && length <= longest; at++)
      length += behind[at].trim() ? Infinity : wordAt(at).length + Math.min(1, behind[at].length);
    if (length <= longest) for (let at = start; at < end; at++) joined.add(at);
  };
  // For each open block the first token of the statement that is under way in it, and -1 for each open list.
  const starts = [0];
  tokens.forEach(({ text: word }, at) => {
    if (opens.test(word)) starts.push(blocks.has(at) ? at + 1 : -1);
    else if (closes.test(word) && starts.length > 1) starts.pop();
    const start = starts.at(-1)!;
    if (start < 0 || (word === ";" && wordAt(at + 1) === "else")) joined.add(at);
    else if (word === ";") {
      joinIfShort(start, at);
      starts[starts.length - 1] = at + 1;
    } else if (at + 1 < tokens.length && behind[at].includes("\n")) {
      const endsLabel = word === ":" && /^(?:case|default)$/.test(wordAt(start));
      if (!endsLabel && indentAt(at + 1) > indentAt(start)) joined.add(at);
      else starts[starts.length - 1] = at + 1;
    }
  });

  const changed =
    text.slice(0, tokens[0]?.start) +
    tokens
      .map(({ text: word }, at) => {
        if (!joined.has(at) || !/^\s*\n\s*$/.test(behind[at])) return word + behind[at];
        const next = wordAt(at + 1);
        // The last comma of `[1, ,]` makes a hole.
        const endsList = word === "," && closes.test(next) && !/^[[,]$/.test(wordAt(at - 1));
        return (endsList ? "" : word) + (/^[([]$/.test(word) || /^(?:[)\].]|\?\.)$/.test(next) ? "" : " ");
      })
      .join("");
  try {
    new Bun.Transpiler({ loader }).transformSync(changed);
  } catch {
    return text;
  }
  return changed;
}
