// Compiles patterns for the matcher in text.h. Literals are compiled during the build.
//
// An instruction is an opcode and one operand, and jumps are relative. Two are longer:
//   RUN size min max bitmap×8 (lo hi)*     greedy repetition of a set
//   LOOK size expected body MATCH
// PEEK is a FORK in front of a CHAR, which it tests before it pushes anything.

const [MATCH, CHAR, RUN, FORK, FORK_LAZY, JUMP, SAVE, UNSET, PROGRESS, START, END, BOUNDARY, BACKREF, LOOK, PEEK] =
  Array(15).keys();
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
  const packed = new Uint32Array(ranges.length >> 1);
  for (let i = 0; i < packed.length; i++) packed[i] = (ranges[2 * i] << 16) | ranges[2 * i + 1];
  const out = newList();
  let next = 0;
  for (const range of packed.sort()) {
    if (range >>> 16 > next) pair(next, (range >>> 16) - 1, out);
    next = Math.max(next, (range & 65535) + 1);
  }
  return next > 65535 ? out : pair(next, 65535, out);
}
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
    if (op === MATCH || op === BACKREF) return false;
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
    let c = this.source.charCodeAt(this.at++) | 0;
    if (escaped) {
      const set = (c | 32) === 100 ? DIGITS : (c | 32) === 119 ? WORD : (c | 32) === 115 ? SPACES : null;
      if (set) return c & 32 ? extend(newList(), set) : complement(set);
      const start = this.at;
      if (letter === "x" || letter === "u") {
        const digits = letter === "x" ? 2 : 4;
        const value = this.number(16, digits);
        this.at === start + digits ? (c = value) : (this.at = start);
      } else if ("btnvfr".includes(letter)) c = 8 + "btnvfr".indexOf(letter);
      else if (letter === "0" && this.number(8, 1) < 0) c = 0;
      else if (letter === "c" || digitValue(c) < 10) this.error = "control and octal escapes in a pattern";
    }
    if (c > 127 && this.flags.includes("i")) this.error = "ignoring the case of non-ASCII text";
    return pair(c, c);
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
        if (from[0] !== from[1] || to[0] !== to[1]) pair(45, 45, extend(extend(ranges, from), to));
        else from[0] > to[0] ? this.invalid() : pair(from[0], to[0], ranges);
      }
    }
    return runOf(negated ? complement(this.folded(ranges)) : this.folded(ranges));
  }
  group() {
    "use shared";
    const look = this.eat("?=") ? 1 : this.eat("?!") ? 0 : -1;
    const group = look < 0 && !this.eat("?:") ? this.groups++ : 0;
    if (this.eat("?")) this.error = "named groups, lookbehind and modifiers in a pattern";
    const before = this.groups;
    const body = this.alternatives();
    if (!this.eat(")")) this.invalid();
    if (look < 0) return group ? pair(SAVE, 2 * group + 1, extend(pair(SAVE, 2 * group), body)) : body;
    if (this.groups > before) this.error = "captures in a lookahead";
    return pair(MATCH, 0, extend(extend(newList(), [LOOK, body.length + 5, look]), body));
  }
  atom() {
    "use shared";
    if (this.eat("^")) return pair(START, +this.flags.includes("m"));
    if (this.eat("$")) return pair(END, +this.flags.includes("m"));
    if (this.eat("\\b")) return pair(BOUNDARY, 1);
    if (this.eat("\\B")) return pair(BOUNDARY, 0);
    if (this.eat(".")) return runOf(this.flags.includes("s") ? pair(0, 65535) : complement(NEWLINES));
    if (this.eat("[")) return this.characterClass();
    if (this.eat("(")) return this.group();
    if ("*+?".includes(this.source.charAt(this.at))) this.invalid();
    const digit = digitValue(this.source.charCodeAt(this.at + 1));
    if (digit > 0 && digit < 10 && this.eat("\\")) {
      const group = this.number(10, 9);
      if (group >= this.groups || this.flags.includes("i")) this.error = "this backreference";
      return pair(BACKREF, 2 * group);
    }
    const ranges = this.folded(this.character());
    return ranges.length === 2 && ranges[0] === ranges[1] ? pair(CHAR, ranges[0]) : runOf(ranges);
  }
  term() {
    "use shared";
    const firstGroup = this.groups;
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
    const register = --this.scratch;
    for (let n = optional; n > 0; n--) {
      pair(fork, n * (body.length + 6) + (max === UNBOUNDED ? 2 : 0), out);
      pair(PROGRESS, register, extend(pair(SAVE, register, out), body));
    }
    return max === UNBOUNDED ? pair(JUMP, -(body.length + 6), out) : out;
  }
  alternatives() {
    "use shared";
    const first = newList();
    while (!this.error && !"|)".includes(this.source.charAt(this.at))) extend(first, this.term());
    if (!this.eat("|")) return first;
    const rest = this.alternatives();
    return extend(
      pair(JUMP, rest.length + 2, extend(pair(first[0] === CHAR ? PEEK : FORK, first.length + 4), first)),
      rest,
    );
  }
}

