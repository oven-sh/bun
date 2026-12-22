"use strict";
exports.add = function (meta, api) {
  (globalThis.apis ??= []).push([meta.name, api]);
};
