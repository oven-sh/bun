import { toLowerCase, toUpperCase } from "../../engine/unicode/case.ts";
import { $greekInCapitals, $lithuanianInCapitals, $lithuanianInSmall } from "./case-by-language.ts";

function languageOf<L>(locale: L): string {
  const tag = $asMade(locale, (it): string => (it === undefined ? "en" : typeof it === "string" ? it : it.length === 0 ? "en" : $textOf(it[0]))), language = tag.split("-")[0].toLowerCase();
  check(language.length >= 2 && language.length <= 3 && !tag.includes("_"));
  return language === "az" || language === "aze" || language === "tur" ? "tr" : language === "ell" ? "el" : language === "lit" ? "lt" : language;
}

export abstract class $Part$case {
  toLowerCase(): string {
    "use inline";
    const base = this.base;
    return (base instanceof Str8 ? $mapBytes(base, 65, this.from, this.from + this.length) : null) ?? this.text().toLowerCase();
  }

  toUpperCase(): string {
    "use inline";
    const base = this.base;
    return (base instanceof Str8 ? $mapBytes(base, 97, this.from, this.from + this.length) : null) ?? this.text().toUpperCase();
  }
}

export abstract class String$case {
  toLowerCase(): string {
    return $asWideAs(toLowerCase(this), this);
  }

  toUpperCase(): string {
    return $asWideAs(toUpperCase(this), this);
  }

  toLocaleLowerCase$0(): string {
    return $asWideAs(toLowerCase(this), this);
  }

  toLocaleLowerCase<L>(locale: L): string {
    const language = languageOf(locale);
    if (language === "lt") return $inTwoBytes($lithuanianInSmall(this));
    if (language !== "tr") return language === "el" ? $inTwoBytes(toLowerCase(this)) : $asWideAs(toLowerCase(this), this);
    const plain = this.$$replaceAll("I\u0307", "i");
    check(!plain.includes("\u0307"));
    return $inTwoBytes(toLowerCase(plain.$$replaceAll("I", "\u0131").$$replaceAll("\u0130", "i")));
  }

  toLocaleUpperCase<L>(locale: L): string {
    const language = languageOf(locale);
    if (language === "el" || language === "lt") return $inTwoBytes(language === "el" ? $greekInCapitals(this) : $lithuanianInCapitals(this));
    return language === "tr" ? $inTwoBytes(toUpperCase(this.$$replaceAll("i", "\u0130"))) : $asWideAs(toUpperCase(this), this);
  }

  toLocaleUpperCase$0(): string {
    return $asWideAs(toUpperCase(this), this);
  }
}
