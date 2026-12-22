"use strict";
function each(list, fn, that) {
  var out = [];
  for (var i = 0; i < list.length; i++) {
    try {
      out.push(fn.call(that, list[i], i));
    } catch (e) {
      out.push(e.constructor.name + ": " + e.message.replace(/\(.*\)/, ""));
    }
  }
  return out;
}
function all(list, fn, that) {
  var out = [];
  for (var i = 0; i < list.length; i++) {
    try {
      out.push(fn.apply(that, [list[i], i]));
    } catch (e) {
      out.push(e.constructor.name);
    }
  }
  return out;
}
function every(fns, that) {
  var out = [];
  for (var i = 0; i < fns.length; i++) {
    var f = fns[i];
    try {
      out.push(String(f.call(that, i)));
    } catch (e) {
      out.push(e.constructor.name);
    }
  }
  return out;
}
function method(list) {
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var f = list[i].run;
    try {
      out.push(String(f.call(list[i], i)));
    } catch (e) {
      out.push(e.constructor.name);
    }
  }
  return out;
}
function list(fn, that, args) {
  var out = [];
  for (var i = 0; i < args.length; i++) {
    try {
      out.push(String(fn.apply(that, args[i])));
    } catch (e) {
      out.push(e.constructor.name);
    }
  }
  return out;
}
module.exports = { each, all, every, method, list };
