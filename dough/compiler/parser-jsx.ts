"use dough";
import { F, K, Node, T } from "./ast.ts";
import { FunctionParser } from "./parser-func.ts";

const LATIN =
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 " +
  "ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml " +
  "ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring " +
  "aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc " +
  "uuml yacute thorn yuml";
const GREEK =
  "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega";
const OTHERS =
  "quot\" amp& apos' lt< gt> OEligŒ oeligœ ScaronŠ scaronš YumlŸ fnofƒ circˆ tilde˜ thetasymϑ upsihϒ pivϖ ensp\u2002 emsp\u2003 thinsp\u2009 " +
  "zwnj\u200c zwj\u200d lrm\u200e rlm\u200f ndash– mdash— lsquo‘ rsquo’ sbquo‚ ldquo“ rdquo” bdquo„ dagger† Dagger‡ bull• hellip… permil‰ prime′ " +
  "Prime″ lsaquo‹ rsaquo› oline‾ frasl⁄ euro€ imageℑ weierp℘ realℜ trade™ alefsymℵ larr← uarr↑ rarr→ darr↓ harr↔ crarr↵ lArr⇐ uArr⇑ rArr⇒ dArr⇓ " +
  "hArr⇔ forall∀ part∂ exist∃ empty∅ nabla∇ isin∈ notin∉ ni∋ prod∏ sum∑ minus− lowast∗ radic√ prop∝ infin∞ ang∠ and∧ or∨ cap∩ cup∪ int∫ there4∴ " +
  "sim∼ cong≅ asymp≈ ne≠ equiv≡ le≤ ge≥ sub⊂ sup⊃ nsub⊄ sube⊆ supe⊇ oplus⊕ otimes⊗ perp⊥ sdot⋅ lceil⌈ rceil⌉ lfloor⌊ rfloor⌋ lang〈 rang〉 loz◊ " +
  "spades♠ clubs♣ hearts♥ diams♦";

const entities = new Map<string, int>();

function listEntities(): void {
  for (const name of LATIN.split(" ")) entities.set(name, 160 + entities.size);
  for (const [i, name] of GREEK.split(" ").entries()) {
    entities.set(name, 945 + i);
    if (name !== "sigmaf") entities.set(name[0].toUpperCase() + name.slice(1), 913 + i);
  }
  for (const pair of OTHERS.split(" ")) entities.set(pair.slice(0, -1), pair.charCodeAt(pair.length - 1));
}

/** -1 if it stands for nothing. */
function entity(name: string): int {
  if (entities.size === 0) listEntities();
  if (!name.startsWith("#")) return entities.get(name) ?? -1;
  const n = Number(name.startsWith("#x") ? "0" + name.slice(1) : name.slice(1));
  return name.length > 1 && Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? 0 + (n as int) : -1;
}

function decoded(s: string): string {
  let out = "";
  let done = 0;
  for (let i = s.indexOf("&"); i >= 0; i = s.indexOf("&", i + 1)) {
    const end = s.indexOf(";", i);
    const c = end < 0 || end > i + 10 ? -1 : entity(s.slice(i + 1, end));
    if (c < 0) continue;
    out += s.slice(done, i) + String.fromCodePoint(c);
    done = end + 1;
  }
  return out + s.slice(done);
}

/** Space that has a line break in it does not count at the ends, and is one space elsewhere. */
function trimmed(s: string): string {
  const lines = s.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const start = i === 0 ? lines[i] : lines[i].trimStart();
    const line = i === lines.length - 1 ? start : start.trimEnd();
    if (line !== "") kept.push(line);
  }
  return kept.join(" ");
}

export const JSX_HELPERS = ["jsx", "jsxs", "jsxDEV", "Fragment", "createElement"];

export abstract class JsxParser extends FunctionParser {
  private pragma(name: string): string | null {
    const src = this.lx.units.plain;
    const at = src.indexOf("@" + name + " ");
    if (at < 0) return null;
    let end = at + name.length + 2;
    while (end < src.length && src.charCodeAt(end) > 32 && src.charCodeAt(end) !== 42) end++;
    return this.lx.units.slice(at + name.length + 2, end);
  }

  readPragmas(): void {
    const options = this.text.jsx;
    if (!this.lx.units.plain.includes("@jsx")) return;
    options.factory = this.pragma("jsx") ?? options.factory;
    options.fragment = this.pragma("jsxFrag") ?? options.fragment;
    options.importSource = this.pragma("jsxImportSource") ?? options.importSource;
    const runtime = this.pragma("jsxRuntime");
    if (runtime !== null) options.isClassic = runtime === "classic";
    if (runtime?.startsWith("react-jsx") === true) options.isDevelopment = runtime === "react-jsxdev";
  }

  private helper(name: string, at: Node): Node {
    this.text.jsx.used |= 1 << JSX_HELPERS.indexOf(name);
    return this.dotted("%" + name, at);
  }

  private undefinedAt(at: Node): Node {
    const n = this.made(K.Unary, at, "", this.made(K.Num, at, "", null, null), null);
    n.op = T.Void;
    return n;
  }

  /** `a`, `a:b` or `a.b.c` */
  private jsxName(): string {
    const lx = this.lx;
    if (!this.isNameOrKeyword()) this.unexpected();
    let name = lx.str;
    for (lx.nextInTag(); lx.tok === T.Colon || lx.tok === T.Dot; lx.nextInTag()) {
      name += lx.tok === T.Colon ? ":" : ".";
      lx.nextInTag();
      if (!this.isNameOrKeyword()) this.unexpected();
      name += lx.str;
    }
    return name;
  }

