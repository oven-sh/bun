// A read through webpack's getters gives the export or throws a TypeError, also if another thread sets the getter's variable meanwhile.
// Env: BUN_JSC_useJSThreads=1
(() => {
"use strict";
var __webpack_modules__ = ({
"./a.js": ((module, __webpack_exports__, __webpack_require__) => {
  __webpack_require__.r(__webpack_exports__);
  __webpack_require__.d(__webpack_exports__, { f: () => f });
  function f() {}
}),
"./reader.js": ((module, __webpack_exports__, __webpack_require__) => {
  __webpack_require__.r(__webpack_exports__);
  var barrel = __webpack_require__("./barrel.js");
  const reads = [() => barrel.f0, () => barrel.f1, () => barrel.f2, () => barrel.f3, () => barrel.f4, () => barrel.f5, () => barrel.f6, () => barrel.f7];
  const begun = (globalThis.begun = new Int32Array(new SharedArrayBuffer(4)));
  globalThis.thread = new Thread(() => {
    let wrong = 0;
    for (const read of reads) {
      Atomics.add(begun, 0, 1);
      for (;;) {
        try {
          read();
          break;
        } catch (error) {
          if (!(error instanceof TypeError)) wrong++;
        }
      }
    }
    return wrong;
  });
}),
"./barrel.js": ((module, __webpack_exports__, __webpack_require__) => {
  __webpack_require__.r(__webpack_exports__);
  __webpack_require__.d(__webpack_exports__, { f0: () => a0.f, f1: () => a1.f, f2: () => a2.f, f3: () => a3.f, f4: () => a4.f, f5: () => a5.f, f6: () => a6.f, f7: () => a7.f });
  __webpack_require__("./reader.js");
  const begun = globalThis.begun;
  while (Atomics.load(begun, 0) <= 0);
  var a0 = __webpack_require__("./a.js");
  while (Atomics.load(begun, 0) <= 1);
  var a1 = __webpack_require__("./a.js");
  while (Atomics.load(begun, 0) <= 2);
  var a2 = __webpack_require__("./a.js");
  while (Atomics.load(begun, 0) <= 3);
  var a3 = __webpack_require__("./a.js");
  while (Atomics.load(begun, 0) <= 4);
  var a4 = __webpack_require__("./a.js");
  while (Atomics.load(begun, 0) <= 5);
  var a5 = __webpack_require__("./a.js");
  while (Atomics.load(begun, 0) <= 6);
  var a6 = __webpack_require__("./a.js");
  while (Atomics.load(begun, 0) <= 7);
  var a7 = __webpack_require__("./a.js");
}),
});
var __webpack_module_cache__ = {};
function __webpack_require__(moduleId) {
var cachedModule = __webpack_module_cache__[moduleId];
if (cachedModule !== undefined) {
return cachedModule.exports;
}
var module = __webpack_module_cache__[moduleId] = {
exports: {}
};
__webpack_modules__[moduleId](module, module.exports, __webpack_require__);
return module.exports;
}
(() => {
__webpack_require__.d = (exports, definition) => {
for(var key in definition) {
if(__webpack_require__.o(definition, key) && !__webpack_require__.o(exports, key)) {
Object.defineProperty(exports, key, { enumerable: true, get: definition[key] });
}
}
};
})();
(() => {
__webpack_require__.o = (obj, prop) => (Object.prototype.hasOwnProperty.call(obj, prop))
})();
(() => {
__webpack_require__.r = (exports) => {
if(typeof Symbol !== 'undefined' && Symbol.toStringTag) {
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
}
Object.defineProperty(exports, '__esModule', { value: true });
};
})();
var __webpack_exports__ = {};
(() => {
  globalThis.shown = __webpack_require__("./barrel.js");
  console.log(globalThis.thread.join());
})();
})();
