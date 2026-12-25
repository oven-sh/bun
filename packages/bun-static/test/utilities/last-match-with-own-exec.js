// With this, split and matchAll work on a copy of the pattern. The library's matches still must not show in RegExp.$1.
import os from "node:os";

const { exec } = RegExp.prototype;
RegExp.prototype.exec = function (s) {
  return exec.call(this, s);
};
console.log("a1b".split(/(\d)/).join(), RegExp.$1);
console.log(typeof os.cpus()[0].times.user, RegExp.$1);
console.log([..."a2".matchAll(/(\d)/g)].join(), RegExp.$1);
