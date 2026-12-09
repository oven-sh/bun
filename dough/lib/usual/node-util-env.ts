export function parseEnv(text: string): $Shared<$Record<string>> {
  const made: $Shared<$Record<string>> = new $Record<string>();
  for (let at = 0; at < text.length; ) {
    const found = text.indexOf("\n", at), end = found < 0 ? text.length : found, line = text.slice(at, end), sign = line.indexOf("=");
    let next = end + 1;
    if (sign > 0 && !line.trimStart().startsWith("#")) {
      const written = line.slice(0, sign).trim(), key = written.startsWith("export ") ? written.slice(7).trim() : written;
      let from = at + sign + 1;
      while (from < end && " \t\r".includes(text[from])) from++;
      const close = from < end && "\"'`".includes(text[from]) ? text.indexOf(text[from], from + 1) : -1;
      if (close >= 0) {
        const inner = text.slice(from + 1, close), after = text.indexOf("\n", close);
        made.$set(key, text[from] === '"' ? inner.$$replaceAll("\\n", "\n") : inner);
        next = after < 0 ? text.length : after + 1;
      } else made.$set(key, text.slice(from, end).split("#")[0].trim());
    }
    at = next;
  }
  return made;
}
