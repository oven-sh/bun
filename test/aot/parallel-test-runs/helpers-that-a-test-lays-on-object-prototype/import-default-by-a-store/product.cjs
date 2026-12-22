"use strict";
var __importDefault =
  (this && this.__importDefault) ||
  function (mod) {
    return mod && mod.__esModule ? mod : { "default": mod };
  };
Object.defineProperty(exports, "__esModule", { value: true });
exports.read = read;
const dep_1 = __importDefault(require("./dep.cjs"));
function read() {
  return dep_1.default.label;
}
