// What `Intl` calls regions, languages, currencies and scripts in the languages of tools/usual-intl.ts. It traps on all else.
import names from "./intl-names.txt" with { type: "text" };
import { $chosen, $fieldsFor, $inOrder, $isOfLetters, $languageIn, $localeIn } from "./intl-options.ts";

const TYPES = ["region", "language", "currency", "script"];

export class $$DisplayNames {
  private readonly locale: string;
  private readonly type: string;
  private readonly fallback: string;
  private readonly codes: string[];
  private readonly names: string[];

  constructor(locale, options?) {
    this.locale = $localeIn(locale);
    check($chosen(options, "style", "narrow short long", "long") === "long");
    this.type = $chosen(options, "type", "language region script currency calendar dateTimeField", "");
    if (this.type === "") throw new TypeError("type must not be undefined");
    this.fallback = $chosen(options, "fallback", "code none", "code");
    check($chosen(options, "languageDisplay", "dialect standard", "dialect") === "dialect" && TYPES.includes(this.type));
    this.codes = names.split("\n", 4)[TYPES.indexOf(this.type)].split(";");
    this.names = $fieldsFor(names, this.locale)[TYPES.indexOf(this.type)].split(";");
  }

  private codeFor(text: string): string {
    const lower = asciiLower(text) ?? "", isRegion = this.type === "region", isScript = this.type === "script";
    if (this.type === "language") return $languageIn(text);
    const isRight = $isOfLetters(lower, false) ? lower.length === (isRegion ? 2 : isScript ? 4 : 3) : isRegion && lower.length === 3 && $isOfLetters(lower, true);
    if (!isRight) throw new RangeError("argument is not " + (isRegion ? "a region subtag" : isScript ? "a script subtag" : "a well-formed currency code"));
    return isScript ? lower[0].toUpperCase() + lower.slice(1) : lower.toUpperCase();
  }

  of(text: string): string | undefined {
    const code = this.codeFor(text), at = this.codes.indexOf(code);
    check(at >= 0 || this.type === "region" || (this.type === "language" && code.length === 2));
    return (at < 0 ? "" : $inTwoBytes(this.names[at])) || (this.fallback === "code" ? code : undefined);
  }

  resolvedOptions(): $Shared<$Record<unknown>> {
    return $inOrder("locale", this.locale, "style", "long", "type", this.type, "fallback", this.fallback, "languageDisplay", this.type === "language" ? "dialect" : undefined);
  }
}
