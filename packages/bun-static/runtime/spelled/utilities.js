// The rest of node:util.
// Spelled: "(node:)?util"

const hasEscapes = text => text.includes("\x1b") || text.includes("\x9b");
/** Undefined if it has other escapes than styles. */
function withoutStyles(text) {
  "use shared";
  let [out, from] = ["", 0];
  for (let at; (at = text.indexOf("\x1b[", from)) >= 0; from++) {
    out += text.slice(from, at);
    let digits = 0;
    for (from = at + 2; digits < 5 && (text[from] === ";" || digitValue(text.charCodeAt(from)) < 10); from++)
      digits = text[from] === ";" ? 0 : digits + 1;
    if (text[from] !== "m" || digits > 4) return;
  }
  return hasEscapes((out += text.slice(from))) || text.includes("\x07") || text.includes("\x9c") ? undefined : out;
}
const STYLES = Object.assign(Object.create(null), __spells(/inspect\d*\.colors/) ? {} : __data.styles);
provide("node:util", {
  isArray: x => Array.isArray(x),
  toUSVString: x => `${x}`.toWellFormed(),
  _extend(target, source) {
    if (typeof source === "object" && source)
      for (const key of Object.keys(source).reverse()) target[key] = source[key];
    return target;
  },
  getSystemErrorName: errno =>
    (isUpTo(-numberOnly(errno), 133) && FILE_ERRORS[-numberOnly(errno)]?.split(":")[0]) ||
    askModule("node:util", "getSystemErrorName", errno),
  stripVTControlCharacters: text =>
    (typeof text !== "string" ? undefined : hasEscapes(text) ? withoutStyles(text) : text) ??
    askModule("node:util", "stripVTControlCharacters", text),
  styleText: function styleText(style, text, options) {
    const names = ($runtimeOnly(), $is(style, "array") ? style : [style]);
    const isForced = options?.validateStream === false;
    if (
      typeof text !== "string" ||
      !names.every(name => textOnly(name) in STYLES) ||
      (isForced
        ? hasEscapes(text)
        : options !== undefined || engineLeads || mayHaveColors(1) || environment?.FORCE_COLOR !== undefined)
    )
      return textOnly(onBytes(styleText, undefined, style, text, options));
    const wrap = (inner, [on, off]) => `\x1b[${on}m${inner}\x1b[${off}m`;
    return isForced ? names.reduceRight((inner, name) => wrap(inner, STYLES[textOnly(name)]), text) : text;
  },
});
if (!__open) {
  HOST["node:util.deprecate"] = unsupportedFunction("the host API node:util.deprecate");
  if (!__spells(/\.enabled\b/))
    HOST["node:util.debug"] = function debuglog(section, callback) {
      if (typeof section !== "string" || callback !== undefined)
        return hostOnly(fallBack(debuglog, undefined, section, callback));
      let log;
      return (...args) => {
        log ??= ($runtimeOnly(), !!process.env.NODE_DEBUG && hostOnly(onBytes(debuglog, undefined, section)));
        if (log) showTo(log, undefined, ...args);
      };
    };
}
