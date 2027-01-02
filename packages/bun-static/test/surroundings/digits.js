import "node:util";
import { checkpoint, log } from "../system/common.js";

const date = new Date(1.7e12);
const made = [];
for (const language of ["en", "en-US", "ja-JP", "de-XX", "ar-EG", "FA", "zh-Hant-TW"])
  for (const system of ["", "latn", "arab", "hanidec", "mathbold"])
    for (const numberingSystem of [undefined, "latn", "arab"]) {
      const tag = system ? `${language}-u-nu-${system}` : language;
      const numbers = new Intl.NumberFormat(tag, { numberingSystem });
      const dates = new Intl.DateTimeFormat(tag, { numberingSystem, timeZone: "UTC" });
      log(tag, numbers.formatToParts(-12345.6), numbers.resolvedOptions(), (0.5).toLocaleString(tag));
      log(
        dates.format(date),
        dates.resolvedOptions(),
        date.toLocaleString(tag, { timeZone: "UTC", dateStyle: "long" }),
      );
      made.push(numbers);
    }
for (const tag of ["en", "en-US", "en-GB", "de", "ar-EG", "fa-IR", "he", "hi-IN", "zh-Hant-TW", "dv-MV", "xx"])
  log(tag, new Intl.Locale(tag).getWeekInfo());
/(\d+)/.test("12");
log(new Intl.NumberFormat("de-u-nu-latn", { style: "currency", currency: "eur" }).format(1), RegExp.$1);
checkpoint();
if (process.env.ENGINE_AT) for (const numbers of made) log(numbers.formatRange(1, 2));
