type Members = $Shared<$Record<unknown>>;

const raw = new WeakSet<Members>();

export function $isRawJson(x: unknown): boolean {
  return x instanceof $Record && raw.has(x as Members);
}

export abstract class JSON$raw {
  static rawJSON(given): Members {
    const text = flat($textOf(given)), made: Members = new $Record<unknown>();
    if (text === "") throw new SyntaxError("JSON.rawJSON cannot accept empty string");
    if ("\t\n\r ".includes(text[0])) throw new SyntaxError("JSON.rawJSON cannot accept string starting with '" + text[0] + "'");
    if ("\t\n\r ".includes(text.at(-1)!)) throw new SyntaxError("JSON.rawJSON cannot accept string ending with '" + text.at(-1)! + "'");
    $mustBeSimpleJson(text);
    made.$set("rawJSON", text);
    Object.setPrototypeOf(made, null);
    raw.add(made);
    return Object.freeze(made);
  }

  static isRawJSON(x: unknown): boolean {
    return $isRawJson(x);
  }
}
