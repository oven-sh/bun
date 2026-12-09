const SHADES = "21365", GROUPS = ["?:", "?=", "?!", "?<=", "?<!"];

function afterDigits(text: string, from: int): int {
  let to = from;
  while (to < text.length && (text.charCodeAt(to) ^ 48) < 10) to++;
  return to;
}

/** The colours go round with the depth of the groups. It traps on braces that are not closed. */
export function highlighted(text: string): string {
  const out = new TextBuilder(), end = text.lastIndexOf("/");
  let depth = 0, isInClass = false, i = 1;
  const put = (to: int, shade: int): void => {
    if (to > i) out.add("\x1b[3" + SHADES[(depth + shade) % 5] + "m" + text.slice(i, to) + "\x1b[39m");
    i = to;
  };
  const upTo = (mark: string, shade: int): void => {
    const close = text.indexOf(mark, i);
    check(close > i && close < end);
    put(close, shade + 1), put(close + 1, shade);
  };
  out.add("\x1b[32m/\x1b[39m");
  while (i < end) {
    const c = text[i], next = text[i + 1], shade = isInClass ? 2 : 1;
    if (c === "\\" && "upP".includes(next) && text.startsWith("{", i + 2)) put(i + 3, shade), upTo("}", shade);
    else if (c === "\\" && !isInClass && text.startsWith("k<", i + 1)) put(i + 3, 0), upTo(">", 0);
    else if (c === "\\" && next === "x") check(i + 4 <= end && !text.slice(i + 2, i + 4).includes("\\")), put(i + 4, 2);
    else if (c === "\\") put(isInClass ? i + 2 : Math.max(afterDigits(text, i + 1), i + 2), 2);
    else if (isInClass) (isInClass = c !== "]"), put(i + 1, c === "]" ? 1 : c === "-" && text[i - 1] !== "[" && next !== "]" ? 3 : 2);
    else if (c === "[") (isInClass = true), put(i + 1, 1);
    else if (c === ")") depth--, put(i + 1, 1);
    else if (c === "(") {
      put(i + 1, 1);
      const kind = GROUPS.find(it => text.startsWith(it, i));
      if (kind !== undefined) put(i + kind.length, 1);
      else if (text.startsWith("?<", i)) put(i + 2, 1), upTo(">", 1);
      else if (next === "?") put(i + 1, 2);
      depth++;
    } else if (c === "{" && (next === "," || afterDigits(text, i + 1) > i + 1)) {
      put(i + 1, 1), put(afterDigits(text, i), 3);
      if (text[i] === ",") put(i + 1, 2), put(afterDigits(text, i), 3);
      check(text[i] === "}");
      put(i + 1, 1);
    } else put(i + 1, "^$*+?|,".includes(c) ? 4 : c === "." ? 3 : 2);
  }
  put(end + 1, 0), put(text.length, 1);
  return out.finish();
}
