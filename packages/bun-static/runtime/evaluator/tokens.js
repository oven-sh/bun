// Splits a text into tokens, one ahead of the parser.

/** What is invalid, or not sure to be handled right, is left to the engine. */
function giveUp() {
  throw null;
}
const need = condition => void (condition || giveUp());

const [END, WORD, PRIVATE_NAME, MARK, LITERAL] = Array(5).keys();
const [TAB, LINE_FEED, FORM_FEED, CARRIAGE_RETURN, BLANK, QUOTE, APOSTROPHE, BACKTICK, BACKSLASH, DOLLAR] = Array.from(
  "\t\n\f\r \"'`\\$",
  c => c.charCodeAt(0),
);
const [BANG, HASH, PERCENT, AMPERSAND, STAR, PLUS_SIGN, MINUS_SIGN, PERIOD, SLASH, DIGIT_ZERO] = Array.from(
  "!#%&*+-./0",
  c => c.charCodeAt(0),
);
const [LESS_THAN, EQUALS, GREATER_THAN, QUESTION_MARK, CARET, UNDERSCORE, BAR] = Array.from("<=>?^_|", c =>
  c.charCodeAt(0),
);
const [OPEN_BRACKET, CLOSE_BRACKET, OPEN_BRACE, CLOSE_BRACE, LETTER_E, LETTER_N, LETTER_X] = Array.from("[]{}enx", c =>
  c.charCodeAt(0),
);

let source = "";
/** The current token. A literal has no text, but a value. */
let [token, kind, literal] = ["", END, undefined];
/** Where the current token starts and ends, and where the one before it ends. */
let [start, at, previousEnd] = [0, 0, 0];
let followsNewline = false;
/** The parser reads some tokens again, which could take exponential time. */
let tokensLeft = 0;

function startTokens(text) {
  source = text;
  tokensLeft = 4 * text.length + 1000;
  readFrom(0);
}
function readFrom(position) {
  at = position;
  next();
}

/** 0 past the end. */
const codeAt = n => source.charCodeAt(n) | 0;
// On a value that may be no string, this would call what the program has put in the method's place.
const firstCode = text => textOnly(text).charCodeAt(0) | 0;
const isDigit = c => c >= 48 && c <= 57;
const isNewline = c => c === LINE_FEED || c === CARRIAGE_RETURN || c === 0x2028 || c === 0x2029;
const isRareSpace = c =>
  c === 0xa0 ||
  c === 0x1680 ||
  (c >= 0x2000 && c <= 0x200a) ||
  c === 0x202f ||
  c === 0x205f ||
  c === 0x3000 ||
  c === 0xfeff;
/** Beyond ASCII, it only may be. */
const isOfWord = c =>
  ((c | 32) >= 97 && (c | 32) <= 122) ||
  isDigit(c) ||
  c === DOLLAR ||
  c === UNDERSCORE ||
  (c > 127 && !isNewline(c) && !isRareSpace(c));

/** What a comment calls the text. */
let sourceName = "";
function skipLineComment() {
  const from = at;
  while (at + 1 < source.length && !isNewline(codeAt(at + 1))) at++;
  if (!source.startsWith(" sourceURL=", from + 3) || !"#@".includes(source[from + 2])) return;
  const name = source.slice(from + 14, at + 1).trim();
  sourceName = hasAny(name, [" ", "\t", '"', "'"]) ? "" : name;
}
function skipSpace() {
  for (followsNewline = false; ; at++) {
    const c = codeAt(at);
    if (c === BLANK) continue;
    if (c === SLASH && codeAt(at + 1) === SLASH) skipLineComment();
    else if (c === SLASH && codeAt(at + 1) === STAR) {
      const end = source.indexOf("*/", at + 2);
      for (need(end > 0); at <= end; at++) followsNewline ||= isNewline(codeAt(at));
    } else if (c > BLANK && c < 128) return;
    else if (isNewline(c)) followsNewline = true;
    else if ((c < TAB || c > FORM_FEED) && !isRareSpace(c)) return;
  }
}

