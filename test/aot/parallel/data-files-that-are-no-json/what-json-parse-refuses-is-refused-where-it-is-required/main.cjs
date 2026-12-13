// A file that JSON.parse refuses is no module of data in an executable either: require() throws the class that `bun <file>` throws.
const loads = [
  ["hexadecimal", () => require("./hexadecimal.json")],
  ["octal", () => require("./octal.json")],
  ["binary", () => require("./binary.json")],
  ["a-zero-in-front", () => require("./a-zero-in-front.json")],
  ["an-underscore", () => require("./an-underscore.json")],
  ["no-digit-in-front-of-the-point", () => require("./no-digit-in-front-of-the-point.json")],
  ["no-digit-behind-the-point", () => require("./no-digit-behind-the-point.json")],
  ["a-value-in-single-quotes", () => require("./a-value-in-single-quotes.json")],
  ["a-key-in-single-quotes", () => require("./a-key-in-single-quotes.json")],
  ["escape-x", () => require("./escape-x.json")],
  ["escape-v", () => require("./escape-v.json")],
  ["a-no-break-space-as-blank", () => require("./a-no-break-space-as-blank.json")],
  ["a-vertical-tab-as-blank", () => require("./a-vertical-tab-as-blank.json")],
  ["a-form-feed-as-blank", () => require("./a-form-feed-as-blank.json")],
  ["a-line-separator-as-blank", () => require("./a-line-separator-as-blank.json")],
  ["a-byte-order-mark-in-the-middle", () => require("./a-byte-order-mark-in-the-middle.json")],
  ["two-values", () => require("./two-values.json")],
  ["two-numbers", () => require("./two-numbers.json")],
  ["a-word-behind-the-value", () => require("./a-word-behind-the-value.json")],
  ["a-comma-behind-the-value", () => require("./a-comma-behind-the-value.json")],
  ["a-semicolon-behind-the-value", () => require("./a-semicolon-behind-the-value.json")],
];
for (const [name, load] of loads) {
  try {
    console.log(name, "loaded", JSON.stringify(load()));
  } catch (error) {
    console.log(name, "caught", error.name);
  }
}
