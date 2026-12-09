// As `console.log` of Bun shows values
import { pretty } from "../../bun/text/colors.ts";

const WIDTH = 80;
const OF_TARGETS = "addEventListener removeEventListener dispatchEvent", OF_FORMATS = "format? formatRange formatRangeToParts formatToParts resolvedOptions";
const OF_EVENTS =
  "type= target= currentTarget= eventPhase= cancelBubble= bubbles= cancelable= defaultPrevented= composed= timeStamp= srcElement= returnValue= " +
  "composedPath stopPropagation stopImmediatePropagation preventDefault initEvent NONE= CAPTURING_PHASE= AT_TARGET= BUBBLING_PHASE=";
/** What is shown of them. `$stated` has the values for what ends in an equals sign, the rest are functions. */
const HOSTED =
  `;AbortController signal= abort;AbortSignal aborted= reason= onabort= throwIfAborted ${OF_TARGETS};EventTarget ${OF_TARGETS};Event isTrusted= ${OF_EVENTS};` +
  `CustomEvent isTrusted= detail= initCustomEvent ${OF_EVENTS};TextEncoder encoding= encode encodeInto;TextDecoder decode encoding= fatal= ignoreBOM=;WeakRef deref;` +
  `FinalizationRegistry register unregister;NumberFormat ${OF_FORMATS};DateTimeFormat ${OF_FORMATS};Collator compare? resolvedOptions;Segmenter segment resolvedOptions;` +
  `PluralRules select selectRange resolvedOptions;ListFormat format formatToParts resolvedOptions;RelativeTimeFormat format formatToParts resolvedOptions;DisplayNames of resolvedOptions;` +
  `DisposableStack ;AsyncDisposableStack ;Glob match scan? scanSync?;CryptoHasher algorithm= byteLength= copy digest update;`;
const RESET = "\x1b[0m";
const DIM = "\x1b[0m\x1b[2m";
const GREEN = "\x1b[0m\x1b[32m";
const YELLOW = "\x1b[0m\x1b[33m";
const CYAN = "\x1b[0m\x1b[36m";

function isPlainName(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (((c | 32) < 97 || (c | 32) > 122) && c !== 36 && c !== 95 && (i === 0 || (c ^ 48) >= 10)) return false;
  }
  return s.length > 0;
}

function isTall<T>(first: T): boolean {
  return $asMade(first, (it): boolean => {
    if ($kindOf(it) === $Kind.OfLibrary && "$isShort" in it) return false;
    if ($mentions("%wraps") && $hasMember(it, "$shape") && " string number boolean ".includes(" " + typeof it.$inside + " ")) return false;
    return $kindOf(it) !== $Kind.Primitive;
  });
}

function nameFromAfar(o, name: string): string {
  if ($hasMember(o, "@@toStringTag") && typeof o[Symbol.toStringTag] === "string") return o[Symbol.toStringTag] || "Object";
  return $kindOf(o) === $Kind.OfLibrary ? name : "Object";
}

declare function $showsTexts(): void;

export class $Printer {
  readonly out = new TextBuilder();
  column = 0;
  depth = 0;
  quotes = false;
  quotesKeys = false;
  isOneLine = false;
  hasColors = false;
  isComplaint = false;
  private readonly open: unknown[] = [];

  constructor(
    private indent: int,
    readonly deepest: int,
  ) {}

  add(s: string): void {
    this.out.add(s);
    this.column += s.length;
  }

  tint(sequence: string): void {
    if (this.hasColors) this.out.add(sequence);
  }

  tinted(sequence: string, s: string): void {
    const isRenamed = $mentions("%default") && sequence.endsWith("[36m") && s.includes(" default");
    check(!isRenamed || !$mentions("%key default"));
    if (isRenamed && s.startsWith("[class")) this.column += 4;
    this.tint(sequence);
    this.out.add(isRenamed ? s.replaceAll(" default", " starDefault") : s);
    this.tint(RESET);
  }

  addTinted(sequence: string, s: string): void {
    this.tinted(sequence, s);
    this.column += s.length;
  }

