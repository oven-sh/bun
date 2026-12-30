// Compiles patterns for the matcher in text.h. Literals are compiled during the build.
//
// An instruction is an opcode and one operand, and jumps are relative. Two are longer:
//   RUN size min max bitmap×8 (lo hi)*     greedy repetition of a set
//   LOOK size expected body MATCH
// POINT is a RUN of one code point. A lookbehind matches each character between two STEPs, which move back by one.
// PEEK is a FORK in front of a CHAR, which it tests before it pushes anything.
// A JUMP back, a long RUN and going back to a choice spend the budget of a search. A TICK only spends it, for one round, or early in a search for as many as its operand.
// Yarr takes over when that is gone, so such a program has its source behind the last MATCH. See `re_hand_over`.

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
  TICK,
] = Array(18).keys();
/** Only this very number. A text may be longer, and so may a bound. */
const UNBOUNDED = 536870912;
function needPieces(s, separator) {
  "use shared";
  "use rare";
  let count = separator ? 1 : s.length;
  for (let at = 0; count <= 2 ** 29 && separator && (at = s.indexOf(separator, at)) >= 0; at += separator.length)
    count++;
  needList(count);
}
/** A repetition with a higher bound is paid for like one without any. */
const FREE_ROUNDS = 64;
/** Repetitions and lookbehinds are compiled by copying, up to so many words. */
const MOST_COPIED = 16777216;
/** The engine refuses most sources that are longer. Compiling one first could fill the heap. */
const MAY_BE_TOO_LARGE = 1048576;
const [REGISTERS, FOLDS_POINTS] = [4096, 8192];
const DIGITS = [48, 57];
const WORD = [48, 57, 65, 90, 95, 95, 97, 122];
const NEWLINES = [10, 10, 13, 13, 0x2028, 0x2029];
// prettier-ignore
const SPACES = [9, 13, 32, 32, 160, 160, 0x1680, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f, 0x202f, 0x205f, 0x205f, 0x3000, 0x3000, 0xfeff, 0xfeff];

