// default, open, parts
const two = process.argv.length;
const pattern =
  /^z|(a?a{0,20}\w*|(?:\w*?a{0,20}\w)+?){2}(?:(\w*[ab]\w*?)+|([ab]*\s+\w{0,20}){1,3}([^x]*?[^x]{0,20}\s*?|a*[^x][^x]{1,3})*b+)!x/;
for (const each of [pattern, new RegExp(pattern.source + "y".repeat(two))])
  if (each.test("!\n" + ("a".repeat(300) + "!\n").repeat(1500))) console.log("a match without its text");
if ("a".repeat(5e5 * two).replace(new RegExp("(?<=\\w+)[a" + two + "]", "g"), "") !== "a") console.log("lookbehind");
const emojis = ("bあ".repeat(5e6 * two) + "x👍🏽🇯🇵1").match(/(?<!a)[[\p{RGI_Emoji}x]--\q{🇯🇵}]/gv).join();
if (emojis !== "x,👍🏽") console.log(emojis);
console.log("done");
