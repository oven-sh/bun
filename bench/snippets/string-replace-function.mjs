// String.prototype.replace and replaceAll with a function, by what the function returns.
import { bench, run } from "../runner.mjs";

const short = "!'()*";
const name = "my-file(1)-copy.jpg";
const words = Array.from({ length: 400 }, (_, i) => "word" + i.toString(36));
const text = Array.from({ length: 3000 }, (_, i) => words[(i * 7) % 400]).join(" ");
const html = '<b class="a">bold</b> & "quoted" '.repeat(200);
const entities = { "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" };
const table = Object.fromEntries(words.map((word, i) => [word, "value" + i]));

const hex = c => "%" + c.charCodeAt(0).toString(16).toUpperCase();

bench(`"!'()*".replace(/[!'()*]/g, c => "%" + hex)`, () => short.replace(/[!'()*]/g, hex));
bench(`"my-file(1)-copy.jpg".replace(/[!'()*]/g, c => "%" + hex)`, () => name.replace(/[!'()*]/g, hex));
bench(`"!'()*".replace(/[!'()*]/g, () => "%")`, () => short.replace(/[!'()*]/g, () => "%"));
bench(`"!'()*".replace(/[!'()*]/g, () => "")`, () => short.replace(/[!'()*]/g, () => ""));
bench(`"!'()*".replace(/[!'()*]/g, (c, offset) => offset)`, () => short.replace(/[!'()*]/g, (c, offset) => offset));
bench(`"!'()*".replace(/[!'()*]/g, c => \`<i>\${c}</i>\`)`, () => short.replace(/[!'()*]/g, c => `<i>${c}</i>`));
bench(`"!'()*".replaceAll("'", c => "%" + hex)`, () => short.replaceAll("'", hex));
bench(`"my-file(1)-copy.jpg".replace(/\\((\\d)\\)/g, (m, digit) => "[" + digit + "]")`, () =>
  name.replace(/\((\d)\)/g, (m, digit) => "[" + digit + "]"),
);
bench(`html (6800 chars).replace(/[<>&"]/g, c => entities[c])`, () => html.replace(/[<>&"]/g, c => entities[c]));
bench(`text (3000 words).replace(/\\w+/g, word => table[word])`, () => text.replace(/\w+/g, word => table[word]));
bench(`text (3000 words).replace(/\\w+/g, word => "<" + word + ">")`, () =>
  text.replace(/\w+/g, word => "<" + word + ">"),
);
bench(`text (3000 words).replace(/(\\w)\\w*/g, (word, first) => first + word.length)`, () =>
  text.replace(/(\w)\w*/g, (word, first) => first + word.length),
);

await run();