function readHexDigit() {
  const digit = digitValue(codeAt(at++));
  need(digit < 16);
  return digit;
}
/** Behind its backslash. */
function readEscape() {
  const c = source.charAt(at++);
  let code = 0;
  if (c === "u" && codeAt(at) === OPEN_BRACE) {
    at++;
    do need((code = (code << 4) | readHexDigit()) < 0x110000);
    while (codeAt(at) !== CLOSE_BRACE);
    at++;
    return code < 0x10000
      ? $c_str_unit(code & 0xffff)
      : $c_str_unit((0xd7c0 + (code >> 10)) & 0xffff) + $c_str_unit(0xdc00 | (code & 0x3ff));
  }
  if (c === "x" || c === "u") {
    for (let n = c === "x" ? 2 : 4; n > 0; n--) code = (code << 4) | readHexDigit();
    return $c_str_unit(code & 0xffff);
  }
  const isOctal = isDigit(codeAt(c === "0" ? at : at - 1));
  need(c !== "" && !isOctal);
  if (c === "\r" && codeAt(at) === LINE_FEED) at++;
  return isNewline(codeAt(at - 1)) ? "" : "\0\b\t\n\v\f\r".charAt("0btnvfr".indexOf(c)) || c;
}
/** Goes past the closing quote, or in a template past the dollar sign of a substitution. */
function readQuoted(quote) {
  for (let text = "", from = at; ;) {
    const c = codeAt(at++);
    if (c === quote || (quote === BACKTICK && c === DOLLAR && codeAt(at) === OPEN_BRACE))
      return text + $c_key_slice(source, from, at - 1);
    need(at <= source.length && (quote === BACKTICK || (c !== LINE_FEED && c !== CARRIAGE_RETURN)));
    if (c !== BACKSLASH && c !== CARRIAGE_RETURN) continue;
    text += source.slice(from, at - 1);
    text += c === BACKSLASH ? readEscape() : codeAt(at) === LINE_FEED ? "" : "\n";
    from = at;
  }
}

function skipDigits() {
  while (isDigit(codeAt(at)) || codeAt(at) === UNDERSCORE) at++;
}
function readNumber() {
  const second = codeAt(at + 1);
  need(codeAt(at) !== DIGIT_ZERO || !(isDigit(second) || second === UNDERSCORE));
  skipDigits();
  if (codeAt(at) === PERIOD) (at++, skipDigits());
  if ((codeAt(at) | 32) === LETTER_E && (codeAt(at + 1) === PLUS_SIGN || codeAt(at + 1) === MINUS_SIGN)) at += 2;
  while (isOfWord(codeAt(at))) at++;

  const isBig = codeAt(at - 1) === LETTER_N;
  const radix = (second | 32) === LETTER_X ? 16 : 10;
  let [digits, from] = ["", start];
  for (let n = start; n < at; n++) {
    if (codeAt(n) !== UNDERSCORE) continue;
    need(digitValue(codeAt(n - 1)) < radix && digitValue(codeAt(n + 1)) < radix);
    digits += source.slice(from, n);
    from = n + 1;
  }
  digits += source.slice(from, isBig ? at - 1 : at);
  if (isBig)
    try {
      return BigInt(digits);
    } catch {
      giveUp();
    }
  const value = +digits;
  need(value === value);
  return value;
}

