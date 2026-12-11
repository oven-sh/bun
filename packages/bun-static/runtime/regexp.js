// Compiles patterns for the matcher in text.h. Literals are compiled during the build.
//
// An instruction is an opcode and one operand, and jumps are relative. Two are longer:
//   RUN size min max bitmap×8 (lo hi)*     greedy repetition of a set
//   LOOK size expected body MATCH
// POINT is a RUN of one code point. A lookbehind matches each character between two STEPs, which move back by one.
// PEEK is a FORK in front of a CHAR, which it tests before it pushes anything.

const [
  MATCH,
  CHAR,
  RUN,
  FORK,
  FORK_LAZY,
  JUMP,
  SAVE,
  UNSET,
  PROGRESS,
  START,
  END,
  BOUNDARY,
  BACKREF,
  LOOK,
  PEEK,
  STEP,
  POINT,
] = Array(17).keys();
const UNBOUNDED = 536870912;
const DIGITS = [48, 57];
const WORD = [48, 57, 65, 90, 95, 95, 97, 122];
const NEWLINES = [10, 10, 13, 13, 0x2028, 0x2029];
// prettier-ignore
const SPACES = [9, 13, 32, 32, 160, 160, 0x1680, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f, 0x202f, 0x205f, 0x205f, 0x3000, 0x3000, 0xfeff, 0xfeff];

