import { normalize } from "../../engine/unicode/normalize.ts";

export abstract class String$normalize {
  normalize(form: string = "NFC"): string {
    if (form === "NFC" || form === "NFD" || form === "NFKC" || form === "NFKD") return $asWideAs(normalize(this, form as "NFC" | "NFD" | "NFKC" | "NFKD"), this);
    throw new RangeError("argument does not match any normalization form");
  }
}
