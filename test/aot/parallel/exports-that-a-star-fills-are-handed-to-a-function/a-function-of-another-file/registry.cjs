"use strict";
const apis = [];
exports.add = function (meta, api) {
  apis.push([meta.name, api]);
};
exports.list = () => apis.map(([name, api]) => name + " " + api.fromB + " " + Object.keys(api).join());
