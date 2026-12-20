// Bun.markdown.html, with the options of MarkdownObject.bind.ts.
// Spelled: \bmarkdown\b

/** With the six in front of them, these are the bits of static_tier_formats.rs. */
// prettier-ignore
const FLAGS = ["tables", "strikethrough", "tasklists", "hardSoftBreaks", "wikiLinks", "underline", "latexMath", "collapseWhitespace",
  "permissiveAtxHeaders", "noIndentedCodeBlocks", "noHtmlBlocks", "noHtmlSpans", "tagFilter"];
const OTHER_NAMES = FLAGS.map(name => name.replace(/[A-Z]/g, "_$&").toLowerCase());
const NO_OPTIONS = { __proto__: null };

const isRecord = x => $isObject(x) && !$prelude.isHost(x) && Object.getPrototypeOf(x) === Object.prototype;
const isChoice = x => x === undefined || typeof x === "boolean" || isRecord(x);
/** A flag that is undefined keeps its usual value. No list leaves the options to the engine. */
function flagsIn(given) {
  if (given == null) return [];
  if (!isRecord(given)) return;
  const options = $optionsIn(given);
  const { autolinks, headings } = options;
  if (!isChoice(autolinks) || !isChoice(headings)) return;
  const { url, www, email } = $isObject(autolinks) ? $optionsIn(autolinks) : NO_OPTIONS;
  const { ids, autolink } = $isObject(headings) ? $optionsIn(headings) : { ids: headings, autolink: headings };
  const rest = FLAGS.map((name, n) => {
    const value = options[name];
    return value === undefined && OTHER_NAMES[n] !== name ? options[OTHER_NAMES[n]] : value;
  });
  return [autolinks === true || undefined, url, www, email, ids, autolink, ...rest];
}
const bitsOf = (flags, test) => flags.reduce((bits, flag, n) => (test(flag) ? bits | (1 << n) : bits), 0);
const isGiven = flag => flag !== undefined;

function html(input, options = undefined) {
  const sourceOf = () => (typeof input === "string" ? input : $typedArrayOf(input));
  const flags = sourceOf() !== undefined && flagsIn(options);
  // A getter may have changed it.
  const source = flags ? sourceOf() : undefined;
  // What it makes of a longer one may not fit in a string.
  const [text] =
    source?.length < 2 ** 22 ? $sys.markdownToHTML(source, bitsOf(flags, isGiven), bitsOf(flags, Boolean)) : [];
  return text ?? $leaveToEngine("Bun.markdown.html", input, options);
}
$provide("Bun.markdown", {
  html,
  ansi: (input, theme) => $leaveToEngine("Bun.markdown.ansi", input, theme),
  render: (input, callbacks, options) => $leaveToEngine("Bun.markdown.render", input, callbacks, options),
  react: (input, components, options) => $leaveToEngine("Bun.markdown.react", input, components, options),
});