function newList() {
  "use shared";
  return [];
}
/** The runtime trusts instructions, so they are put together without the methods of arrays, which a program may change. */
const addTo = (list, item) => void list.push(item);
__native(addTo, (list, item) => {
  "use generic";
  if ($is(list, "array")) $push(list, item);
});
function int32sOf(list) {
  const code = new Int32Array(list.length);
  for (let i = 0; i < list.length; i++) code[i] = list[i] | 0;
  return code;
}
function extendByPart(list, items, from, to) {
  "use shared";
  for (let i = from | 0; i < to; i++) addTo(list, items[i] | 0);
  return list;
}
const extend = (list, items) => extendByPart(list, items, 0, items.length | 0);
function pair(a, b, list) {
  "use shared";
  const out = list ?? newList();
  return (addTo(out, a | 0), addTo(out, b | 0), out);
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
const knownRanges = new Map();
let alphabets;
function alphabetOf(from, to) {
  let text = "";
  for (let codes = [], c = from; c < to; codes.length = 0) {
    while (c < to && codes.length < 1024) codes.push(c++);
    text += String.fromCodePoint(...codes);
  }
  // No property tells the characters of an empty or a private plane apart, save its last two.
  return { from, to, text, isUniform: to - from > 2 && /^(\p{Cn}+|\p{Co}+)$/u.test(text) };
}
/** The characters that one atom matches, for the atoms that need Unicode tables. Only the build has those. */
function rangesFromHost(atom, flags) {
  const re = new RegExp(atom + "+", flags.replace(/[^iuvs]/g, "") + "g");
  if (knownRanges.has(String(re))) return [...knownRanges.get(String(re))];
  const ranges = [];
  const add = (first, last) =>
    ranges.at(-1) === first - 1 ? (ranges[ranges.length - 1] = last) : ranges.push(first, last);
  if (!alphabets) {
    // In one text, the last leading surrogate would pair with the first trailing one.
    alphabets = [alphabetOf(0, 0xdc00), alphabetOf(0xdc00, 0x10000)];
    for (let end = 0x20000; end <= 0x110000; end += 0x10000)
      alphabets.push(alphabetOf(end - 0x10000, end - 2), alphabetOf(end - 2, end));
  }
  const spellsAstral = /\\u(\{\w{5}|d[89ab])|[\ud800-\udbff]/i.test(atom);
  for (const { from, to, text, isUniform } of /[uv]/.test(flags) ? alphabets : alphabets.slice(0, 2))
    if (!isUniform || spellsAstral)
      for (const run of text.match(re) ?? [])
        add(run.codePointAt(0), run.codePointAt(0) + run.length / (from > 0xffff ? 2 : 1) - 1);
    else if (text.slice(0, 2).match(re)) add(from, to - 1);
  return (knownRanges.set(String(re), [...ranges]), ranges);
}
__native(rangesFromHost, () => undefined);

/** A pattern that is made at run time can have the properties that the program spells. */
const rangesOfProperty = name => undefined;
__native(rangesOfProperty, name => {
  const all = $fold(spelledProperties);
  if (all) for (let i = 0; i < all.length; i++) if ($at(all, i).name === name) return $at(all, i).ranges;
});
let properties;
function spelledProperties() {
  if (properties || !__properties().length) return properties;
  properties = [];
  for (const name of __properties())
    try {
      properties.push({ name, ranges: new Int32Array(rangesFromHost(`\\p{${name}}`, "u")) });
    } catch {}
  return properties;
}

/** Each character that has other cases with each of those, in order. */
const casePairs = unicode => (knownPairs[+unicode] ??= new Int32Array(__casePairs(unicode)));
const knownPairs = [];
__native(casePairs, unicode => (unicode ? $fold(casePairs, true) : $fold(casePairs, false)));
function runOf(ranges) {
  "use shared";
  let isSorted = true;
  for (let i = 2; i < ranges.length; i += 2) isSorted &&= ranges[i] > ranges[i - 1] + 1;
  const sorted = isSorted ? ranges : complement(complement(ranges));
  const code = extend(newList(), [RUN, 12 + sorted.length, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  for (let i = 0; i < sorted.length; i += 2)
    for (let c = sorted[i] | 0, last = Math.min(sorted[i + 1] | 0, 255); c <= last; c = (c | 31) + 1)
      code[4 + (c >> 5)] |= (-1 << c) & (-1 >>> (31 - (Math.min(last, c | 31) & 31)));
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
    if (op === POINT) return !!pair(0xd800, 0xdbff, extendByPart(out, code, pc + 12, pc + operand));
    if (op === CHAR) pair(operand, operand, out);
    if (op === RUN) extendByPart(out, code, pc + 12, pc + operand);
    if (op === CHAR || (op === RUN && code[pc + 2])) break;
    if ((op === FORK || op === FORK_LAZY || op === PEEK) && !firstCharacters(code, (pc + operand) | 0, out, seen))
      return false;
    pc = (pc + (op === RUN || op === JUMP || op === LOOK ? operand : 2)) | 0;
  }
  return true;
}

/** Whether copies of it could share a text among them in too many ways to try. */
function hasManyWays(code, copies) {
  "use shared";
  for (let pc = 0, choices = 0; pc < code.length;) {
    const op = code[pc];
    const others = op === RUN ? code[pc + 3] - code[pc + 2] : +(op === JUMP);
    if (others && (copies > 16 || (copies > 4 && others > 8) || (++choices > 2 && choices * copies > 15))) return true;
    pc = (pc + (op === RUN || op === POINT || op === LOOK ? code[pc + 1] : 2)) | 0;
  }
  return false;
}

function withoutEscapes(name) {
  "use shared";
  "use rare";
  for (let at; (at = name.indexOf("\\u")) >= 0;) {
    const isLong = name[at + 2] === "{";
    const end = isLong ? name.indexOf("}", at) + 1 : at + 6;
    const code = parseInt(name.slice(at + 2 + isLong, end), 16);
    if (!(code >= 0 && code <= 0x10ffff)) break;
    name = name.slice(0, at) + String.fromCodePoint(code) + name.slice(end);
  }
  return name;
}
function newLists() {
  "use shared";
  return [];
}
/** The first character of an alternative, or the complement of the capital if it takes both cases of a letter. */
function headOf(code) {
  "use shared";
  const isLetter =
    code[0] === RUN &&
    code[1] === 16 &&
    code[2] === 1 &&
    code[3] === 1 &&
    code[12] === code[13] &&
    code[14] === code[15] &&
    code[14] === code[12] + 32 &&
    digitValue(code[12]) < 36 &&
    code[12] >> 5 === 2;
  return code[0] === CHAR ? code[1] | 0 : isLetter ? ~code[12] : UNBOUNDED;
}
/** Long lists of words become a tree. Alternatives that start differently may trade places. */
function factored(all, depth) {
  "use shared";
  const [out, heads, groups] = [newLists(), newList(), []];
  let from = 0;
  for (const code of all) {
    const head = headOf(code);
    let at = head === UNBOUNDED ? -1 : heads.indexOf(head, from);
    if (at < 0) {
      const overlaps =
        head < 0
          ? heads.includes(~head, from) || heads.includes(~head + 32, from)
          : heads.includes(~(head & ~32), from);
      if (head === UNBOUNDED || overlaps) from = heads.length;
      at = heads.length;
      (addTo(heads, head), addTo(groups, newLists()));
    }
    addTo(groups[at], code);
  }
  for (const group of groups) {
    const [first] = group;
    const [size, rests] = [first[0] === CHAR ? 2 : 16, newLists()];
    if (group.length > 1) for (const code of group) addTo(rests, extendByPart(newList(), code, size, code.length));
    addTo(out, rests.length ? extend(extendByPart(newList(), first, 0, size), eitherOf(rests, depth + 1)) : first);
  }
  return out;
}
function eitherOf(given, depth) {
  "use shared";
  const all = given.length > 12 && depth < 20 ? factored(given, depth) : given;
  const last = all[all.length - 1] ?? newList();
  if (all.length < 2) return last;
  const [out, jumps] = [newList(), newList()];
  for (let n = 0; n < all.length - 1; n++) {
    const next = all[n] ?? last;
    addTo(jumps, extend(pair(next[0] === CHAR ? PEEK : FORK, next.length + 4, out), next).length);
    pair(JUMP, 0, out);
  }
  for (const at of jumps) out[at + 1] = out.length + last.length - at;
  return extend(out, last);
}

class PatternCompiler {
  constructor(source, flags) {
    "use shared";
    this.source = source;
    this.flags = flags;
    this.at = this.depth = this.copied = 0;
    this.isLimited = false;
    // Whether Yarr keeps something for each round of a loop. It does not for a set, or for a group that ends a pattern without captures.
    this.stacksRounds = false;
    // In how many ways at most the latest part can match.
    this.ways = 1;
    this.groups = 1;
    this.scratch = source.length < 256 ? 256 : REGISTERS;
    this.error = "";
    this.unicode = flags.includes("u") || flags.includes("v");
    this.backward = false;
    this.needsTables = false;
    this.names = [];
  }
  /** Or -1. */
  groupNamed(name) {
    "use shared";
    for (let n = 0; n < this.names.length; n++) if (this.names[n] === name) return n;
    return -1;
  }
  eat(text) {
    "use shared";
    if (this.source.charCodeAt(this.at) !== text.charCodeAt(0)) return false;
    return this.source.startsWith(text, this.at) && (this.at += text.length) > 0;
  }
  invalid() {
    "use shared";
    const problem = this.error ? "" : problemOfPattern(this.source, this.flags);
    if (problem) throw new SyntaxError(problem);
    // The engine takes more than the specification does.
    this.error ||= "this syntax in a pattern";
  }
  number(radix, limit) {
    "use shared";
    let value = -1;
    for (let n = 0; n < limit && digitValue(this.source.charCodeAt(this.at)) < radix; n++)
      value = Math.min(Math.max(value, 0) * radix + digitValue(this.source.charCodeAt(this.at++)), 2 ** 31 - 1) | 0;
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
      if (c === 87 && this.unicode) return complement(this.folded(extend(newList(), WORD)));
      if (set) return c & 32 ? extend(newList(), set) : complement(set);
      const start = this.at;
      if (this.unicode && "pPu".includes(letter) && this.eat("{")) {
        if (letter === "u") c = this.number(16, 99);
        const name = this.until("}");
        if (!name !== (letter === "u")) this.invalid();
        const ranges = name && !this.flags.includes("i") && rangesOfProperty(name);
        // One character comes twice, so that it cannot end a range.
        if (ranges)
          return letter === "p"
            ? extend(extend(newList(), ranges), ranges.length === 2 ? ranges : [])
            : complement(ranges);
        if (name) this.needsTables = true;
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
      else if (digitValue(c) < 8) (this.at--, (c = this.number(8, c < 52 ? 3 : 2)));
      else if (letter === "c" && (digitValue(this.source.charCodeAt(this.at) | 0) - 10) >>> 0 < 26)
        c = this.source.charCodeAt(this.at++) & 31;
      else if (letter === "c" || digitValue(c) < 10) this.error = "control and octal escapes in a pattern";
      else if (letter === "k" && this.source.includes("(?<")) this.error = "this backreference";
      else if (this.unicode && !"^$\\.*+?()[]{}|/-".includes(letter)) this.invalid();
    }
    if (c < 0 || c > 0x10ffff) this.invalid();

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
    const pairs = casePairs(this.unicode);
    for (let i = 0, n = ranges.length; i < n; i += 2) {
      const from = ranges[i] | 0;
      const to = ranges[i + 1] | 0;
      let at = 0;
      for (let step = 4096; step >= 2; step >>= 1) if (pairs[at + step - 2] < from) at += step;
      for (; pairs[at] <= to; at += 2) {
        const c = pairs[at + 1] | 0;
        if (c >= from && c <= to) continue;
        ranges.length > n && ranges[ranges.length - 1] === c - 1 ? (ranges[ranges.length - 1] = c) : pair(c, c, ranges);
      }
    }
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
        if (from[0] !== from[1] || to[0] !== to[1] || from.length !== 2 || to.length !== 2)
          this.unicode ? this.invalid() : pair(45, 45, extend(extend(ranges, from), to));
        else from[0] > to[0] ? this.invalid() : pair(from[0], to[0], ranges);
      }
    }
    return negated ? complement(this.folded(ranges)) : this.folded(ranges);
  }
  /** Only finds its end. The build asks the engine what it matches. */
  classOfSets() {
    "use shared";
    for (let depth = 1; depth && this.at < this.source.length;) {
      const c = this.source.charAt(this.at++);
      c === "\\" ? this.at++ : (depth += +(c === "[") - +(c === "]"));
    }
    this.needsTables = true;
    return newList();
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
      if (this.groupNamed(name) >= 0) this.error = "duplicate group names";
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
    if (++this.depth > 200) this.error = "a pattern this large";
    const body = this.alternatives(behind >= 0);
    this.depth--;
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
    if (this.eat("\\b") || this.eat("\\B"))
      return pair(BOUNDARY, +(this.source[this.at - 1] === "b") | (this.unicode && this.flags.includes("i") ? 4 : 0));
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
    const named =
      this.source[this.at + 1] === "k" &&
      this.source[this.at] === "\\" &&
      (this.unicode || this.source.includes("(?<")) &&
      this.eat("\\k<");
    if (named || (digit > 0 && digit < 10 && this.eat("\\"))) {
      const group = named ? this.groupNamed(this.until(">")) : this.number(10, 9);
      if (group < 0 || group >= this.groups || this.backward) this.error = "this backreference";
      const again = pair(BACKREF, 2 * group + (!this.flags.includes("i") ? 0 : this.unicode ? FOLDS_POINTS : 1));
      return this.unicode ? pair(BOUNDARY, 2, again) : again;
    }
    const start = this.at;
    this.needsTables = false;
    let ranges =
      this.flags.includes("v") && this.eat("[")
        ? this.classOfSets()
        : this.eat(".")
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
  /** Nothing depends on how far back the first term of a lookbehind goes. */
  term(mayEndLook) {
    "use shared";
    const firstGroup = this.groups;
    const starts = text => this.source.startsWith(text, this.at);
    const asserts =
      ["^", "$", "\\b", "\\B", "(?<=", "(?<!"].some(starts) || (this.unicode && ["(?=", "(?!"].some(starts));
    const isGroup = starts("(");
    this.ways = 1;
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
      if (max === UNBOUNDED) this.error = "a pattern this large";
      if (max < 0 || max === 2 ** 31 - 1) max = UNBOUNDED;
      if (max < min || min >= UNBOUNDED) this.invalid();
    }
    if (asserts) this.invalid();
    const fork = this.eat("?") ? FORK_LAZY : FORK;
    if (mayEndLook && firstGroup === this.groups) max = min;
    if (max > FREE_ROUNDS || max - min > 16) this.isLimited = true;
    else this.ways = this.ways ** max * (max - min + 1);
    if (atom.length === 2 && atom[0] === CHAR) atom = runOf(pair(atom[1], atom[1]));
    if (fork === FORK && atom[0] === RUN && atom[1] === atom.length && atom[2] === 1 && atom[3] === 1) {
      atom[2] = min;
      atom[3] = max;
      return min > FREE_ROUNDS ? pair(TICK, min >> 2, atom) : atom;
    }
    if (max > UNBOUNDED) max = UNBOUNDED;
    if (isGroup && max === UNBOUNDED && (this.at < this.source.length || this.groups > 1 || min > 1))
      this.stacksRounds = true;
    const optional = max === UNBOUNDED ? 1 : max - min;
    const size = (min + optional) * (atom.length + 6);
    if (size > 100000 || (this.copied += size | 0) > MOST_COPIED) return ((this.error = "a pattern this large"), atom);
    const body = newList();
    for (let n = 2 * firstGroup; n < 2 * this.groups; n++) pair(UNSET, n, body);
    extend(body, atom);
    if (min + optional > 2 && hasManyWays(atom, min + optional)) (pair(TICK, 0, body), (this.isLimited = true));
    const out = newList();
    for (let n = 0; n < min; n++) extend(out, body);
    if (min > FREE_ROUNDS) pair(TICK, min >> 2, out);
    const consumes = firstCharacters(pair(MATCH, 0, atom), 0, newList(), new Uint8Array(atom.length));
    const register = consumes ? 0 : --this.scratch;
    const round = consumes ? body : pair(PROGRESS, register, extend(pair(SAVE, register), body));
    const tickSize = optional > 16 ? 2 : 0;
    for (let n = optional; n > 0; n--) {
      extend(pair(fork, n * (round.length + 2) + (n >> 4) * tickSize + (max === UNBOUNDED ? 2 : 0), out), round);
      if (tickSize && !(n & 15)) pair(TICK, 16, out);
    }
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
        if (this.groupNamed(name) >= 0 || name.includes("\\")) this.error = "this group name";
        this.names[this.groups++] = withoutEscapes(name);
      }
    }
  }
  alternatives(isLookbehind) {
    "use shared";
    const all = newLists();
    let sum = 0;
    do {
      let [next, count, ways] = [newList(), 0, 1];
      while (!this.error && !"|)".includes(this.source.charAt(this.at)))
        if (this.backward && (this.copied += next.length | 0) > MOST_COPIED) this.error = "a pattern this large";
        else if (this.backward) ((next = extend(this.term(isLookbehind && !next.length), next)), (ways *= this.ways));
        else if (!this.letter(next)) {
          const term = this.term(false);
          ways *= this.ways;
          // So many of these in a row are as bad as a loop.
          if (++count > 16 && !(count & 3) && hasManyWays(term, count)) (pair(TICK, 0, next), (this.isLimited = true));
          extend(next, term);
        }
      addTo(all, next);
      sum += ways;
    } while (this.eat("|"));
    if ((this.ways = sum) > FREE_ROUNDS + this.source.length) this.isLimited = true;
    return eitherOf(all, 0);
  }
  /** The most common term: a letter or a digit that is not repeated. */
  letter(out) {
    "use shared";
    const [c, after] = [this.source.charCodeAt(this.at) | 0, this.source.charCodeAt(this.at + 1)];
    if (digitValue(c) > 35 || after === 42 || after === 43 || after === 63 || after === 123) return false;
    if (c < 65 || !this.flags.includes("i")) pair(CHAR, c, out);
    else if (this.unicode) return false;
    else extend(out, runOf(pair(c | 32, c | 32, pair(c & ~32, c & ~32))));
    return ++this.at > 0;
  }
}

