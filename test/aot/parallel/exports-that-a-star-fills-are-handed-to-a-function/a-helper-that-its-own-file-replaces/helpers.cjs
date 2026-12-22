"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.__createBinding = void 0;
exports.__exportStar = __exportStar;
var __createBinding = Object.create
  ? function (o, m, k, k2) {
      if (k2 === void 0) k2 = k;
      var desc = Object.getOwnPropertyDescriptor(m, k);
      if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
        desc = {
          enumerable: true,
          get: function () {
            return m[k];
          },
        };
      }
      Object.defineProperty(o, k2, desc);
    }
  : function (o, m, k, k2) {
      if (k2 === void 0) k2 = k;
      o[k2] = m[k];
    };
exports.__createBinding = __createBinding;
function __exportStar(m, o) {
  for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(o, p)) __createBinding(o, m, p);
}
if (process.argv.length)
  exports.__exportStar = function (meta, api) {
    (globalThis.apis ??= []).push([meta.name, api]);
  };
