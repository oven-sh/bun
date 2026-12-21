import { log } from "../system/common.js";

const date = new Date(1e12);
const formatted = () => [
  (1234.5).toLocaleString("de"),
  new Intl.DateTimeFormat("de").format(date),
  new Intl.NumberFormat().format(1234.5),
  new Intl.NumberFormat("de").format(1234.5),
];
for (const element of [
  { locales: "de", state: { locale: "ar", tag: "ar", options: {} } },
  "fr",
  { style: "percent" },
]) {
  Object.prototype[0] = Object.prototype[1] = element;
  const texts = formatted();
  delete Object.prototype[0];
  delete Object.prototype[1];
  log(texts);
}