class Pattern {
  /** The linker of parts has the rest already, so the pages of a code that never runs are not read. */
  constructor(anySource, anyFlags, code, names, groups, matcher) {
    "use shared";
    // See hasFlag.
    const [source, given] = [`${anySource}`, `${anyFlags}`];
    const flags = code ? given : [..."dgimsuvy"].filter(flag => given.includes(flag)).join("");
    const compiler = code ? undefined : new PatternCompiler(source, flags);
    this.code = compiler ? instructionsOf(compiler, given) : code;
    this.source = source;
    this.escaped = undefined;
    this.flags = flags;
    this.groups = (groups || this.code[0]) | 0;
    this.matcher = matcher | 0;
    this.names = compiler?.names.length ? compiler.names : names;
    this.error = compiler ? compiler.error : "";
    this.global = flags.includes("g");
    this.unicode = flags.includes("u") || flags.includes("v");
    this.sticky = flags.includes("y");
  }
}
function instructionsOf(compiler, given) {
  "use shared";
  const { source, flags } = compiler;
  if (flags.length !== given.length || flags.includes("uv")) throw new SyntaxError(problemOfPattern(source, given));
  if (flags.includes("v") && ["\\q", "RGI_", "Basic_Emoji", "_Sequence"].some(text => source.includes(text)))
    compiler.error = "a set of strings in a pattern";
  const body = pair(MATCH, 0, extend(compiler.unicode ? pair(BOUNDARY, 2) : newList(), compiler.alternatives(false)));
  if (compiler.at < source.length) compiler.invalid();
  if (2 * compiler.groups > compiler.scratch) compiler.error = "a pattern this large";
  if (compiler.error) compiler.findGroups();
  const ranges = newList();
  const needsOne = firstCharacters(body, 0, ranges, new Uint8Array(body.length));
  const first = runOf(ranges);
  first[2] = +needsOne;
  const length = compiler.isLimited ? source.length : 0;
  const code = new Int32Array(2 + first.length + body.length + (length && (length + 5) >> 1));
  let at = 0;
  code[at++] = compiler.groups | 0;
  for (let i = 0; i < first.length; i++) code[at++] = first[i] | 0;
  for (let i = 0; i < body.length; i++) code[at++] = body[i] | 0;
  if (!length) return code;
  for (let i = 0; i < length; i += 2) code[at++] = source.charCodeAt(i) | (source.charCodeAt(i + 1) << 16);
  code[at++] = length;
  code[at] = +compiler.stacksRounds << 26;
  for (let i = 0; i < flags.length; i++) code[at] |= 1 << (flags.charCodeAt(i) - 97);
  return code;
}
// It may be dynamic, and a setter up there would get its code.
if (__open) Object.setPrototypeOf(Pattern.prototype, null);
const problemOfPattern = (source, flags) => "";
__native(problemOfPattern, (source, flags) => $c_re_problem(source, flags));
function checkPattern(source, flags) {
  if (!$c_re_is_valid(source, flags)) throw new SyntaxError($c_re_problem(source, flags));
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
function newPattern(source, flags) {
  if (source.length > MAY_BE_TOO_LARGE) checkPattern(source, flags);
  const pattern = new Pattern(source, flags);
  $c_re_adopt(pattern.code);
  if (pattern.error) checkPattern(source, flags);
  return pattern;
}
/** Takes any pattern, which native code needs as a sample. A new one may be found from then on. */
function livePattern(sample, source, flags, isNew) {
  const list = [];
  ($push(list, sample), $c_re_share(list, source, flags, +isNew));
  // The first test also gives patterns an identity. Without one, the list would have a copy of their fields.
  for (const other of list) if (other !== sample && other.source === source && other.flags === flags) return other;
}
/** Only set once there have been too many for the recent ones. */
let latestPattern;
/** One that has dropped out of the recent ones may still be in use. */
function sharedPattern(source, flags) {
  const live = latestPattern && livePattern(latestPattern, source, flags, false);
  if (live) return live;
  const pattern = newPattern(source, flags);
  if (latestPattern || recentPatterns.size === 255) latestPattern = pattern;
  else if (!$c_re_shares()) return pattern;
  return livePattern(pattern, pattern.source, pattern.flags, true) ?? pattern;
}
const recentPatterns = new Map();
function recentPattern(source, flags) {
  "use shared";
  // The source is often the same string each time, and then keeps its hash.
  const known = recentPatterns.get(source) ?? [];
  for (const entry of known) if (entry.flags === flags) return entry.pattern;
  if (recentPatterns.size === 256) recentPatterns.clear();
  source = $c_str_excerpt(source, 0, source.length);
  const pattern = sharedPattern(source, flags);
  $push(known, { flags, pattern });
  recentPatterns.set(source, known);
  return pattern;
}
const patternFor = (source, flags) => $fold(knownPattern, source, flags) ?? recentPattern(source, flags);
const patternOfText = (source, flags) =>
  patternFor((source === undefined ? "" : `${source}`) || "(?:)", flags === undefined ? "" : `${flags}`);
// open/patterns.js has the protocol.
const followsProtocol = () => false;
const stepsByProtocol = steps => false;
const isRegExp = x => x instanceof RegExp || (__mentions.patternProtocol && $is(x, "object") && !!x[Symbol.match]);
const setLastIndex = (re, n) => (re.$$lastIndex = n);
const storeLastIndex = (re, n) => void (re.$$lastIndex = n);

__native(RegExp, function (source, flags) {
  "use no receiver";
  if (followsProtocol() && $is(source, "object") && source !== INTERNAL)
    return patternByProtocol($any(this), $any(source), $any(flags));
  if (!__open && !(source instanceof RegExp) && isRegExp(source)) $unsupported("an object in place of a pattern");
  if (!(__open ? $is(this, "object") : this instanceof RegExp))
    return source instanceof RegExp && flags === undefined ? source : new RegExp(source, flags);
  if (source === INTERNAL) this.$$pattern = flags;
  else if (source instanceof RegExp)
    this.$$pattern = flags === undefined ? source.$$pattern : patternFor(source.$$pattern.source, `${flags}`);
  else this.$$pattern = patternOfText(source, flags);
  startPattern(this);
});
const startPattern = re => void (re.$$lastIndex = 0);
const regExpLiteral = pattern => new RegExp(INTERNAL, pattern);
Object.defineProperty(RegExp.prototype, "lastIndex", {
  get() {
    return this.$$lastIndex;
  },
  set(value) {
    storeLastIndex(this, value);
  },
});

const splitsPair = (s, at) => s.codePointAt(at - 1) > 0xffff;
function searchInEngine({ source, flags, error, groups, unicode }, s, from, sticky) {
  "use shared";
  "use rare";
  if (!__mixed) $c_sys_trap(error);

  if (groups > 2048) throw new RangeError("Too many capture groups");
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
/** The programs that Yarr has made of what the compiler above does not take. An empty one is left to the engine. */
const foreignPrograms = new Map();
const EMOJI = "\\p{RGI_Emoji}";
/** The same, the longest first. Yarr tries each of thousands of sequences, so it only gets to those whose kind is there. */
const EMOJI_BY_KIND =
  "(?:(?![\\0-~](?!\\ufe0f))(?=\\p{Emoji})(?:[#*0-9]\\ufe0f\\u20e3|" +
  "(?=[^][\\ufe0f\\p{Emoji_Modifier}]?\\u200d)\\p{RGI_Emoji_ZWJ_Sequence}|" +
  "(?=[^]\\p{Emoji_Modifier})\\p{RGI_Emoji_Modifier_Sequence}|" +
  "(?=\\p{RI})\\p{RGI_Emoji_Flag_Sequence}|\\p{RGI_Emoji_Tag_Sequence}|" +
  "[\\p{Emoji_Presentation}--\\p{RI}]|[^\\0-~\\p{Emoji_Presentation}]\\ufe0f))";
const EMOJI_START = "(?![\\0-~](?!\\ufe0f))\\p{Emoji}";
/** In parts a pattern is dynamic. Without a type, its texts would have the methods that the program has given to strings. */
const hasFlag = (pattern, flag) => textOnly(pattern.flags).includes(flag);
function sourceForYarr(pattern) {
  const source = textOnly(pattern.source);
  if (!hasFlag(pattern, "v") || !source.includes(EMOJI)) return source;
  // "behind" counts the open groups from a lookbehind on.
  let [out, from, depth, start, behind] = ["", 0, 0, 0, 0];
  for (let at = 0; at < source.length; at += source[at] === "\\" ? 2 : 1) {
    const c = source[at];
    if (c === "[" && !depth++) start = at;
    if (c === "]") depth--;
    if (c === "(" && (behind || source.startsWith("(?<=", at) || source.startsWith("(?<!", at))) behind++;
    if (c === ")" && behind) behind--;
    if (depth || behind) continue;
    if (source.startsWith(EMOJI, at)) ((out += source.slice(from, at) + EMOJI_BY_KIND), (from = at + EMOJI.length));
    const set = c === "]" ? source.slice(start, at + 1) : "";
    const place = set.indexOf(EMOJI);
    if (place < 0) continue;
    // Where no emoji starts, the class does without them.
    const others = set.slice(0, place) + "[]" + set.slice(place + EMOJI.length);
    out += source.slice(from, start) + "(?:(?=" + EMOJI_START + ")" + set + "|(?!" + EMOJI_START + ")" + others + ")";
    from = at + 1;
  }
  return out + source.slice(from);
}
function searchInYarr(pattern, s, from, sticky) {
  "use shared";
  "use rare";
  let code = foreignPrograms.get(pattern.code);
  if (!code) {
    const source = sourceForYarr(pattern);
    code = new Int32Array(7 + (source.length >> 1));
    if (!$c_re_compile(code, source, pattern.flags)) code = NO_TABLE;
    if (foreignPrograms.size === 512) foreignPrograms.clear();
    foreignPrograms.set(pattern.code, code);
  }
  return code.length ? $c_re_search(code, s, from, +sticky) : searchInEngine(pattern, s, from, sticky);
}
const searchSlowly = searchInYarr;
let latest;
const keepMatch = (pattern, s, at) => void (latest = { captures: addCaptures([], pattern, s, 0), s, at });
const latestMatch = () => latest;
const forgetMatch = () => void (latest = undefined);
/** An assignment to `RegExp.input` moves the match here, so the next one need not undo it. */
let earlierMatch;
let givenInput = "";
function search(pattern, s, from, sticky) {
  // That one keeps its match by itself.
  if (__inParts && pattern.error) return searchSlowly(pattern, s, from, sticky);
  const at =
    !__inParts && pattern.error ? searchSlowly(pattern, s, from, sticky) : $c_re_search(pattern.code, s, from, +sticky);
  if (__mentions.lastMatch && at >= 0) keepMatch(pattern, s, at);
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
  for (const key of keys.split(" ")) {
    const refusal = `RegExp.${keys[0] === "$" ? "$N getters" : keys.split(" ")[0] + " getter"} require RegExp constructor as |this|`;
    const isInput = keys === "input $_";
    Object.defineProperty(RegExp, key, {
      get() {
        $runtimeOnly();
        if (this !== RegExp) throwTypeError(refusal);
        if (!__mentions.lastMatch) return $unsupported(LAST_MATCH);
        const match = latestMatch() ?? (isInput ? undefined : earlierMatch);
        return match ? (read(match) ?? "") : isInput ? givenInput : "";
      },
    });
  }
for (const key of ["input", "$_"])
  Object.defineProperty(RegExp, key, {
    set(value) {
      $runtimeOnly();
      if (this !== RegExp) throwTypeError("RegExp.input setters require RegExp constructor as |this|");
      givenInput = `${value}`;
      earlierMatch = latestMatch() ?? earlierMatch;
      forgetMatch();
    },
  });
for (const key of ["multiline", "$*"]) Object.defineProperty(RegExp, key, { get: () => false });
const LAST_MATCH = "reading the last match off RegExp";
function advance(re, s) {
  // Converting it may compile the pattern again.
  const given = re.$$lastIndex;
  const index = typeof given === "number" ? given : +given;
  const pattern = re.$$pattern;
  if (!pattern.global && !pattern.sticky) return search(pattern, s, 0, false) >= 0;
  const from = $max(indexOf(index), 0);
  const found = search(pattern, s, pattern.unicode && splitsPair(s, from) ? from - 1 : from, pattern.sticky) >= 0;
  setLastIndex(re, found ? $c_re_capture(1) : 0);
  return found;
}
const capture = (s, n) =>
  $c_re_capture(2 * n + 1) < 0 ? undefined : $c_str_slice(s, $c_re_capture(2 * n), $c_re_capture(2 * n + 1));
function addCaptures(out, pattern, s, from) {
  $reserve(out, out.length + pattern.groups - from);
  for (let n = from; n < pattern.groups; n++) $push(out, capture(s, n));
  return out;
}
function forEachName(names, f) {
  for (let n = 0; n < names.length; n++) if ($hasOwn(names, n)) f(textOnly(names[n]), n);
}
function namedCaptures(names, s) {
  "use shared";
  const groups = Object.create(null);
  forEachName(names, (name, n) => (groups[name] = capture(s, n) ?? groups[name]));
  return groups;
}
function startMatch(pattern, s) {
  "use shared";
  "use expected lengths";
  return ($c_expect_length(pattern.groups), [capture(s, 0)]);
}
function lastMatch(pattern, s) {
  "use shared";
  // Many may be kept, and a closed program gives less room to a list that starts with an element.
  const match = __open ? addCaptures([], pattern, s, 0) : addCaptures(startMatch(pattern, s), pattern, s, 1);
  $define(match, "index", $c_re_capture(0));
  $define(match, "input", s);
  $define(match, "groups", pattern.names && namedCaptures(pattern.names, s));
  if (!__open) $c_reflect_trim(match);
  if (!__mentions.indices || !hasFlag(pattern, "d")) return match;
  const indices = [];
  for (let n = 0; n < match.length; n++)
    $push(indices, $c_re_capture(2 * n + 1) < 0 ? undefined : [$c_re_capture(2 * n), $c_re_capture(2 * n + 1)]);
  $define(indices, "groups", pattern.names && Object.create(null));
  if (pattern.names) forEachName(pattern.names, (name, n) => (indices.groups[name] ??= indices[n]));
  $define(match, "indices", indices);
  return match;
}
/** Where the next search starts. */
function behindMatch(pattern, s) {
  const end = $c_re_capture(1);
  return end > $c_re_capture(0) ? end : end + 1 + +(pattern.unicode && pattern.sticky && splitsPair(s, end + 1));
}

class MatchSteps extends Steps {
  constructor(pattern, s, from) {
    super();
    this.$$searched = pattern;
    this.$$subject = s;
    this.$$from = from;
  }
  $$step() {
    if (stepsByProtocol(this)) return stepByProtocol(this);
    const pattern = this.$$searched;
    const found = search(pattern, this.$$subject, this.$$from >>> 0, pattern.sticky) >= 0;
    this.$$from = found ? behindMatch(pattern, this.$$subject) : BEHIND_ALL_MATCHES;
    return found;
  }
  /** Nothing has searched since the step. */
  $$current() {
    return stepsByProtocol(this) ? this.$$result : lastMatch(this.$$searched, this.$$subject);
  }
}
tagged(MatchSteps, "RegExp String Iterator");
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
      const named = match.groups[template.slice(i + 2, from - 1)];
      if (named !== undefined) out += `${named}`;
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
const hasDollar = text => text.includes("$");
const isTemplate = text => $fold(hasDollar, text) ?? $c_str_find(text, "$", 0) >= 0;

function replacementFor(how, pattern, s, start, end) {
  if (typeof how !== "function")
    return (
      (pattern.names ? undefined : $c_re_expand(how, s, pattern.groups)) ??
      substitute(how, lastMatch(pattern, s), start, s)
    );
  const text = $c_str_slice(s, start, end);
  if (pattern.names) return `${how(...addCaptures([], pattern, s, 0), start, s, namedCaptures(pattern.names, s))}`;
  if (pattern.groups === 1) return `${how(text, start, s)}`;
  if (pattern.groups === 2) return `${how(text, capture(s, 1), start, s)}`;
  if (pattern.groups === 3) return `${how(text, capture(s, 1), capture(s, 2), start, s)}`;
  if (pattern.groups === 4) return `${how(text, capture(s, 1), capture(s, 2), capture(s, 3), start, s)}`;
  return `${how(...addCaptures([], pattern, s, 0), start, s)}`;
}
/** More than this is added up, so that a long result is not in memory twice, and may be a rope. */
const MOST_BUFFERED = 4096;
const MOST_AT_ONCE = 512;
/** But a sum is copied to be read. So from here on, all of a result that takes much of the memory is buffered, and handed over. */
const LEAST_KEPT_WHOLE = 1 << 20;
function withBuffered(out, begin, at, s, from, to, piece) {
  "use shared";
  return (
    $c_str_add_up(out, $c_text_end(begin, at) ?? throwTooLong(), $c_str_slice(s, from, to), piece) ?? throwTooLong()
  );
}
function withLastMatch(out, begin, at, s, from, start, end, piece) {
  "use shared";
  if (out || (s.length - from + piece.length > MOST_AT_ONCE && at - begin < LEAST_KEPT_WHOLE))
    return $c_str_splice(s, 0, end, withBuffered(out, begin, at, s, from, start, piece)) ?? throwTooLong();
  at = $c_text_replace($c_text_replace(at, s, from, start, piece), s, end, s.length, "");
  return $c_text_end(begin, at) ?? throwTooLong();
}
function replaceMatches(s, target, replacement, all) {
  const text = target instanceof RegExp ? "" : plainText(target);
  const how = typeof replacement === "function" ? replacement : `${replacement}`;
  const pattern = target instanceof RegExp ? target.$$pattern : undefined;
  if (pattern?.global) setLastIndex(target, 0);
  else if (pattern && all)
    throwTypeError("String.prototype.replaceAll argument must not be a non-global regular expression");
  // A match is only written once there is another, so that a single one needs no copy of a long text.
  let begin = -1,
    at = 0,
    from = 0,
    start = -1,
    end = 0,
    piece = "",
    out = "";
  try {
    for (let next = 0; next <= s.length;) {
      const found = !pattern
        ? $c_str_find(s, text, next)
        : pattern.global
          ? search(pattern, s, next, pattern.sticky)
          : advance(target, s)
            ? $c_re_capture(0)
            : -1;
      if (found < 0) break;
      if (start >= 0) {
        if (begin < 0) begin = at = $c_text_begin();
        if (
          (at - begin > MOST_BUFFERED || start - from + piece.length > MOST_AT_ONCE) &&
          at - begin < LEAST_KEPT_WHOLE
        ) {
          out = withBuffered(out, begin, at, s, from, start, piece);
          begin = at = $c_text_begin();
          if (out.length >= LEAST_KEPT_WHOLE && $c_text_is_much(out, start, s.length))
            ((at = $c_text_replace(at, s, 0, 0, out)), (out = ""));
        } else at = $c_text_replace(at, s, from, start, piece);
        from = end;
      }
      start = found;
      end = pattern ? $c_re_capture(1) : found + text.length;
      next = pattern ? behindMatch(pattern, s) : found + (text.length || 1);
      if (typeof how !== "function" && !isTemplate(how)) piece = how;
      else if (pattern) piece = replacementFor(how, pattern, s, start, end);
      else piece = typeof how === "function" ? `${how(text, start, s)}` : substitute(how, [text], start, s);
      if (!(pattern ? pattern.global : all)) break;
    }
    if (start < 0) return s;
    if (begin < 0) return $c_str_splice(s, start, end, piece) ?? throwTooLong();
    return withLastMatch(out, begin, at, s, from, start, end, piece);
  } finally {
    if (begin >= 0) $c_text_reset(begin);
  }
}
const toRegExp = (x, flags) => (x instanceof RegExp ? x : new RegExp(x === undefined ? x : plainText(x), flags));
function escapeSource(pattern) {
  "use shared";
  "use rare";
  const source = textOnly(pattern.source);
  let [out, from, inClass, isEscaped] = ["", 0, false, false];
  for (let n = 0; n < source.length; n++) {
    const c = source.charCodeAt(n);
    if (c === 10 || c === 13 || c >> 1 === 0x1014 || (c === 47 && !inClass && !isEscaped)) {
      out +=
        source.slice(from, n - isEscaped) +
        (c === 47 ? "\\/" : c === 10 ? "\\n" : c === 13 ? "\\r" : c & 1 ? "\\u2029" : "\\u2028");
      from = n + 1;
    }
    if (!isEscaped && (c === 91 || c === 93)) inClass = c === 91;
    isEscaped = c === 92 && !isEscaped;
  }
  return (pattern.escaped = out + source.slice(from));
}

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
    return this.$$pattern.escaped ?? escapeSource(this.$$pattern);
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
  unicodeSets: "v",
  hasIndices: "d",
})) {
  implement(RegExp.prototype, {
    get [key]() {
      return hasFlag(this.$$pattern, flag);
    },
  });
}
implement(String.prototype, {
  match(target) {
    const s = textOf(this);
    const re = toRegExp(target);
    const pattern = re.$$pattern;
    if (!pattern.global) return advance(re, s) ? lastMatch(pattern, s) : null;
    const out = [];
    for (let from = setLastIndex(re, 0); search(pattern, s, from, pattern.sticky) >= 0; from = behindMatch(pattern, s))
      (needList(out.length + 1), $push(out, $c_str_slice(s, $c_re_capture(0), $c_re_capture(1))));
    return out.length ? out : null;
  },
  matchAll(target) {
    const s = textOf(this);
    const re = toRegExp(target, "g");
    if (!re.$$pattern.global)
      throwTypeError("String.prototype.matchAll argument must not be a non-global regular expression");
    const from = $min($max(indexOf(re.$$lastIndex), 0), UNBOUNDED);
    needRoomToRead(s);
    return new MatchSteps(re.$$pattern, s, from && re.$$pattern.unicode && splitsPair(s, from) ? from - 1 : from);
  },
  search(target) {
    const s = textOf(this);
    const re = toRegExp(target);
    const pattern = re.$$pattern;
    if (__open && (pattern.global || pattern.sticky || re.$$lastIndex !== 0)) setLastIndex(re, re.$$lastIndex);
    return search(pattern, s, 0, pattern.sticky);
  },
  replace(target, replacement) {
    return replaceMatches(textOf(this), target, replacement, false);
  },
  replaceAll(target, replacement) {
    return replaceMatches(textOf(this), target, replacement, true);
  },
  split(separator, most) {
    "use room";
    const s = textOf(this);
    const limit = most === undefined ? most : most >>> 0;
    const out = [];
    let from = 0;
    if (separator instanceof RegExp) {
      const pattern = separator.$$pattern;
      if (!s && search(pattern, s, 0, false) >= 0) return out;
      for (
        let i = 0;
        (limit === undefined || out.length < limit) && (i = search(pattern, s, i, false)) >= 0 && i < s.length;
      ) {
        if ($c_re_capture(1) === from) i++;
        else {
          needList(out.length + 2 ** 17);
          $push(out, $c_str_slice(s, from, i));
          addCaptures(out, pattern, s, 1);
          i = from = $c_re_capture(1);
        }
      }
    } else if (separator !== undefined) {
      const text = plainText(separator);
      if (!s && !text) return out;
      if (__catches && s.length >= 2 ** 29 && !(limit <= 2 ** 29)) needPieces(s, text);
      if (s.length > 7 && limit === undefined) {
        if (__inParts && s.length > HUGE / 8 && !text) needRoom(8 * s.length);
        needRoomToRead(s);
        $reserve(out, text ? $c_str_count(s, text) + 1 : s.length);
        from = $c_str_split(out, s, text);
      }
      if (!text) for (let i = 0; i < s.length && i !== limit; i++) $push(out, s[i]);
      else
        while (from <= s.length && out.length !== limit) {
          const piece = $c_str_piece(s, text, from);
          from += piece.length + text.length;
          $push(out, piece);
        }
      from = -1;
    }
    if (from >= 0) $push(out, $c_str_slice(s, from, s.length));
    if (limit !== undefined) $truncate(out, limit);
    return out;
  },
});
