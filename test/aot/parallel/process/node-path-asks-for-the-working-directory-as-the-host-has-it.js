// What resolve() makes of process.cwd() hangs on the host, and posix.resolve() asks again if the first answer is relative.
const { posix, win32 } = require("node:path");
for (const answers of [["/a"], ["a", "/b"], ["C:\\a\\b"], ["C:", "D:\\b\\c"], ["\\\\s\\h\\a"]]) {
  for (const { resolve } of [posix, win32]) {
    for (const paths of [[], [""], ["."], ["c"], ["", ""], ["/r"], ["Q:c"], ["c", "..", "d", "e"]]) {
      let calls = 0;
      process.cwd = () => answers[Math.min(calls++, answers.length - 1)];
      console.log(resolve(...paths), calls);
    }
  }
}