function skipWord() {
  const from = at;
  let bits = 0;
  for (let c; isOfWord((c = codeAt(at))); at++) bits |= c;
  // The names of a pattern's groups follow the same rules.
  need(bits < 128 || $c_re_is_valid(`(?<${source.slice(from, at)}>)`, "u"));
}
function skipMark(c) {
  const [second, third] = [codeAt(++at), codeAt(at + 1)];
  switch (c) {
    case PERIOD:
      if (second === c && third === c) at += 2;
      return;
    case EQUALS:
    case BANG:
      if (second === EQUALS) at += third === EQUALS ? 2 : 1;
      else if (c === EQUALS && second === GREATER_THAN) at++;
      return;
    case PLUS_SIGN:
    case MINUS_SIGN:
      if (second === c || second === EQUALS) at++;
      return;
    case QUESTION_MARK:
      if (second === c) at += third === EQUALS ? 2 : 1;
      else if (second === PERIOD && !isDigit(third)) at++;
      return;
    case LESS_THAN:
      // It may start a comment of HTML.
      need(second !== BANG || third !== MINUS_SIGN);
    case GREATER_THAN:
    case STAR:
    case AMPERSAND:
    case BAR:
      if (second === c) at += c === GREATER_THAN && third === c ? 2 : 1;
    case SLASH:
    case PERCENT:
    case CARET:
      if (codeAt(at) === EQUALS) at++;
  }
}
/** The parser asks for this where an operand begins with a slash. Returns the position of the closing one. */
function skipRegularExpression() {
  let isInClass = false;
  for (at = start + 1; isInClass || codeAt(at) !== SLASH; at++) {
    const c = codeAt(at);
    if (c === BACKSLASH) at++;
    need(at < source.length && !isNewline(codeAt(at)));
    isInClass = c === OPEN_BRACKET || (isInClass && c !== CLOSE_BRACKET);
  }
  const end = at++;
  while (isOfWord(codeAt(at))) at++;
  return end;
}

/** Goes on to the next token, and returns the one that it leaves. */
function next() {
  const taken = token;
  need(--tokensLeft > 0);
  previousEnd = at;
  skipSpace();
  const c = codeAt((start = at));
  if (at >= source.length) kind = END;
  else if (c === QUOTE || c === APOSTROPHE) {
    at++;
    [kind, literal] = [LITERAL, readQuoted(c)];
  } else if (isDigit(c) || (c === PERIOD && isDigit(codeAt(at + 1)))) [kind, literal] = [LITERAL, readNumber()];
  else if (isOfWord(c)) ((kind = WORD), skipWord());
  else if (c === HASH) {
    need(isOfWord(codeAt(++at)) && !isDigit(codeAt(at)));
    kind = PRIVATE_NAME;
    skipWord();
  } else ((kind = MARK), skipMark(c));
  token = kind === LITERAL ? "" : $c_key_slice(source, start, at);
  return taken;
}
const eat = text => token === text && (next(), true);
const expect = text => need(eat(text));
/** The token after the current one, or a semicolon if that is on another line. */
function peek() {
  const before = previousEnd;
  next();
  const found = followsNewline ? ";" : token;
  readFrom(before);
  return found;
}
/** Whether a list with commas has more than `count` items. Takes the comma, or the end of the list. */
function listGoesOn(end, count) {
  if (eat(end)) return false;
  if (count) expect(",");
  return !eat(end);
}
const endsStatement = () => token === ";" || token === "}" || followsNewline || kind === END;
function endStatement() {
  need(endsStatement());
  eat(";");
}

/** For each word, the number of its row, from 1. */
function wordTable(...rows) {
  const table = Object.create(null);
  rows.forEach((row, n) => row.split(/\s+/).forEach(word => (table[word] = n + 1)));
  return table;
}
// prettier-ignore
const PRECEDENCE = wordTable("??", "||", "&&", "|", "^", "&", "== != === !==", "< > <= >= in instanceof", "<< >> >>>", "+ -", "* / %", "**");
const [HIGHEST_LOGICAL, RELATIONAL] = [PRECEDENCE["&&"], PRECEDENCE.in];
const RESERVED = wordTable(
  `break case catch class const continue debugger default delete do else enum export extends false finally for function
  if import in instanceof let new null return super switch this throw true try typeof var void while with`,
  "implements interface package private protected public static",
  "yield",
  "await",
);
const [ALWAYS, IF_STRICT, IF_YIELDING] = [RESERVED.break, RESERVED.static, RESERVED.yield];
