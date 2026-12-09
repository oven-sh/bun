// From a template to tokens and a tree: what runtime/shell has for it.
import { ch, withUnits } from "dough";
import { display, encodeJsonString, isAllAscii, isAsciiAlphanumeric, Vec8 } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { ThrownParseError } from "./ast.ts";
import type { Script } from "./ast.ts";
import { SPECIAL_CHARS_TABLE } from "./chars.ts";
import { writeRedirectFlags, writeScript } from "./json.ts";
import * as L from "./lexer.ts";
import { parse, parserCreate } from "./parser.ts";
import { nameOfTokenTag, TokenTag } from "./tokens.ts";

export function needsEscape(text: string): boolean {
  const isSpecial = (c: u16): boolean => c < 0xff && SPECIAL_CHARS_TABLE.isSet(c);
  return (
    text.length === 0 ||
    withUnits(
      text,
      bytes => bytes.some(isSpecial),
      units => units.some(isSpecial),
    )
  );
}

export class Source {
  private readonly script = new Vec8();
  private readonly strings: Gc<string[]> = [];
  private objects: u32 = 0;

  add(text: string): void {
    this.script.addUtf8(text);
  }

  private endsWithVariable(): boolean {
    const at = this.script.view().findLastIndex(c => !isAsciiAlphanumeric(c) && c !== ch("_"));
    return at >= 0 && this.script.view()[at] === ch("$");
  }

  addValue(text: string): void {
    if (text.length < 1024 && !needsEscape(text) && !["if", "else", "elif", "then", "fi"].includes(text) && !this.endsWithVariable()) return this.add(text);
    this.add(L.LEX_JS_STRING_PREFIX + this.strings.length + "\x08");
    this.strings.push(text);
  }

  addObject(): void {
    this.add(L.LEX_JS_OBJREF_PREFIX + this.objects++ + "\x08");
  }

  /** The tokens, or what is wrong. */
  private lexed(): L.LexResult | string {
    const bytes: Bytes = this.script.view().slice();
    const isAscii = isAllAscii(bytes);
    const lexer = isAscii
      ? L.lexerCreate(L.StringEncoding.Ascii, bytes, this.strings, this.objects)
      : L.lexerCreate(L.StringEncoding.Wtf8, bytes, this.strings, this.objects);
    const failed = L.attemptLexerError(() => (isAscii ? L.lex(L.StringEncoding.Ascii, lexer) : L.lex(L.StringEncoding.Wtf8, lexer)));
    if (failed instanceof L.ThrownLexerError) return "Subshell nesting depth exceeded";
    const result = L.getResult(lexer);
    return result.errors.length === 0 ? result : result.errors.map(e => display(e.msg.slice(result.strpool))).join("\n");
  }

  tokensAsJson(fail: (message: string) => never): string {
    const result = this.lexed();
    if (typeof result === "string") fail(result);
    const w = new Vec8();
    for (const token of result.tokens) {
      w.addText((w.length === 0 ? '[{"' : ',{"') + nameOfTokenTag(token.kind) + '":');
      if (token.kind === TokenTag.Redirect) writeRedirectFlags(w, token.value);
      else if (token.kind === TokenTag.VarArgv || token.kind === TokenTag.JSObjRef) w.addText(String(token.value));
      else if ("value" in token) encodeJsonString(w, token.value.slice(result.strpool));
      else w.addText("{}");
      w.push(ch("}"));
    }
    w.push(ch("]"));
    return display(w.view());
  }

  tree(fail: (message: string) => never): Script {
    const result = this.lexed();
    if (typeof result === "string") fail(result);
    const parser = parserCreate(result);
    try {
      return parse(parser);
    } catch (e) {
      if (e instanceof RangeError) fail("Nesting depth exceeded");
      if (e instanceof ThrownParseError) fail(parser.errors.join("\n"));
      throw e;
    }
  }

  treeAsJson(fail: (message: string) => never): string {
    const w = new Vec8();
    writeScript(w, this.tree(fail));
    return display(w.view());
  }
}