  private tagOf(name: string, at: Node, named: Node): Node {
    if (name === "") return this.text.jsx.isClassic ? this.dotted(this.text.jsx.fragment, at) : this.helper("Fragment", at);
    const c = name.charCodeAt(0);
    const isIntrinsic = !name.includes(".") && ((c >= 97 && c <= 122) || name.includes("-") || name.includes(":"));
    if (name.startsWith("this.")) this.usesThis();
    return isIntrinsic ? this.made(K.Str, at, name, null, null) : this.dotted(name, named);
  }

  /** The current token is `{`. Afterwards it is `}`. Null if there is nothing between them. */
  private braced(): Node | null {
    this.lx.next();
    if (this.tok() === T.RBrace) return null;
    const spread = this.tok() === T.Ellipsis ? this.simple(K.Spread) : null;
    const e = this.expressionAllowingIn();
    if (this.tok() !== T.RBrace) this.unexpected();
    if (spread === null) return e;
    spread.a = e;
    return this.done(spread);
  }

  private attribute(): Node {
    const lx = this.lx;
    if (lx.tok === T.LBrace) {
      const spread = this.braced();
      if (spread === null || spread.kind !== K.Spread) this.unexpected();
      lx.nextInTag();
      return spread;
    }
    const at = this.node(K.True);
    const name = this.jsxName();
    if (this.tok() !== T.Assign) return this.propertyOf(name, this.done(at));
    lx.nextInTag();
    let value: Node | null;
    if (this.tok() === T.Str) value = this.made(K.Str, at, decoded(lx.str), null, null);
    else value = this.tok() === T.LBrace ? this.braced() : this.tok() === T.Lt ? this.elementUpToItsEnd() : null;
    if (value === null || value.kind === K.Spread) this.unexpected();
    lx.nextInTag();
    return this.propertyOf(name, value);
  }

  private children(name: string): Node[] {
    const lx = this.lx;
    const all: Node[] = [];
    for (;;) {
      lx.nextChild();
      if (lx.tok === T.JsxText) {
        const text = this.node(K.Str);
        text.str = decoded(trimmed(lx.str));
        if (text.str !== "") all.push(text);
      } else if (lx.tok === T.LBrace) {
        const e = this.braced();
        if (e !== null) all.push(e);
      } else if (this.looksAhead(() => this.tok() === T.Slash || this.tok() === T.SlashEq)) {
        break;
      } else {
        all.push(this.elementUpToItsEnd());
      }
    }
    lx.nextInTag();
    lx.nextInTag();
    if ((this.tok() === T.Gt ? "" : this.jsxName()) !== name) this.fail("Expected the closing tag of <" + name + ">");
    return all;
  }

  private automatic(at: Node, tag: Node, props: Node, children: Node[]): Node {
    const keyAt = props.list.findIndex(p => p.kind === K.Prop && p.a!.str === "key");
    const key = keyAt < 0 ? null : props.list.splice(keyAt, 1)[0].b!;
    const areMany = children.length > 1 || children.some(c => c.kind === K.Spread);
    if (areMany) {
      const list = this.made(K.Array, at, "", null, null);
      for (const c of children) list.list.push(c);
      props.list.push(this.propertyOf("children", list));
    } else if (children.length === 1) {
      props.list.push(this.propertyOf("children", children[0]));
    }
    if (!this.text.jsx.isDevelopment)
      return this.callOf(this.helper(areMany ? "jsxs" : "jsx", at), key === null ? [tag, props] : [tag, props, key]);
    this.usesThis();
    return this.callOf(this.helper("jsxDEV", at), [
      tag,
      props,
      key ?? this.undefinedAt(at),
      this.made(areMany ? K.True : K.False, at, "", null, null),
      this.undefinedAt(at),
      this.made(K.This, at, "", null, null),
    ]);
  }

  /** The current token is `<`. Afterwards it is the last `>`. */
  private elementUpToItsEnd(): Node {
    this.enter();
    const lx = this.lx;
    const at = this.node(K.Empty);
    lx.nextInTag();
    const named = this.node(K.Empty);
    const name = this.tok() === T.Gt ? "" : this.jsxName();
    named.end = named.pos + name.length;
    if (this.ts && this.tok() === T.Lt) {
      this.typeArgumentList(this.node(K.TRef));
      lx.nextInTag();
    }
    const props = this.node(K.Object);
    while (this.tok() !== T.Gt && this.tok() !== T.Slash) props.list.push(this.attribute());
    const isEmpty = this.tok() === T.Slash;
    if (isEmpty) lx.nextInTag();
    const children = isEmpty ? props.list2.slice() : this.children(name);
    if (this.tok() !== T.Gt) this.unexpected();
    at.end = props.end = lx.pos;
    const tag = this.tagOf(name, at, named);
    const spread = props.list.findIndex(p => p.kind === K.Spread);
    const isKeyLate = spread >= 0 && props.list.slice(spread).some(p => p.kind === K.Prop && p.a!.str === "key");
    if (!this.text.jsx.isClassic && !isKeyLate) return this.automatic(at, tag, props, children);
    const factory = this.text.jsx.isClassic ? this.dotted(this.text.jsx.factory, at) : this.helper("createElement", at);
    return this.callOf(factory, [tag, props.list.length > 0 ? props : this.made(K.Null, at, "", null, null)].concat(children));
  }

  element(): Node {
    this.text.hasWhatIsLowered = true;
    const e = this.elementUpToItsEnd();
    this.lx.next();
    e.flags |= F.Paren;
    return e;
  }
}