function newList() {
  "use shared";
  return [];
}
function extend(list, items) {
  "use shared";
  for (const item of items) list.push(item | 0);
  return list;
}
function pair(a, b, list) {
  "use shared";
  return extend(list ?? newList(), [a, b]);
}
/** Also sorts and merges the ranges. */
function complement(ranges) {
  "use shared";
  const packed = new Float64Array(ranges.length >> 1);
  for (let i = 0; i < packed.length; i++) packed[i] = ranges[2 * i] * 0x200000 + ranges[2 * i + 1];
  const out = newList();
  let next = 0;
  for (const range of packed.sort()) {
    const from = (range / 0x200000) | 0;
    if (from > next) pair(next, from - 1, out);
    next = Math.max(next, (range & 0x1fffff) + 1);
  }
  return next > 0x10ffff ? out : pair(next, 0x10ffff, out);
}
/** The characters that one atom matches, for the atoms that need Unicode tables. Only the build has those. */
function rangesFromHost(atom, flags) {
  const re = new RegExp(`^${atom}$`, flags.replace(/[^iuvs]/g, ""));
  const ranges = [];
  for (let c = 0, end = /[uv]/.test(flags) ? 0x110000 : 0x10000; c < end; c++)
    if (re.test(String.fromCodePoint(c))) ranges.at(-1) === c - 1 ? ranges[ranges.length - 1]++ : ranges.push(c, c);
  return ranges;
}
__native(rangesFromHost, () => undefined);
function runOf(ranges) {
  "use shared";
  const sorted = complement(complement(ranges));
  const code = extend(newList(), [RUN, 12 + sorted.length, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  for (let i = 0; i < sorted.length; i += 2)
    for (let c = sorted[i] | 0; c <= sorted[i + 1] && c < 256; c++) code[4 + (c >> 5)] |= 1 << c;
  return extend(code, sorted);
}
/** Adds the characters that a match from `pc` can start with. False if it may need none. */
function firstCharacters(code, pc, out, seen) {
  "use shared";
  while (!seen[pc]) {
    seen[pc] = 1;
    const op = code[pc];
    const operand = code[pc + 1] | 0;
    if (op === MATCH || op === BACKREF || op === STEP) return false;
    if (op === POINT) return !!pair(0xd800, 0xdbff, extend(out, code.slice(pc + 12, pc + operand)));
    if (op === CHAR) pair(operand, operand, out);
    if (op === RUN) extend(out, code.slice(pc + 12, pc + operand));
    if (op === CHAR || (op === RUN && code[pc + 2])) break;
    if ((op === FORK || op === FORK_LAZY || op === PEEK) && !firstCharacters(code, (pc + operand) | 0, out, seen))
      return false;
    pc = (pc + (op === RUN || op === JUMP || op === LOOK ? operand : 2)) | 0;
  }
  return true;
}

class PatternCompiler {
  constructor(source, flags) {
    "use shared";
    this.source = source;
    this.flags = flags;
    this.at = 0;
    this.groups = 1;
    this.scratch = 256;
    this.error = "";
    this.unicode = flags.includes("u");
    this.backward = false;
    this.needsTables = false;
    this.names = [];
  }
  eat(text) {
    "use shared";
    return this.source.startsWith(text, this.at) && (this.at += text.length) > 0;
  }
  invalid() {
    "use shared";
    if (!this.error) throw new SyntaxError("Invalid regular expression");
  }
  number(radix, limit) {
    "use shared";
    let value = -1;
    for (let n = 0; n < limit && digitValue(this.source.charCodeAt(this.at)) < radix; n++)
      value = Math.min(Math.max(value, 0) * radix + digitValue(this.source.charCodeAt(this.at++)), UNBOUNDED) | 0;
    return value;
  }
  /** One character or class escape, as ranges. */
  character() {
    "use shared";
    const escaped = this.eat("\\");
    if (this.at >= this.source.length) this.invalid();
    const letter = this.source.charAt(this.at);
    let c = (this.unicode ? this.source.codePointAt(this.at) : this.source.charCodeAt(this.at)) | 0;
    this.at += c > 0xffff ? 2 : 1;
    if (escaped) {
      const set = (c | 32) === 100 ? DIGITS : (c | 32) === 119 ? WORD : (c | 32) === 115 ? SPACES : null;
      if (set) return c & 32 ? extend(newList(), set) : complement(set);
      const start = this.at;
      if (this.unicode && "pPu".includes(letter) && this.eat("{")) {
        if (letter === "u") c = this.number(16, 99);
        else this.needsTables = true;
        if (!this.until("}") !== (letter === "u")) this.invalid();
      } else if (letter === "x" || letter === "u") {
        const digits = letter === "x" ? 2 : 4;
        const value = this.number(16, digits);
        this.at === start + digits ? (c = value) : this.unicode ? this.invalid() : (this.at = start);
        if (this.unicode && c >> 10 === 0x36 && this.eat("\\u")) {
          const low = this.number(16, 4);
          low >> 10 === 0x37 ? (c = ((c - 0xd7c0) << 10) | (low & 1023)) : (this.at = start + digits);
        }
      } else if ("btnvfr".includes(letter)) c = 8 + "btnvfr".indexOf(letter);
      else if (this.unicode && digitValue(letter === "0" ? this.source.charCodeAt(this.at) : c) < 10) this.invalid();
      else if (letter === "0") c = Math.max(this.number(8, 2), 0);
      else if (letter === "c" || digitValue(c) < 10) this.error = "control and octal escapes in a pattern";
      else if (this.unicode && !"^$\\.*+?()[]{}|/-".includes(letter)) this.invalid();
    }
    if (c < 0 || c > 0x10ffff) this.invalid();
    if (c > 127 && this.flags.includes("i")) this.needsTables = true;
    return pair(c, c);
  }
  until(end) {
    "use shared";
    const start = this.at;
    const at = this.source.indexOf(end, start);
    if (at < 0) this.invalid();
    this.at = Math.max(at + 1, start);
    return this.source.slice(start, at);
  }
  folded(ranges) {
    "use shared";
    if (!this.flags.includes("i")) return ranges;
    for (let i = 0, n = ranges.length; i < n; i += 2)
      for (let c = ranges[i] | 0; c <= ranges[i + 1] && c < 123; c++)
        if (c > 64 && digitValue(c) < 36) pair(c ^ 32, c ^ 32, ranges);
    return ranges;
  }
  characterClass() {
    "use shared";
    const negated = this.eat("^");
    const ranges = newList();
    while (!this.error && !this.eat("]")) {
      const from = this.character();
      if (this.source.charAt(this.at + 1) === "]" || !this.eat("-")) extend(ranges, from);
      else {
        const to = this.character();
        if (from[0] !== from[1] || to[0] !== to[1])
          this.unicode ? this.invalid() : pair(45, 45, extend(extend(ranges, from), to));
        else from[0] > to[0] ? this.invalid() : pair(from[0], to[0], ranges);
      }
    }
    return negated ? complement(this.folded(ranges)) : this.folded(ranges);
  }
  group() {
    "use shared";
    const behind = this.eat("?<=") ? 1 : this.eat("?<!") ? 0 : -1;
    const look = behind >= 0 ? behind : this.eat("?=") ? 1 : this.eat("?!") ? 0 : -1;
    const group = look < 0 && !this.eat("?:") ? this.groups++ : 0;
    if (group && this.eat("?<")) {
      const name = this.until(">");
      if (!name || digitValue(name.charCodeAt(0)) < 10) this.invalid();
      if ([...name].some(c => digitValue(c.charCodeAt(0)) > 35 && !"_$".includes(c))) this.error = "this group name";
      if (this.names.includes(name)) this.error = "duplicate group names";
      this.names[group] = name;
    } else if (group && this.eat("?")) {
      const modifiers = this.until(":");
      if (modifiers === "-" || [...modifiers].some((c, n) => !"ims-".includes(c) || modifiers.indexOf(c) < n))
        this.invalid();
      this.error = "modifiers in a pattern";
    }
    const before = this.groups;
    const backward = this.backward;
    if (look >= 0) this.backward = behind >= 0;
    const body = this.alternatives();
    this.backward = backward;
    if (!this.eat(")")) this.invalid();
    if (look < 0)
      return group ? pair(SAVE, 2 * group + !backward, extend(pair(SAVE, 2 * group + backward), body)) : body;
    // A lookaround forgets how to undo its captures, so these do it.
    const out = newList();
    for (let n = 2 * before; n < 2 * this.groups; n++) pair(UNSET, n, out);
    return pair(MATCH, 0, extend(extend(out, [LOOK, body.length + 5, look]), body));
  }
  atom() {
    "use shared";
    if (this.eat("^")) return pair(START, +this.flags.includes("m"));
    if (this.eat("$")) return pair(END, +this.flags.includes("m"));
    if (this.eat("\\b")) return pair(BOUNDARY, 1);
    if (this.eat("\\B")) return pair(BOUNDARY, 0);
    if (this.eat("(")) return this.group();
    if ((this.unicode ? "*+?{}]" : "*+?").includes(this.source.charAt(this.at)) || (this.unicode && this.eat("\\-")))
      this.invalid();
    const before = this.at;
    if (this.eat("{") && this.number(10, 99) >= 0) {
      if (this.eat(",")) this.number(10, 99);
      if (this.eat("}")) this.invalid();
    }
    this.at = before;
    const digit = digitValue(this.source.charCodeAt(this.at + 1));
    const named = (this.unicode || this.source.includes("(?<")) && this.eat("\\k<");
    if (named || (digit > 0 && digit < 10 && this.eat("\\"))) {
      const group = named ? this.names.indexOf(this.until(">")) : this.number(10, 9);
      if (group < 0 || group >= this.groups || this.backward || (this.unicode && this.flags.includes("i")))
        this.error = "this backreference";
      const again = pair(BACKREF, 2 * group + this.flags.includes("i"));
      return this.unicode ? pair(BOUNDARY, 2, again) : again;
    }
    const start = this.at;
    this.needsTables = this.unicode && this.flags.includes("i");
    let ranges = this.eat(".")
      ? complement(this.flags.includes("s") ? newList() : NEWLINES)
      : this.eat("[")
        ? this.characterClass()
        : this.folded(this.character());
    if (this.needsTables && !this.error)
      ranges =
        rangesFromHost(this.source.slice(start, this.at), this.flags) ??
        ((this.error = "Unicode tables in a run-time pattern"), ranges);
    const astral = this.unicode && ranges.some(c => c >= 0xd800);
    const code = ranges.length === 2 && ranges[0] === ranges[1] && !astral ? pair(CHAR, ranges[0]) : runOf(ranges);
    if (astral) code[0] = POINT;
    return this.backward ? pair(STEP, +this.unicode, extend(pair(STEP, +this.unicode), code)) : code;
  }
  term() {
    "use shared";
    const firstGroup = this.groups;
    const starts = text => this.source.startsWith(text, this.at);
    const asserts =
      ["^", "$", "\\b", "\\B", "(?<=", "(?<!"].some(starts) || (this.unicode && ["(?=", "(?!"].some(starts));
    let atom = this.atom();
    const start = this.at;
    let min = 0;
    let max = UNBOUNDED;
    if (this.eat("+")) min = 1;
    else if (this.eat("?")) max = 1;
    else if (!this.eat("*")) {
      min = this.eat("{") ? this.number(10, 99) : -1;
      max = this.eat(",") ? this.number(10, 99) : min;
      if (min < 0 || !this.eat("}")) return ((this.at = start), atom);
      if (max < 0) max = UNBOUNDED;
      if (max < min) this.invalid();
    }
    if (asserts) this.invalid();
    const fork = this.eat("?") ? FORK_LAZY : FORK;
    if (atom.length === 2 && atom[0] === CHAR) atom = runOf(pair(atom[1], atom[1]));
    if (fork === FORK && atom[0] === RUN && atom[1] === atom.length && atom[2] === 1 && atom[3] === 1) {
      atom[2] = min;
      atom[3] = max;
      return atom;
    }
    const optional = max === UNBOUNDED ? 1 : max - min;
    if ((min + optional) * (atom.length + 6) > 100000) return ((this.error = "a pattern this large"), atom);
    const body = newList();
    for (let n = 2 * firstGroup; n < 2 * this.groups; n++) pair(UNSET, n, body);
    extend(body, atom);
    const out = newList();
    for (let n = 0; n < min; n++) extend(out, body);
    const consumes = firstCharacters(pair(MATCH, 0, atom), 0, newList(), new Uint8Array(atom.length));
    const register = consumes ? 0 : --this.scratch;
    const round = consumes ? body : pair(PROGRESS, register, extend(pair(SAVE, register), body));
    for (let n = optional; n > 0; n--)
      extend(pair(fork, n * (round.length + 2) + (max === UNBOUNDED ? 2 : 0), out), round);
    return max === UNBOUNDED ? pair(JUMP, -(round.length + 2), out) : out;
  }
  /** For a pattern that the engine will match, where parsing has stopped halfway. */
  findGroups() {
    "use shared";
    this.groups = 1;
    this.at = this.names.length = 0;
    for (let classes = 0; this.at < this.source.length;) {
      const c = this.source.charAt(this.at++);
      if (c === "\\") this.at++;
      else if (c === "[" && (!classes || this.flags.includes("v"))) classes++;
      else if (classes) classes -= +(c === "]");
      else if (c !== "(") continue;
      else if (!this.eat("?")) this.groups++;
      else if (this.eat("<") && !this.eat("=") && !this.eat("!")) {
        const name = this.until(">");
        if (this.names.includes(name) || name.includes("\\")) this.error = "this group name";
        this.names[this.groups++] = name;
      }
    }
  }
  alternatives() {
    "use shared";
    let first = newList();
    while (!this.error && !"|)".includes(this.source.charAt(this.at)))
      first = this.backward ? extend(this.term(), first) : extend(first, this.term());
    if (!this.eat("|")) return first;
    const rest = this.alternatives();
    return extend(
      pair(JUMP, rest.length + 2, extend(pair(first[0] === CHAR ? PEEK : FORK, first.length + 4), first)),
      rest,
    );
  }
}

class Pattern {
  constructor(source, given) {
    "use shared";
    const flags = [..."dgimsuvy"].filter(flag => given.includes(flag)).join("");
    const compiler = new PatternCompiler(source, flags);
    if (flags.length !== given.length || flags.includes("uv")) compiler.invalid();
    if (flags.includes("v")) compiler.error = "the pattern flag v";
    const body = pair(MATCH, 0, extend(compiler.unicode ? pair(BOUNDARY, 2) : newList(), compiler.alternatives()));
    if (compiler.at < source.length) compiler.invalid();
    if (2 * compiler.groups > compiler.scratch) compiler.error = "a pattern this large";
    if (compiler.error) compiler.findGroups();
    const ranges = newList();
    const needsOne = firstCharacters(body, 0, ranges, new Uint8Array(body.length));
    const first = runOf(ranges);
    first[2] = +needsOne;
    this.code = new Int32Array(extend(extend(extend(extend(newList(), [compiler.groups]), first), body), [0]));
    this.source = source;
    this.flags = flags;
    this.groups = compiler.groups | 0;
    this.names = compiler.names.length ? compiler.names : undefined;
    this.error = compiler.error;
    this.global = flags.includes("g");
    this.unicode = flags.includes("u") || flags.includes("v");
    this.sticky = flags.includes("y");
  }
}
const knownPatterns = new Map();
/** Called by the compiler. */
function knownPattern(source, flags) {
  const key = `${flags}/${source}`;
  try {
    if (!knownPatterns.has(key)) knownPatterns.set(key, new Pattern(new RegExp(source, flags).source, flags));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return knownPatterns.get(key);
}
const recentPatterns = new Map();
function recentPattern(source, flags) {
  "use shared";
  // The source is often the same string each time, and then keeps its hash.
  const known = recentPatterns.get(source) ?? [];
  const recent = known.find(entry => entry.flags === flags)?.pattern;
  if (recent) return recent;
  if (recentPatterns.size === 64) recentPatterns.clear();
  const pattern = new Pattern(source, flags);
  if (__mixed && pattern.error) ask("checking a pattern", source, flags);
  $push(known, { flags, pattern });
  recentPatterns.set(source, known);
  return pattern;
}
const patternFor = (source, flags) => $fold(knownPattern, source, flags) ?? recentPattern(source, flags);

__native(RegExp, function (source, flags) {
  if (__mentions.patternProtocol && $is(source, "object") && !(source instanceof RegExp) && source[Symbol.match])
    $unsupported("an object in place of a pattern");
  if (!(this instanceof RegExp))
    return source instanceof RegExp && flags === undefined ? source : new RegExp(source, flags);
  if (source === INTERNAL) this.$$pattern = flags;
  else if (source instanceof RegExp)
    this.$$pattern = flags === undefined ? source.$$pattern : patternFor(source.source, `${flags}`);
  else this.$$pattern = patternFor((source === undefined ? "" : `${source}`) || "(?:)", `${flags ?? ""}`);
  this.$$lastIndex = 0;
});
const regExpLiteral = pattern => new RegExp(INTERNAL, pattern);
Object.defineProperty(RegExp.prototype, "lastIndex", {
  get() {
    return this.$$lastIndex;
  },
  set(value) {
    this.$$lastIndex = value;
  },
});

const splitsPair = (s, at) => s.codePointAt(at - 1) > 0xffff;
function searchInEngine({ source, flags, error, groups, unicode }, s, from, sticky) {
  "use shared";
  "use rare";
  if (!__mixed) $c_sys_trap(error);

  if (groups > 128) throw new RangeError("Too many capture groups");
  const kept = [...flags].filter(flag => !"dgy".includes(flag)).join("");
  const found = ask(
    "this pattern",
    source,
    kept + (sticky ? "dy" : "dg"),
    s,
    unicode && splitsPair(s, from) ? from + 1 : from,
  );
  if (!found) return -1;
  found.split(",").forEach((position, n) => $c_re_set(n, position | 0));
  return $c_re_capture(0);
}
let latest;
function search(pattern, s, from, sticky) {
  const at = pattern.error ? searchInEngine(pattern, s, from, sticky) : $c_re_search(pattern.code, s, from, +sticky);
  if (__mentions.lastMatch && at >= 0) latest = { captures: addCaptures([], pattern, s, 0), s, at };
  return at;
}
const nativeStatics = Object.getOwnPropertyDescriptors(RegExp);
/** Called by the compiler once initialization has run. */
function keepLastMatch() {
  const read = key => nativeStatics[key].get.call(RegExp);
  const captures = [..."&123456789"].map(n => read("$" + n));
  while (captures.length > 1 && captures.at(-1) !== read("lastParen")) captures.pop();
  latest = { captures, s: read("input"), at: read("leftContext").length };
}
for (const [keys, read] of [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => [`$${n}`, ({ captures }) => captures[n]]),
  ["input $_", ({ s }) => s],
  ["lastMatch $&", ({ captures }) => captures[0]],
  ["lastParen $+", ({ captures }) => captures.slice(1).at(-1)],
  ["leftContext $`", ({ s, at }) => s.slice(0, at)],
  ["rightContext $'", ({ captures, s, at }) => s.slice(at + captures[0].length)],
])
  for (const key of keys.split(" "))
    Object.defineProperty(RegExp, key, {
      get: () => ($runtimeOnly(), __mentions.lastMatch ? ((latest && read(latest)) ?? "") : $unsupported(LAST_MATCH)),
    });
const LAST_MATCH = "reading the last match off RegExp";
function advance(re, s) {
  const pattern = re.$$pattern;
  if (!pattern.global && !pattern.sticky) return search(pattern, s, 0, false) >= 0;
  const from = $max(indexOf(re.$$lastIndex), 0);
  const found = search(pattern, s, pattern.unicode && splitsPair(s, from) ? from - 1 : from, pattern.sticky) >= 0;
  re.$$lastIndex = found ? $c_re_capture(1) : 0;
  return found;
}
const capture = (s, n) =>
  $c_re_capture(2 * n + 1) < 0 ? undefined : $c_str_slice(s, $c_re_capture(2 * n), $c_re_capture(2 * n + 1));
function addCaptures(out, pattern, s, from) {
  $reserve(out, out.length + pattern.groups - from);
  for (let n = from; n < pattern.groups; n++) $push(out, capture(s, n));
  return out;
}
function namedCaptures(names, s) {
  "use shared";
  const groups = Object.create(null);
  names.forEach((name, n) => (groups[name] = capture(s, n) ?? groups[name]));
  return groups;
}
function lastMatch(pattern, s) {
  "use shared";
  const match = addCaptures([], pattern, s, 0);
  match.index = $c_re_capture(0);
  match.input = s;
  match.groups = pattern.names && namedCaptures(pattern.names, s);
  if (!__mentions.indices || !pattern.flags.includes("d")) return match;
  const indices = match.map((text, n) =>
    text === undefined ? text : [$c_re_capture(2 * n), $c_re_capture(2 * n + 1)],
  );
  indices.groups = pattern.names && Object.create(null);
  pattern.names?.forEach((name, n) => (indices.groups[name] ??= indices[n]));
  match.indices = indices;
  return match;
}
function allMatches(pattern, s, from) {
  "use shared";
  const out = [];
  for (; search(pattern, s, from, pattern.sticky) >= 0; from = $max($c_re_capture(1), $c_re_capture(0) + 1))
    $push(out, lastMatch(pattern, s));
  return out;
}
function substitute(template, match, index, s) {
  "use shared";
  let out = "";
  let from = 0;
  for (let i; (i = template.indexOf("$", from)) >= 0;) {
    out += template.slice(from, i);
    const c = template.charAt(i + 1);
    const one = digitValue(template.charCodeAt(i + 1));
    const second = digitValue(template.charCodeAt(i + 2));
    const long = one < 10 && second < 10 && one * 10 + second < match.length;
    const group = long ? one * 10 + second : one < 10 ? one : 0;
    from = i + 2;
    if (c === "&") out += match[0];
    else if (c === "`") out += s.slice(0, index);
    else if (c === "'") out += s.slice(index + match[0].length);
    else if (c === "<" && match.groups && template.includes(">", i)) {
      from = template.indexOf(">", i) + 1;
      out += match.groups[template.slice(i + 2, from - 1)] ?? "";
    } else if (group > 0 && group < match.length) {
      out += match[group] ?? "";
      from += +long;
    } else {
      out += "$";
      if (c !== "$") from--;
    }
  }
  return out + template.slice(from);
}
function plainText(x) {
  if (__mentions.patternProtocol && $is(x, "object")) $unsupported("an object in place of a pattern");
  return `${x}`;
}
function replacementFor(how, pattern, s, start, end) {
  if (typeof how !== "function") return how.includes("$") ? substitute(how, lastMatch(pattern, s), start, s) : how;
  const text = $c_str_slice(s, start, end);
  if (pattern.names) return `${how(...addCaptures([], pattern, s, 0), start, s, namedCaptures(pattern.names, s))}`;
  if (pattern.groups === 1) return `${how(text, start, s)}`;
  if (pattern.groups === 2) return `${how(text, capture(s, 1), start, s)}`;
  if (pattern.groups === 3) return `${how(text, capture(s, 1), capture(s, 2), start, s)}`;
  return `${how(...addCaptures([], pattern, s, 0), start, s)}`;
}
function replaceMatches(s, target, replacement, all) {
  const how = typeof replacement === "function" ? replacement : `${replacement}`;
  let out = "";
  let from = 0;
  if (target instanceof RegExp) {
    const pattern = target.$$pattern;
    if (pattern.global) target.$$lastIndex = 0;
    else if (all) throwTypeError("String.prototype.replaceAll argument must not be a non-global regular expression");
    for (let at = 0; pattern.global ? search(pattern, s, at, pattern.sticky) >= 0 : !at && advance(target, s);) {
      const start = $c_re_capture(0);
      out += $c_str_slice(s, from, start);
      from = $c_re_capture(1);
      out += replacementFor(how, pattern, s, start, from);
      at = $max(from, start + 1);
    }
  } else {
    const text = plainText(target);
    for (let i = 0; i <= s.length && (all || !i) && (i = $c_str_find(s, text, i)) >= 0; i += text.length || 1) {
      out += $c_str_slice(s, from, i);
      out += typeof how === "function" ? `${how(text, i, s)}` : substitute(how, [text], i, s);
      from = i + text.length;
    }
  }
  return out + $c_str_slice(s, from, s.length);
}
const toRegExp = (x, flags) => (x instanceof RegExp ? x : new RegExp(x === undefined ? x : plainText(x), flags));

implement(RegExp.prototype, {
  test(input) {
    return advance(this, `${input}`);
  },
  exec(input) {
    const s = `${input}`;
    return advance(this, s) ? lastMatch(this.$$pattern, s) : null;
  },
  toString() {
    return `/${this.source}/${this.flags}`;
  },
  get source() {
    return this.$$pattern.source;
  },
  get flags() {
    return this.$$pattern.flags;
  },
  get global() {
    return this.$$pattern.global;
  },
  get sticky() {
    return this.$$pattern.sticky;
  },
});
for (const [key, flag] of Object.entries({
  ignoreCase: "i",
  multiline: "m",
  dotAll: "s",
  unicode: "u",
  hasIndices: "d",
})) {
  implement(RegExp.prototype, {
    get [key]() {
      return this.$$pattern.flags.includes(flag);
    },
  });
}
implement(String.prototype, {
  match(target) {
    const re = toRegExp(target);
    if (!re.global) return re.exec(textOf(this));
    const matches = allMatches(re.$$pattern, textOf(this), (re.$$lastIndex = 0));
    return matches.length ? matches.map(match => `${match[0]}`) : null;
  },
  matchAll(target) {
    const re = toRegExp(target, "g");
    if (!re.global) throwTypeError("String.prototype.matchAll argument must not be a non-global regular expression");
    return allMatches(re.$$pattern, textOf(this), indexOf(re.$$lastIndex)).values();
  },
  search(target) {
    const pattern = toRegExp(target).$$pattern;
    return search(pattern, textOf(this), 0, pattern.sticky);
  },
  replace(target, replacement) {
    return replaceMatches(textOf(this), target, replacement, false);
  },
  replaceAll(target, replacement) {
    return replaceMatches(textOf(this), target, replacement, true);
  },
  split(separator, limit) {
    const s = textOf(this);
    const out = [];
    let from = 0;
    if (separator instanceof RegExp) {
      const pattern = separator.$$pattern;
      if (!s && search(pattern, s, 0, false) >= 0) return out;
      for (let i = 0; (i = search(pattern, s, i, false)) >= 0 && i < s.length;) {
        if ($c_re_capture(1) === from) i++;
        else {
          $push(out, $c_str_slice(s, from, i));
          addCaptures(out, pattern, s, 1);
          i = from = $c_re_capture(1);
        }
      }
    } else if (separator !== undefined) {
      const text = plainText(separator);
      if (!s && !text) return out;
      for (let i; (i = text ? $c_str_find(s, text, from) : from + 1) >= 0 && i < s.length; from = i + text.length)
        $push(out, $c_str_slice(s, from, i));
    }
    $push(out, $c_str_slice(s, from, s.length));
    if (limit !== undefined) $truncate(out, limit >>> 0);
    return out;
  },
});