  /** `text`, as it is, between what has tags like `<red>` */
  around(before: string, text: string, after: string): string {
    return pretty(before, this.hasColors) + text + pretty(after, this.hasColors);
  }

  private comma(): void {
    this.addTinted(DIM, ",");
  }

  private part<T>(x: T, before: string): void {
    const isText = this.hasColors && $asMade(x, (it): boolean => typeof it === "string");
    if (isText) this.out.add(before);
    this.value(x);
    if (isText) this.out.add(RESET);
  }

  writeIndent(): void {
    for (let i = 0; i < this.indent; i++) this.out.add("  ");
  }

  private newLine(): void {
    this.out.addCode(10);
    this.writeIndent();
  }

  private isFull(): boolean {
    if (this.column <= WIDTH) return false;
    this.column = this.indent * 2;
    return true;
  }

  private quoted(s: string): void {
    $showsTexts();
    if ($narrowOf(s) === null && (s.length > 1 || $hasWide($baseOf(s), $startOf(s), s.length))) {
      const before = this.out.length;
      this.out.addQuoted(s);
      this.column += this.out.length - before;
      return;
    }
    this.out.addCode(34);
    let done = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c >= 32 && c !== 34 && c !== 92) continue;
      this.out.addPart(s, done, i);
      done = i + 1;
      const simple = '"\\\b\f\n\r\t'.indexOf(s[i]);
      this.out.add(simple >= 0 ? "\\" + '"\\bfnrt'[simple] : "\\u" + c.toString(16).toUpperCase().padStart(4, "0"));
    }
    this.out.addPart(s, done, s.length);
    this.out.addCode(34);
  }

  string(s: string): void {
    this.column += s.length;
    if (!this.quotes || s === "") return this.out.add(this.quotes ? '""' : s);
    this.tint(GREEN);
    this.quoted(s);
    this.tint(RESET);
  }

  private function(kind: string, name: string): void {
    this.tinted("\x1b[36m", "[" + kind + (name === "" ? "Function]" : "Function: " + name + "]"));
  }

  private named(marked: string): void {
    const written = $mentions("%by key") ? marked.split("\x02")[0] : marked;
    const unbound = $mentions("bind") || $mentions("%bound") ? written.replace("Function bound ", "Function ") : written, all = $isUntyped() ? unbound.replace(" get ", " ").replace(" set ", " ") : unbound;
    this.tinted("\x1b[36m", "[" + (all.endsWith(" ") ? all.slice(0, -1) : all.replace(" ", ": ")) + "]");
  }

  private tooDeep(name: string): void {
    this.column += name.length + 6;
    this.tinted(CYAN, "[" + name + " ...]");
  }

  /** What has to be given back, or -1 if it is empty or too deep */
  private beginList(length: int, isFirstTall: boolean): int {
    if (length === 0 || this.depth > this.deepest) return length === 0 ? this.add("[]") : this.tooDeep("Array"), -1;
    const quoted = this.quotes ? 1 : 0;
    this.quotes = true;
    this.indent++;
    this.depth++;
    this.column += 2;
    if (!(length > 10 || isFirstTall || this.isFull()) || this.isOneLine) return this.add("[ "), quoted;
    this.column = this.indent * 2;
    this.add("[");
    this.newLine();
    return quoted | 2;
  }

  /** 2 if it has begun a line */
  private separate(): int {
    this.comma();
    if (this.isOneLine || !this.isFull()) return this.add(" "), 0;
    this.newLine();
    return 2;
  }

  private holes(count: int, isLater: boolean): int {
    const state = isLater ? this.separate() : 0;
    this.add(count === 1 ? "empty item" : count + " x empty items");
    return state;
  }

  private moreItems(count: int): void {
    this.tinted(DIM, ",");
    if (this.isOneLine) this.out.add(" ");
    else this.newLine();
    this.column = 16;
    this.tinted(DIM, "... " + count + " more items");
  }

  private endList(state: int): void {
    this.quotes = (state & 1) !== 0;
    this.indent--;
    this.depth--;
    if (this.isOneLine || ((state & 2) === 0 && !this.isFull())) return this.add(" ]");
    this.newLine();
    this.column = this.indent * 2;
    this.add("]");
  }

  private extra<T>(key: string, value: T, state: int): int {
    if ((state & 4) === 0) this.separate();
    else this.comma(), this.newLine(), (this.column = this.indent * 2);
    this.column += key.length + (key.startsWith('"') ? 0 : key.startsWith("[") ? 2 : 1);
    this.out.add(this.hasColors ? RESET + key + "\x1b[2m:\x1b[0m " : key + ": ");
    this.part(value, GREEN);
    return state;
  }

  private list<T>(a: T, isArguments: boolean = false): void {
    let state = 0, i = 0;
    $mustNotBeSunk($kindOfItems(a), -1);
    if (a.length === 0) return this.add("[]");
    let holes = 0, shown = 1;
    $mustTellHoles(a);
    for (const item of a) {
      if (i === 0) state = this.beginList(a.length, isTall(item));
      if (state < 0) return;
      if ($isHole(a, i)) {
        holes++;
        i++;
        continue;
      }
      if (i > 0 && shown++ === 100) {
        this.moreItems(a.length - i);
        break;
      }
      if (holes > 0) state |= this.holes(holes, holes < i);
      holes = 0;
      if (i++ > 0) state |= this.separate();
      this.part(item, "");
    }
    if (holes > 0) state |= this.holes(holes, holes < i);
    if (!isArguments && !this.isOneLine && this.isFull()) state |= 4;
    if ("$items" in a && $hasMember(a, "index") && a.index !== undefined && state >= 0) state = this.extra("groups", a.groups, this.extra("input", a.input, this.extra("index", a.index, state)));
    if ("$items" in a && $hasMember(a, "indices") && a.indices !== undefined && state >= 0) state = this.extra("indices", a.indices, state);
    if ("$items" in a && $hasMember(a, "groups") && !$hasMember(a, "index") && state >= 0) state = this.extra("groups", a.groups, state);
    if ($isUntyped() && state >= 0) $sideOf(a)?.$eachShown(false, (key, value, kind) => void (state = this.extra(typeof key !== "string" ? "[" + key.toString() + "]" : isPlainName(key) ? key : '"' + key + '"', kind === 0 ? value : $verbatim(kind === 3 ? "[Getter/Setter]" : kind === 1 ? "[Getter]" : "[Setter]"), state)));
    this.endList(state);
  }

  private typed<T>(a: T): void {
    this.numbers($classNameOf(a), a);
  }

  numbers<T>(name: string, a: T): void {
    this.out.add(name + "(" + a.length + (a.length === 0 ? ") []" : ") [ "));
    if (a.length === 0) return;
    const suffix = typeof a[0] === "bigint" ? "n" : "";
    for (let i = 0; i < a.length && i < 513; i++) {
      if (i > 0) this.comma(), this.add(" ");
      this.tinted(YELLOW, $str(a[i]) + suffix);
    }
    if (a.length > 513) this.tinted(DIM, suffix + ", ... " + (a.length - 513) + " more");
    this.out.add(" ]");
  }

  private collection<T>(all: T): void {
    const name = $classNameOf(all), quoted = this.quotes;
    if (all.size === 0) return this.out.add(name + " {}");
    if (this.depth > this.deepest) return this.tooDeep(name);
    let count = 0;
    this.out.add(name + "(" + all.size + (this.isOneLine ? ") { " : ") {\n"));
    this.quotes = true;
    this.indent++;
    this.depth++;
    all.forEach((value, key) => {
      if (!this.isOneLine) this.writeIndent();
      else if (count++ > 0) this.tinted(DIM, ","), this.out.add(" ");
      this.value(key);
      if ($kindOf(all) === $Kind.Map) {
        this.out.add(": ");
        this.value(value);
      }
      if (this.isOneLine) return;
      this.comma();
      this.out.add("\n");
    });
    this.quotes = quoted;
    this.indent--;
    this.depth--;
    if (this.isOneLine) this.out.add(" ");
    else this.writeIndent();
    this.out.add("}");
  }

  /** Bun uses the iterator up. */
  rest<T>(it: T, name: string): void {
    if (this.depth > this.deepest) return this.tooDeep(name);
    const quoted = this.quotes;
    let count = 0;
    this.out.add(name + " { ");
    this.quotes = true;
    this.indent++;
    this.depth++;
    for (const item of it) {
      if (!this.isOneLine) this.newLine();
      else if (count > 0) this.comma(), this.out.add(" ");
      count++;
      this.value(item);
      if (!this.isOneLine) this.comma();
    }
    this.quotes = quoted;
    this.indent--;
    this.depth--;
    if (count > 0 && (!this.isOneLine || name === "MapIterator")) this.out.add(this.isOneLine ? " " : "\n");
    if (!this.isOneLine) this.writeIndent();
    this.out.add("}");
  }

  private key(key: string, name: string, isFirst: boolean, isSymbol: boolean = false, isText: boolean = false): void {
    if (isFirst) {
      if (name !== "") this.out.add(name + " ");
      this.column = this.indent * 2 + 1;
      this.indent++;
      this.depth++;
      this.out.add(this.isOneLine ? "{ " : "{");
      if (!this.isOneLine) this.newLine();
    } else if (this.isOneLine) {
      this.comma();
      this.add(" ");
    } else {
      this.comma();
      this.newLine();
      this.column = this.indent * 2;
    }
    if (isSymbol || (key.startsWith("@@") && !isText)) {
      const text = isSymbol ? key.slice(7, -1) : key === "@@@inspect" ? "nodejs.util.inspect.custom" : "Symbol." + key.slice(2);
      this.column += text.length + 12;
      return this.out.add(this.hasColors ? DIM + "[\x1b[0m\x1b[34mSymbol(" + text + ")" + DIM + "]:\x1b[0m " : "[Symbol(" + text + ")]: ");
    }
    const isPlain = !this.quotesKeys && isPlainName(key);
    this.column += key.length + (isPlain ? 1 : 2);
    this.tint(isPlain ? RESET : GREEN);
    if (isPlain) this.out.add(key);
    else if ($narrowOf(key) === null) this.out.add('"' + key + '"');
    else this.quoted(key);
    this.out.add(!this.hasColors ? ": " : isPlain ? "\x1b[2m:\x1b[0m " : DIM + ":\x1b[0m ");
  }

  /** How many there are by then */
  private inherited(all: string, name: string, count: int): int {
    for (const each of all.split(",")) {
      const star = each.indexOf("*"), cut = each.indexOf(" "), key = each.slice(Math.max(star, cut) + 1);
      this.key(key, name, count++ === 0);
      if (cut < 0) this.function(each.slice(0, Math.max(star, 0)), key.startsWith("@@") ? "" : key);
      else this.tinted("\x1b[36m", cut === 4 ? "[Getter/Setter]" : each.startsWith("g") ? "[Getter]" : "[Setter]");
    }
    return count;
  }

  private record(o, name: string): int {
    const seen = new Set<unknown>();
    let count = 0, level = 0;
    for (let at: $Record<unknown> | null = o; at !== null && !at.$isRoot && level < 6; at = at.$parent) {
      const from = at, isInherited = level++ > 0;
      if (from.$parent?.$isRoot !== true || isInherited) for (const key of isInherited ? [] : from.$allKeys()) seen.add(key);
      from.$eachShown(isInherited, (key, value, kind) => {
        if (key === "constructor" || key === Symbol.toStringTag || ($mentions("%files") && isInherited && o.$isSpace) || (isInherited && seen.size === seen.add(key).size)) return;
        check(level < 6);
        this.key(typeof key === "string" ? key : key.toString(), name, count++ === 0, typeof key !== "string", true);
        if (kind === 0) this.value(value);
        else this.out.add(kind === 3 ? "[Getter/Setter]" : kind === 1 ? "[Getter]" : "[Setter]");
      });
    }
    return count;
  }

  private endObject(name: string, count: int): void {
    if (count === 0) return this.out.add(name === "" ? "{}" : name + " {}");
    this.depth--;
    if (this.isOneLine) return this.add(" }");
    this.indent--;
    this.comma();
    this.newLine();
    this.add("}");
  }

  /** What an object of the library shows of itself */
  shownAs<T>(o: T, name: string, before: string = ""): void {
    if (this.depth > this.deepest) this.isFull(), this.add(before), this.tinted(CYAN, "[" + (before === "" ? name : "Object") + " ...]");
    else this.object(o, name);
  }

  object<T>(o: T, given: string): void {
    const name = $mentions("%default") && given === "default" ? "starDefault" : given;
    check(name === given || !$mentions("%key default"));
    this.isFull();
    if ($hasMember(o, "$shape") && this.depth > this.deepest) return this.tinted(CYAN, "[" + (o.$tag() || "Object") + " ...]");
    if (this.depth > this.deepest) return this.tinted(CYAN, "[" + nameFromAfar(o, name) + " ...]");
    const quoted = this.quotes;
    let count = 0;
    this.quotes = true;
    const show = (key, value): void => {
      if (key === "constructor") return;
      this.key(key, name, count++ === 0);
      this.part(value, GREEN);
    };
    if ($isUntyped()) $eachAside(o, true, show);
    if ($kindOf(o) === $Kind.Record && $hasMember(o, "$shape")) count = this.record(o, name);
    else if ($kindOf(o) === $Kind.Record) o.$each(show);
    else $eachField(o, show);
    if ($isUntyped()) check($sideOf(o) === null || $sideOf(o)!.$isPlainAside), $eachAside(o, false, show);
    if ($kindOf(o) === $Kind.Instance && $inheritedBy(o) !== "") count = this.inherited($inheritedBy(o), name, count);
    this.quotes = quoted;
    this.endObject(name, count);
  }

  /** Without the text of the program and the trace */
  headOf<T>(e: T): void {
    this.addTinted(this.isComplaint ? "\x1b[0m\x1b[31m" : RESET, e.name === "Error" ? "error" : e.name);
    if (e.message !== "") this.addTinted("\x1b[2m", ":"), this.add(" "), this.addTinted("\x1b[1m", e.message);
  }

  private error<T>(e: T): void {
    check(!$hasMember(e, "errors") && $classNameOf(e) !== "AggregateError");
    this.headOf(e);
    const quoted = this.quotes;
    this.quotes = true;
    const show = (key, value): void => {
      if ($isOpened() && (key === "name" || key === "message" || key === "cause" || key === "stack")) return;
      this.out.add(this.around("\n ", key, "<r><d>:<r> "));
      this.value(value);
      this.tinted(DIM, ",");
    };
    $eachField(e, show);
    if ($hasMember(e, "$eachAdded")) e.$eachAdded(show);
    this.quotes = quoted;
  }

  lines(head: string, count: int, each: (i: int) => void): void {
    this.out.add(head);
    if (count === 0) return;
    this.out.add(" {");
    this.indent++;
    for (let i = 0; i < count; i++) this.newLine(), each(i);
    this.indent--;
    this.newLine();
    this.out.add("}");
  }

  promise<T>(it: T, isSettled: boolean): void {
    if (!this.isOneLine && this.isFull()) this.newLine();
    this.out.add("Promise { ");
    this.tinted(CYAN, !isSettled ? "<pending>" : it.$hasFailed() ? "<rejected>" : "<resolved>");
    this.out.add(" }");
  }

  private wrappedText(s: string): void {
    if (this.quotes) return this.string(s);
    this.column += s.length;
    this.tint(GREEN);
    this.out.add("[String: ");
    this.quoted(s);
    this.out.add("]");
    this.tint(RESET);
  }

  private wrapper(x: unknown, title: string): void {
    const kind = typeof x === "number" ? "Number" : "Boolean";
    if (typeof x === "string") return this.wrappedText(x);
    check(typeof x === "number" || typeof x === "boolean");
    this.tint(YELLOW);
    this.add("[" + kind + (title === kind ? "" : " (" + title + ")") + ": " + $textOf(x) + "]");
    this.tint(RESET);
  }

  private compound<T>(it: T): void {
    if ($kindOf(it) === $Kind.List) this.list(it);
    else if ($kindOf(it) === $Kind.Map || $kindOf(it) === $Kind.Set) this.collection(it);
    else if ($hasMember(it, "$shape") && it.$isArguments) this.list($listLike(it), true);
    else if ($hasMember(it, "$shape") && it.$inside !== undefined) this.wrapper(typeof it.$inside === "string" ? $textOf(it) : it.$inside, it.$title());
    else if ($kindOf(it) === $Kind.Instance && $hasMember(it, "$all")) this.collection(it.$all);
    else if ($kindOf(it) === $Kind.Record) this.object(it, $hasMember(it, "$shape") ? it.$title() : it.$isBare && !it.$isHeir ? "[Object: null prototype]" : "");
    else this.object(it, $classNameOf(it));
  }

  private made<T>(it: T): void {
    if (typeof it === "string") return this.string(it);
    if (typeof it === "number") return this.addTinted(YELLOW, Object.is(it, -0) ? "-0" : $str(it));
    if (typeof it === "bigint") return this.column--, this.addTinted(YELLOW, $textOf(it) + "n");
    if ($isMeta(it) && !$isUntyped()) return this.tinted(CYAN, $titleOfClass(it));
    if ($kindOf(it) === $Kind.Primitive) return this.addTinted(it === undefined ? DIM : typeof it === "symbol" ? "\x1b[0m\x1b[34m" : YELLOW, $str(it));
    if ($kindOf(it) === $Kind.Function && $isUntyped() && $openIn(it) !== null) return (this.column += $openIn(it)!.$width()), this.tinted("\x1b[36m", $openIn(it)!.$shown());
    if ($kindOf(it) === $Kind.Function && $isUntyped() && $mentions("%ways") && $shownBelow(it) !== "") return this.tinted("\x1b[36m", $shownBelow(it));
    if ($kindOf(it) === $Kind.Function && $isUntyped() && $displayNameOf(it) !== "") return this.named($sortOf(it) + " " + $displayNameOf(it));
    if ($kindOf(it) === $Kind.Function) return this.named($kindAndNameOfMade(it));
    if ($kindOf(it) === $Kind.Typed) return $hasMember(it, "$show") ? it.$show(this) : this.typed(it);
    if ($isUntyped() && $mentions("custom") && $methodAside(it, "@@@inspect") !== undefined && $hasShownItself(this, it, $methodAside(it, "@@@inspect"))) return;
    if ($isUntyped()) check($sideOf(it) === null || !$hasMember(it, "$next"));
    if ($mentions("custom") && $hasMember(it, "@@@inspect")) return $showsItself(this, it);
    this.plainly(it);
  }

  plainly<T>(it: T): void {
    if ($kindOf(it) === $Kind.Error) return $hasMember(it, "$show") ? it.$show(this) : this.error(it);
    if ($kindOf(it) === $Kind.OfLibrary) {
      if ($isUntyped() && $mayBeAnything(it)) $mustBeShownAsMade(it);
      if ("$show" in it) return it.$show(this);
      const name = $classNameOf(it).replace("$$", ""), at = HOSTED.indexOf(";" + name + " "), all = new $Record<unknown>();
      check(at >= 0);
      let values: unknown[] = [];
      if ("$stated" in it) values = it.$stated();
      for (const member of HOSTED.slice(at + name.length + 2, HOSTED.indexOf(";", at + 1)).split(" ")) {
        if (member.endsWith("=")) all.$set(member.slice(0, -1), values.shift());
        else if (member !== "") all.$set(member.replace("?", ""), $verbatim(member.endsWith("?") ? "[Function]" : "[Function: " + member + "]"));
      }
      return name.endsWith("Stack") ? this.add("{}") : this.shownAs(all, name);
    }
    if (!$isObject<T>()) return this.compound(it);
    stackGuard();
    if (this.open.includes($identityOf(it))) return this.tinted(CYAN, "[Circular]");
    check(this.open.push($identityOf(it)) < 2900);
    this.compound(it);
    this.open.pop();
  }

  value<T>(x: T): void {
    $asMade(x, it => this.made(it));
  }
}

declare function $mayBeAnything(x): boolean;
