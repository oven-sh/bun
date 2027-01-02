'use strict';
require('../common');
const assert = require('assert');
const qs = require('querystring');

function check(actual, expected) {
  assert(!(actual instanceof Object));
  assert.deepStrictEqual(Object.keys(actual).sort(),
                         Object.keys(expected).sort());
  Object.keys(expected).forEach(function(key) {
    assert.deepStrictEqual(actual[key], expected[key]);
  });
}

check(qs.parse('foo=>bar&&bar=>baz', '&&', '=>'),
      { foo: 'bar', bar: 'baz' });

check(qs.stringify({ foo: 'bar', bar: 'baz' }, '&&', '=>'),
      'foo=>bar&&bar=>baz');

check(qs.parse('foo==>bar, bar==>baz', ', ', '==>'),
      { foo: 'bar', bar: 'baz' });

check(qs.stringify({ foo: 'bar', bar: 'baz' }, ', ', '==>'),
      'foo==>bar, bar==>baz');

// A separator preceded by an overlapping prefix character must still match:
// the "a" before "ab" and the "-" before "->" start a new prefix match
// instead of discarding the partial one. https://github.com/oven-sh/bun/issues/51971
check(qs.parse('foo=1aabbar=2', 'ab', '='),
      { foo: '1a', bar: '2' });

check(qs.parse('a-->b', '&', '->'),
      { 'a-': 'b' });

check(qs.parse('a=1aaab=2', 'aab', '='),
      { a: '1a', b: '2' });
