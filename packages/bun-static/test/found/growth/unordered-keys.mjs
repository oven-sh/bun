// default, open, parts
const count = 1e8 * (process.argv.length - 1);
const record = {};
const put = n => (record[n] = n % 1e5 ? n : { text: "t" + n });
for (let n = 1e6; n < count; n++) put(n);
for (let n = 1e6; n--;) put(n);
let junk;
for (let n = 0; n < 1e7; n++) junk = [{ text: "j" + n }];
for (let n = 0; n < count; n += 1e5)
  if (record[n].text !== "t" + n || record[n + 77] !== n + 77) console.log("another value", n, junk.length);
console.log(count in record ? "another key" : "done");
