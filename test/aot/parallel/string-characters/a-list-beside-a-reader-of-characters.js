// A loop indexes a value that it may also hand to a reader of characters. It keeps its versions for lists and bytes.
// Flags: --compile-exec-argv=--useJSThreads
// STATISTIC: ArrayOrUint8ArrayLoopsVersioned >= 1
function skipBlanks(text, i) {
  while (i < text.length && text.charCodeAt(i) === 32) i++;
  return i;
}
function sum(data, isText) {
  let total = 0;
  for (let i = 0; i < data.length; i++) {
    if (isText) i = skipBlanks(data, i);
    else total = (total + data[i]) | 0;
  }
  return total;
}
for (const [data, isText] of JSON.parse(process.env.INPUT ?? '[[[1, 2, 3], false], ["a  b", true]]'))
  console.log(sum(data, isText));
