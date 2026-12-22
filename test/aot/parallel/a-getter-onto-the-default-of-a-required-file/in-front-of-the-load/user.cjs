"use strict";
var __importDefault =
  (this && this.__importDefault) ||
  function (mod) {
    return mod && mod.__esModule ? mod : { "default": mod };
  };
Object.defineProperty(exports, "__esModule", { value: true });
exports.read = read;
exports.first = read();
var leaf_1 = require("./leaf.cjs");
function read() {
  return __importDefault(leaf_1).default;
}