function compilePattern(source, given) {
  "use shared";
  const flags = [..."dgimsuvy"].filter(flag => given.includes(flag)).join("");
  const compiler = new PatternCompiler(source, flags);
  if (flags.length !== given.length) compiler.invalid();
  if (flags.includes("u") || flags.includes("v") || flags.includes("d"))
    compiler.error = "the pattern flags d, u and v";
  const body = pair(MATCH, 0, compiler.alternatives());
  if (compiler.at < source.length) compiler.invalid();
  if (2 * compiler.groups > compiler.scratch) compiler.error = "a pattern this large";
  const ranges = newList();
  const needsOne = firstCharacters(body, 0, ranges, new Uint8Array(body.length));
  const first = runOf(ranges);
  first[2] = +needsOne;
  const code = new Int32Array(extend(extend(extend(newList(), [compiler.groups]), first), body));
  return { source, flags, code, error: compiler.error, global: flags.includes("g"), sticky: flags.includes("y") };
}

__native(RegExp, function (source, flags) {
  if (this === undefined) return source instanceof RegExp && flags === undefined ? source : new RegExp(source, flags);
  if (source === INTERNAL) this.$$pattern = flags;
  else if (source instanceof RegExp) this.$$pattern = compilePattern(source.source, `${flags ?? source.flags}`);
  else this.$$pattern = compilePattern((source === undefined ? "" : `${source}`) || "(?:)", `${flags ?? ""}`);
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

function search(pattern, s, from, sticky) {
  if (pattern.error) $c_sys_trap(pattern.error);
  return $c_re_search(pattern.code, s, from, +sticky);
}
function advance(re, s) {
  const pattern = re.$$pattern;
  if (!pattern.global && !pattern.sticky) return search(pattern, s, 0, false) >= 0;
  const found = search(pattern, s, $max(indexOf(re.$$lastIndex), 0), pattern.sticky) >= 0;
  re.$$lastIndex = found ? $c_re_capture(1) : 0;
  return found;
}
function addCaptures(out, pattern, s, from) {
  for (let n = from; n < pattern.code[0]; n++)
    $push(
      out,
      $c_re_capture(2 * n + 1) < 0 ? undefined : $c_str_slice(s, $c_re_capture(2 * n), $c_re_capture(2 * n + 1)),
    );
  return out;
}
function lastMatch(pattern, s) {
  "use shared";
  const match = addCaptures([], pattern, s, 0);
  match.index = $c_re_capture(0);
  match.input = s;
  match.groups = undefined;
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
    else if (group > 0 && group < match.length) {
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
  return $is(x, "object") ? $c_sys_trap("an object in place of a pattern") : `${x}`;
}
function replaceMatches(s, target, replacement, all) {
  let matches = [];
  if (!(target instanceof RegExp)) {
    const text = plainText(target);
    for (let i = 0; i <= s.length && (all || !matches.length) && (i = s.indexOf(text, i)) >= 0; i += text.length || 1) {
      const match = [text];
      match.index = i;
      $push(matches, match);
    }
  } else if (target.global) matches = allMatches(target.$$pattern, s, (target.$$lastIndex = 0));
  else if (all) throwTypeError("String.prototype.replaceAll argument must not be a non-global regular expression");
  else if (advance(target, s)) $push(matches, lastMatch(target.$$pattern, s));
  const how = typeof replacement === "function" ? replacement : `${replacement}`;
  let out = "";
  let from = 0;
  for (const match of matches) {
    out +=
      s.slice(from, match.index) +
      (typeof how === "function" ? `${how(...match, match.index, s)}` : substitute(how, match, match.index, s));
    from = match.index + match[0].length;
  }
  return out + s.slice(from);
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
