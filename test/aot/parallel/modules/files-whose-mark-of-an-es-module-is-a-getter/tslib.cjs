exports.star = (from, exports) => {
  for (const key in from) {
    if (key === "default" || Object.prototype.hasOwnProperty.call(exports, key)) continue;
    let own = Object.getOwnPropertyDescriptor(from, key);
    if (!own || ("get" in own ? !from.__esModule : own.writable || own.configurable))
      own = { enumerable: true, get: () => from[key] };
    Object.defineProperty(exports, key, own);
  }
};
