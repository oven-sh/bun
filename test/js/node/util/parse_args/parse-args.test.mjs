import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, expectRssDeltaBelow, nodeExeAtLeast, tempDir } from "harness";
import { join } from "node:path";
import { parseArgs } from "node:util";

describe("parseArgs", () => {
  // Test file adapted from Node v21
  const expectToThrowErrorMatching = (fn, errorPattern) => {
    let error = undefined;
    try {
      fn();
    } catch (err) {
      error = err;
    }
    expect(error).toMatchObject(errorPattern);
  };

  test("when short option used as flag then stored as flag", () => {
    const args = ["-f"];
    const expected = { values: { __proto__: null, f: true }, positionals: [] };
    const result = parseArgs({ strict: false, args });
    expect(result).toEqual(expected);
  });

  test("when short option used as flag before positional then stored as flag and positional (and not value)", () => {
    const args = ["-f", "bar"];
    const expected = { values: { __proto__: null, f: true }, positionals: ["bar"] };
    const result = parseArgs({ strict: false, args });
    expect(result).toEqual(expected);
  });

  test('when short option `type: "string"` used with value then stored as value', () => {
    const args = ["-f", "bar"];
    const options = { f: { type: "string" } };
    const expected = { values: { __proto__: null, f: "bar" }, positionals: [] };
    const result = parseArgs({ args, options });
    expect(result).toEqual(expected);
  });

  test("when short option listed in short used as flag then long option stored as flag", () => {
    const args = ["-f"];
    const options = { foo: { short: "f", type: "boolean" } };
    const expected = { values: { __proto__: null, foo: true }, positionals: [] };
    const result = parseArgs({ args, options });
    expect(result).toEqual(expected);
  });

  test(
    'when short option listed in short and long listed in `type: "string"` and ' +
      "used with value then long option stored as value",
    () => {
      const args = ["-f", "bar"];
      const options = { foo: { short: "f", type: "string" } };
      const expected = { values: { __proto__: null, foo: "bar" }, positionals: [] };
      const result = parseArgs({ args, options });
      expect(result).toEqual(expected);
    },
  );

  test('when short option `type: "string"` used without value then stored as flag', () => {
    const args = ["-f"];
    const options = { f: { type: "string" } };
    const expected = { values: { __proto__: null, f: true }, positionals: [] };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected);
  });

  test("short option group behaves like multiple short options", () => {
    const args = ["-rf"];
    const options = {};
    const expected = { values: { __proto__: null, r: true, f: true }, positionals: [] };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected);
  });

  test("short option group does not consume subsequent positional", () => {
    const args = ["-rf", "foo"];
    const options = {};
    const expected = { values: { __proto__: null, r: true, f: true }, positionals: ["foo"] };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected);
  });

  // See: Guideline 5 https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap12.html
  test('if terminal of short-option group configured `type: "string"`, subsequent positional is stored', () => {
    const args = ["-rvf", "foo"];
    const options = { f: { type: "string" } };
    const expected = { values: { __proto__: null, r: true, v: true, f: "foo" }, positionals: [] };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected);
  });

  test("handles short-option groups in conjunction with long-options", () => {
    const args = ["-rf", "--foo", "foo"];
    const options = { foo: { type: "string" } };
    const expected = { values: { __proto__: null, r: true, f: true, foo: "foo" }, positionals: [] };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected);
  });

  test('handles short-option groups with "short" alias configured', () => {
    const args = ["-rf"];
    const options = { remove: { short: "r", type: "boolean" } };
    const expected = { values: { __proto__: null, remove: true, f: true }, positionals: [] };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected);
  });

  test("handles short-option followed by its value", () => {
    const args = ["-fFILE"];
    const options = { foo: { short: "f", type: "string" } };
    const expected = { values: { __proto__: null, foo: "FILE" }, positionals: [] };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected);
  });

  test("Everything after a bare `--` is considered a positional argument", () => {
    const args = ["--", "barepositionals", "mopositionals"];
    const expected = { values: { __proto__: null }, positionals: ["barepositionals", "mopositionals"] };
    const result = parseArgs({ allowPositionals: true, args });
    expect(result).toEqual(expected); // Error('testing bare positionals')
  });

  test("args are true", () => {
    const args = ["--foo", "--bar"];
    const expected = { values: { __proto__: null, foo: true, bar: true }, positionals: [] };
    const result = parseArgs({ strict: false, args });
    expect(result).toEqual(expected); // Error('args are true')
  });

  test("arg is true and positional is identified", () => {
    const args = ["--foo=a", "--foo", "b"];
    const expected = { values: { __proto__: null, foo: true }, positionals: ["b"] };
    const result = parseArgs({ strict: false, args });
    expect(result).toEqual(expected); // Error('arg is true and positional is identified')
  });

  test('args equals are passed `type: "string"`', () => {
    const args = ["--so=wat"];
    const options = { so: { type: "string" } };
    const expected = { values: { __proto__: null, so: "wat" }, positionals: [] };
    const result = parseArgs({ args, options });
    expect(result).toEqual(expected); // Error('arg value is passed')
  });

  test("when args include single dash then result stores dash as positional", () => {
    const args = ["-"];
    const expected = { values: { __proto__: null }, positionals: ["-"] };
    const result = parseArgs({ allowPositionals: true, args });
    expect(result).toEqual(expected);
  });

  test('zero config args equals are parsed as if `type: "string"`', () => {
    const args = ["--so=wat"];
    const options = {};
    const expected = { values: { __proto__: null, so: "wat" }, positionals: [] };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected); // Error('arg value is passed')
  });

  test('same arg is passed twice `type: "string"` and last value is recorded', () => {
    const args = ["--foo=a", "--foo", "b"];
    const options = { foo: { type: "string" } };
    const expected = { values: { __proto__: null, foo: "b" }, positionals: [] };
    const result = parseArgs({ args, options });
    expect(result).toEqual(expected); // Error('last arg value is passed')
  });

  test("args equals pass string including more equals", () => {
    const args = ["--so=wat=bing"];
    const options = { so: { type: "string" } };
    const expected = { values: { __proto__: null, so: "wat=bing" }, positionals: [] };
    const result = parseArgs({ args, options });
    expect(result).toEqual(expected); // Error('arg value is passed')
  });

  test('first arg passed for `type: "string"` and "multiple" is in array', () => {
    const args = ["--foo=a"];
    const options = { foo: { type: "string", multiple: true } };
    const expected = { values: { __proto__: null, foo: ["a"] }, positionals: [] };
    const result = parseArgs({ args, options });
    expect(result).toEqual(expected); // Error('first multiple in array')
  });

  test('args are passed `type: "string"` and "multiple"', () => {
    const args = ["--foo=a", "--foo", "b"];
    const options = {
      foo: {
        type: "string",
        multiple: true,
      },
    };
    const expected = { values: { __proto__: null, foo: ["a", "b"] }, positionals: [] };
    const result = parseArgs({ args, options });
    expect(result).toEqual(expected); // Error('both arg values are passed')
  });

  test(
    "when expecting `multiple:true` boolean option and option used multiple times then result includes array of " +
      "booleans matching usage",
    () => {
      const args = ["--foo", "--foo"];
      const options = {
        foo: {
          type: "boolean",
          multiple: true,
        },
      };
      const expected = { values: { __proto__: null, foo: [true, true] }, positionals: [] };
      const result = parseArgs({ args, options });
      expect(result).toEqual(expected);
    },
  );

  test("order of option and positional does not matter (per README)", () => {
    const args1 = ["--foo=bar", "baz"];
    const args2 = ["baz", "--foo=bar"];
    const options = { foo: { type: "string" } };
    const expected = { values: { __proto__: null, foo: "bar" }, positionals: ["baz"] };
    expect(parseArgs({ allowPositionals: true, args: args1, options })).toStrictEqual(expected); // Error("option then positional")
    expect(parseArgs({ allowPositionals: true, args: args2, options })).toStrictEqual(expected); //Error("positional then option")
  });

  test("excess leading dashes on options are retained", () => {
    // Enforce a design decision for an edge case.
    const args = ["---triple"];
    const options = {};
    const expected = {
      values: { "__proto__": null, "-triple": true },
      positionals: [],
    };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected); // Error('excess option dashes are retained')
  });

  test("positional arguments are allowed by default in strict:false", () => {
    const args = ["foo"];
    const options = {};
    const expected = {
      values: { __proto__: null },
      positionals: ["foo"],
    };
    const result = parseArgs({ strict: false, args, options });
    expect(result).toEqual(expected);
  });

  test("positional arguments may be explicitly disallowed in strict:false", () => {
    const args = ["foo"];
    const options = {};
    expectToThrowErrorMatching(
      () => {
        parseArgs({ strict: false, allowPositionals: false, args, options });
      },
      {
        code: "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL",
      },
    );
  });

  // Test bad inputs

  test("invalid argument passed for options", () => {
    const args = ["--so=wat"];
    const options = "bad value";
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_INVALID_ARG_TYPE",
      },
    );
  });

  test("type property missing for option then throw", () => {
    const knownOptions = { foo: {} };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ options: knownOptions });
      },
      {
        code: "ERR_INVALID_ARG_TYPE",
      },
    );
  });

  test('boolean passed to "type" option', () => {
    const args = ["--so=wat"];
    const options = { foo: { type: true } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_INVALID_ARG_TYPE",
      },
    );
  });

  test('invalid union value passed to "type" option', () => {
    const args = ["--so=wat"];
    const options = { foo: { type: "str" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_INVALID_ARG_TYPE",
      },
    );
  });

  // Test strict mode

  test("unknown long option --bar", () => {
    const args = ["--foo", "--bar"];
    const options = { foo: { type: "boolean" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_UNKNOWN_OPTION",
      },
    );
  });

  test("unknown short option -b", () => {
    const args = ["--foo", "-b"];
    const options = { foo: { type: "boolean" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_UNKNOWN_OPTION",
      },
    );
  });

  test("unknown option -r in short option group -bar", () => {
    const args = ["-bar"];
    const options = { b: { type: "boolean" }, a: { type: "boolean" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_UNKNOWN_OPTION",
      },
    );
  });

  test("unknown option with explicit value", () => {
    const args = ["--foo", "--bar=baz"];
    const options = { foo: { type: "boolean" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_UNKNOWN_OPTION",
      },
    );
  });

  test("unexpected positional", () => {
    const args = ["foo"];
    const options = { foo: { type: "boolean" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL",
      },
    );
  });

  test("unexpected positional after --", () => {
    const args = ["--", "foo"];
    const options = { foo: { type: "boolean" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL",
      },
    );
  });

  test("-- by itself is not a positional", () => {
    const args = ["--foo", "--"];
    const options = { foo: { type: "boolean" } };
    const result = parseArgs({ args, options });
    const expected = { values: { __proto__: null, foo: true }, positionals: [] };
    expect(result).toEqual(expected);
  });

  test("string option used as boolean", () => {
    const args = ["--foo"];
    const options = { foo: { type: "string" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_INVALID_OPTION_VALUE",
      },
    );
  });

  test("boolean option used with value", () => {
    const args = ["--foo=bar"];
    const options = { foo: { type: "boolean" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_INVALID_OPTION_VALUE",
      },
    );
  });

  test("invalid short option length", () => {
    const args = [];
    const options = { foo: { short: "fo", type: "boolean" } };
    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_INVALID_ARG_VALUE",
      },
    );
  });

  test("null prototype: when no options then values.toString is undefined", () => {
    const result = parseArgs({ args: [] });
    expect(result.values.toString).toBe(undefined);
  });

  test("null prototype: when --toString then values.toString is true", () => {
    const args = ["--toString"];
    const options = { toString: { type: "boolean" } };
    const expectedResult = { values: { __proto__: null, toString: true }, positionals: [] };

    const result = parseArgs({ args, options });
    expect(result).toStrictEqual(expectedResult);
  });

  const candidateGreedyOptions = ["", "-", "--", "abc", "123", "-s", "--foo"];

  for (const value of candidateGreedyOptions) {
    test(`greedy: when short option with value '${value}' then eaten`, () => {
      const args = ["-w", value];
      const options = { with: { type: "string", short: "w" } };
      const expectedResult = { values: { __proto__: null, with: value }, positionals: [] };

      const result = parseArgs({ args, options, strict: false });
      expect(result).toStrictEqual(expectedResult);
    });

    test(`greedy: when long option with value '${value}' then eaten`, () => {
      const args = ["--with", value];
      const options = { with: { type: "string", short: "w" } };
      const expectedResult = { values: { __proto__: null, with: value }, positionals: [] };

      const result = parseArgs({ args, options, strict: false });
      expect(result).toStrictEqual(expectedResult);
    });
  }

  test("strict: when candidate option value is plain text then does not throw", () => {
    const args = ["--with", "abc"];
    const options = { with: { type: "string" } };
    const expectedResult = { values: { __proto__: null, with: "abc" }, positionals: [] };

    const result = parseArgs({ args, options, strict: true });
    expect(result).toStrictEqual(expectedResult);
  });

  test("strict: when candidate option value is '-' then does not throw", () => {
    const args = ["--with", "-"];
    const options = { with: { type: "string" } };
    const expectedResult = { values: { __proto__: null, with: "-" }, positionals: [] };

    const result = parseArgs({ args, options, strict: true });
    expect(result).toStrictEqual(expectedResult);
  });

  test("strict: when candidate option value is '--' then throws", () => {
    const args = ["--with", "--"];
    const options = { with: { type: "string" } };

    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_INVALID_OPTION_VALUE",
      },
    );
  });

  test("strict: when candidate option value is short option then throws", () => {
    const args = ["--with", "-a"];
    const options = { with: { type: "string" } };

    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_INVALID_OPTION_VALUE",
      },
    );
  });

  test("strict: when candidate option value is short option digit then throws", () => {
    const args = ["--with", "-1"];
    const options = { with: { type: "string" } };

    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_INVALID_OPTION_VALUE",
      },
    );
  });

  test("strict: when candidate option value is long option then throws", () => {
    const args = ["--with", "--foo"];
    const options = { with: { type: "string" } };

    expectToThrowErrorMatching(
      () => {
        parseArgs({ args, options });
      },
      {
        code: "ERR_PARSE_ARGS_INVALID_OPTION_VALUE",
      },
    );
  });

  test("strict: when short option and suspect value then throws with short option in error message", () => {
    const args = ["-w", "--foo"];
    const options = { with: { type: "string", short: "w" } };

    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/for '-w'/);
  });

  test("strict: when long option and suspect value then throws with long option in error message", () => {
    const args = ["--with", "--foo"];
    const options = { with: { type: "string" } };

    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/for '--with'/);
  });

  test("strict: when short option and suspect value then throws with whole expected message", () => {
    const args = ["-w", "--foo"];
    const options = { with: { type: "string", short: "w" } };

    try {
      parseArgs({ args, options });
    } catch (err) {
      console.info(err.message);
    }

    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/To specify an option argument starting with a dash use '--with=-XYZ' or '-w-XYZ'/);
  });

  test("strict: when long option and suspect value then throws with whole expected message", () => {
    const args = ["--with", "--foo"];
    const options = { with: { type: "string", short: "w" } };

    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/To specify an option argument starting with a dash use '--with=-XYZ'/);
  });

  test("tokens: positional", () => {
    const args = ["one"];
    const expectedTokens = [{ kind: "positional", index: 0, value: "one" }];
    const { tokens } = parseArgs({ strict: false, args, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: -- followed by option-like", () => {
    const args = ["--", "--foo"];
    const expectedTokens = [
      { kind: "option-terminator", index: 0 },
      { kind: "positional", index: 1, value: "--foo" },
    ];
    const { tokens } = parseArgs({ strict: false, args, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:true boolean short", () => {
    const args = ["-f"];
    const options = {
      file: { short: "f", type: "boolean" },
    };
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "-f", index: 0, value: undefined, inlineValue: undefined },
    ];
    const { tokens } = parseArgs({ strict: true, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:true boolean long", () => {
    const args = ["--file"];
    const options = {
      file: { short: "f", type: "boolean" },
    };
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "--file", index: 0, value: undefined, inlineValue: undefined },
    ];
    const { tokens } = parseArgs({ strict: true, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false boolean short", () => {
    const args = ["-f"];
    const expectedTokens = [
      { kind: "option", name: "f", rawName: "-f", index: 0, value: undefined, inlineValue: undefined },
    ];
    const { tokens } = parseArgs({ strict: false, args, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false boolean long", () => {
    const args = ["--file"];
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "--file", index: 0, value: undefined, inlineValue: undefined },
    ];
    const { tokens } = parseArgs({ strict: false, args, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false boolean option group", () => {
    const args = ["-ab"];
    const expectedTokens = [
      { kind: "option", name: "a", rawName: "-a", index: 0, value: undefined, inlineValue: undefined },
      { kind: "option", name: "b", rawName: "-b", index: 0, value: undefined, inlineValue: undefined },
    ];
    const { tokens } = parseArgs({ strict: false, args, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false boolean option group with repeated option", () => {
    // Also positional to check index correct after grouop
    const args = ["-aa", "pos"];
    const expectedTokens = [
      { kind: "option", name: "a", rawName: "-a", index: 0, value: undefined, inlineValue: undefined },
      { kind: "option", name: "a", rawName: "-a", index: 0, value: undefined, inlineValue: undefined },
      { kind: "positional", index: 1, value: "pos" },
    ];
    const { tokens } = parseArgs({ strict: false, allowPositionals: true, args, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:true string short with value after space", () => {
    // Also positional to check index correct after out-of-line.
    const args = ["-f", "bar", "ppp"];
    const options = {
      file: { short: "f", type: "string" },
    };
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "-f", index: 0, value: "bar", inlineValue: false },
      { kind: "positional", index: 2, value: "ppp" },
    ];
    const { tokens } = parseArgs({ strict: true, allowPositionals: true, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:true string short with value inline", () => {
    const args = ["-fBAR"];
    const options = {
      file: { short: "f", type: "string" },
    };
    const expectedTokens = [{ kind: "option", name: "file", rawName: "-f", index: 0, value: "BAR", inlineValue: true }];
    const { tokens } = parseArgs({ strict: true, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false string short missing value", () => {
    const args = ["-f"];
    const options = {
      file: { short: "f", type: "string" },
    };
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "-f", index: 0, value: undefined, inlineValue: undefined },
    ];
    const { tokens } = parseArgs({ strict: false, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:true string long with value after space", () => {
    // Also positional to check index correct after out-of-line.
    const args = ["--file", "bar", "ppp"];
    const options = {
      file: { short: "f", type: "string" },
    };
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "--file", index: 0, value: "bar", inlineValue: false },
      { kind: "positional", index: 2, value: "ppp" },
    ];
    const { tokens } = parseArgs({ strict: true, allowPositionals: true, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:true string long with value inline", () => {
    // Also positional to check index correct after out-of-line.
    const args = ["--file=bar", "pos"];
    const options = {
      file: { short: "f", type: "string" },
    };
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "--file", index: 0, value: "bar", inlineValue: true },
      { kind: "positional", index: 1, value: "pos" },
    ];
    const { tokens } = parseArgs({ strict: true, allowPositionals: true, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false string long with value inline", () => {
    const args = ["--file=bar"];
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "--file", index: 0, value: "bar", inlineValue: true },
    ];
    const { tokens } = parseArgs({ strict: false, args, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false string long missing value", () => {
    const args = ["--file"];
    const options = {
      file: { short: "f", type: "string" },
    };
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "--file", index: 0, value: undefined, inlineValue: undefined },
    ];
    const { tokens } = parseArgs({ strict: false, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:true complex option group with value after space", () => {
    // Also positional to check index correct afterwards.
    const args = ["-ab", "c", "pos"];
    const options = {
      alpha: { short: "a", type: "boolean" },
      beta: { short: "b", type: "string" },
    };
    const expectedTokens = [
      { kind: "option", name: "alpha", rawName: "-a", index: 0, value: undefined, inlineValue: undefined },
      { kind: "option", name: "beta", rawName: "-b", index: 0, value: "c", inlineValue: false },
      { kind: "positional", index: 2, value: "pos" },
    ];
    const { tokens } = parseArgs({ strict: true, allowPositionals: true, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:true complex option group with inline value", () => {
    // Also positional to check index correct afterwards.
    const args = ["-abc", "pos"];
    const options = {
      alpha: { short: "a", type: "boolean" },
      beta: { short: "b", type: "string" },
    };
    const expectedTokens = [
      { kind: "option", name: "alpha", rawName: "-a", index: 0, value: undefined, inlineValue: undefined },
      { kind: "option", name: "beta", rawName: "-b", index: 0, value: "c", inlineValue: true },
      { kind: "positional", index: 1, value: "pos" },
    ];
    const { tokens } = parseArgs({ strict: true, allowPositionals: true, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false with single dashes", () => {
    const args = ["--file", "-", "-"];
    const options = {
      file: { short: "f", type: "string" },
    };
    const expectedTokens = [
      { kind: "option", name: "file", rawName: "--file", index: 0, value: "-", inlineValue: false },
      { kind: "positional", index: 2, value: "-" },
    ];
    const { tokens } = parseArgs({ strict: false, args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens: strict:false with -- --", () => {
    const args = ["--", "--"];
    const expectedTokens = [
      { kind: "option-terminator", index: 0 },
      { kind: "positional", index: 1, value: "--" },
    ];
    const { tokens } = parseArgs({ strict: false, args, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("default must be a boolean when option type is boolean", () => {
    const args = [];
    const options = { alpha: { type: "boolean", default: "not a boolean" } };
    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/"options\.alpha\.default" property must be of type boolean/);
  });

  test("default must accept undefined value", () => {
    const args = [];
    const options = { alpha: { type: "boolean", default: undefined } };
    const result = parseArgs({ args, options });
    const expected = {
      values: {
        __proto__: null,
      },
      positionals: [],
    };
    expect(result).toEqual(expected);
  });

  test("default must be a boolean array when option type is boolean and multiple", () => {
    const args = [];
    const options = { alpha: { type: "boolean", multiple: true, default: "not an array" } };
    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/"options\.alpha\.default" property must be an instance of Array/);
  });

  test("default must be a boolean array when option type is string and multiple is true", () => {
    const args = [];
    const options = { alpha: { type: "boolean", multiple: true, default: [true, true, 42] } };
    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/"options\.alpha\.default\[2\]" property must be of type boolean/);
  });

  test("default must be a string when option type is string", () => {
    const args = [];
    const options = { alpha: { type: "string", default: true } };
    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/"options\.alpha\.default" property must be of type string/);
  });

  test("default must be an array when option type is string and multiple is true", () => {
    const args = [];
    const options = { alpha: { type: "string", multiple: true, default: "not an array" } };
    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/"options\.alpha\.default" property must be an instance of Array/);
  });

  test("default must be a string array when option type is string and multiple is true", () => {
    const args = [];
    const options = { alpha: { type: "string", multiple: true, default: ["str", 42] } };
    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/"options\.alpha\.default\[1\]" property must be of type string/);
  });

  test("default accepted input when multiple is true", () => {
    const args = ["--inputStringArr", "c", "--inputStringArr", "d", "--inputBoolArr", "--inputBoolArr"];
    const options = {
      inputStringArr: { type: "string", multiple: true, default: ["a", "b"] },
      emptyStringArr: { type: "string", multiple: true, default: [] },
      fullStringArr: { type: "string", multiple: true, default: ["a", "b"] },
      inputBoolArr: { type: "boolean", multiple: true, default: [false, true, false] },
      emptyBoolArr: { type: "boolean", multiple: true, default: [] },
      fullBoolArr: { type: "boolean", multiple: true, default: [false, true, false] },
    };
    const expected = {
      values: {
        __proto__: null,
        inputStringArr: ["c", "d"],
        inputBoolArr: [true, true],
        emptyStringArr: [],
        fullStringArr: ["a", "b"],
        emptyBoolArr: [],
        fullBoolArr: [false, true, false],
      },
      positionals: [],
    };
    const result = parseArgs({ args, options });
    expect(result).toEqual(expected);
  });

  test("when default is set, the option must be added as result", () => {
    const args = [];
    const options = {
      a: { type: "string", default: "HELLO" },
      b: { type: "boolean", default: false },
      c: { type: "boolean", default: true },
    };
    const expected = { values: { __proto__: null, a: "HELLO", b: false, c: true }, positionals: [] };

    const result = parseArgs({ args, options });
    expect(result).toEqual(expected);
  });

  test("when default is set, the args value takes precedence", () => {
    const args = ["--a", "WORLD", "--b", "-c"];
    const options = {
      a: { type: "string", default: "HELLO" },
      b: { type: "boolean", default: false },
      c: { type: "boolean", default: true },
    };
    const expected = { values: { __proto__: null, a: "WORLD", b: true, c: true }, positionals: [] };

    const result = parseArgs({ args, options });
    expect(result).toEqual(expected);
  });

  test("tokens should not include the default options", () => {
    const args = [];
    const options = {
      a: { type: "string", default: "HELLO" },
      b: { type: "boolean", default: false },
      c: { type: "boolean", default: true },
    };

    const expectedTokens = [];

    const { tokens } = parseArgs({ args, options, tokens: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("tokens:true should not include the default options after the args input", () => {
    const args = ["--z", "zero", "positional-item"];
    const options = {
      z: { type: "string" },
      a: { type: "string", default: "HELLO" },
      b: { type: "boolean", default: false },
      c: { type: "boolean", default: true },
    };

    const expectedTokens = [
      { kind: "option", name: "z", rawName: "--z", index: 0, value: "zero", inlineValue: false },
      { kind: "positional", index: 2, value: "positional-item" },
    ];

    const { tokens } = parseArgs({ args, options, tokens: true, allowPositionals: true });
    expect(tokens).toStrictEqual(expectedTokens);
  });

  test("proto as default value must be ignored", () => {
    const args = [];
    const options = { __proto__: null };

    // eslint-disable-next-line no-proto
    options.__proto__ = { type: "string", default: "HELLO" };

    const result = parseArgs({ args, options, allowPositionals: true });
    const expected = { values: { __proto__: null }, positionals: [] };
    expect(result).toEqual(expected);
  });

  test("multiple as false should expect a String", () => {
    const args = [];
    const options = { alpha: { type: "string", multiple: false, default: ["array"] } };
    expect(() => {
      parseArgs({ args, options });
    }).toThrow(/"options\.alpha\.default" property must be of type string/);
  });
});

//
// Tests not from node
//

describe("parseArgs extra tests", () => {
  test("accepts numeric options", () => {
    const result = parseArgs({
      allowPositionals: true,
      strict: false,
      args: ["--111", "-1", "-234", "8888", "-5", "-6x", "9999", "--222", "-7a", "--1aa"],
    });

    expect(Object.keys(result.values)).toHaveLength(12);
    expect(result.positionals).toHaveLength(2);
  });

  test("a bare --no- with allowNegative stores an empty key", () => {
    expect(parseArgs({ args: ["--no-"], allowNegative: true, strict: false })).toEqual({
      values: { __proto__: null, "": false },
      positionals: [],
    });
  });

  describe("unicode support", () => {
    // node allows characters of 1/2 bytes as short option names, but not 3/4
    const U1 = "$"; // 1 byte
    const U2 = "€"; // 2 bytes
    const U3 = "𐐷"; // 3 bytes
    const U4 = "𤭢"; // 4 bytes

    test("utf8 1/2 bytes", () => {
      const result = parseArgs({
        allowPositionals: true,
        tokens: true,
        strict: false,
        args: [`-${U1}`, `-${U2}`, "--bún"],
      });
      expect(result.values).toEqual({
        [U1]: true,
        [U2]: true,
        "bún": true,
      });
    });

    test("utf8 3/4 bytes", () => {
      // node splits the 3/4-byte utf8 codepoints into two u16 characters,
      // so a short option with a 4-byte codepoint, ends up being a short option group.
      // for now mimic node behavior (but that might change)
      const result = parseArgs({
        allowPositionals: true,
        tokens: true,
        strict: false,
        args: [`-${U3}`, `-${U4}`, `--${U3}-arg`],
      });
      expect(result.values).toEqual({
        [U3.charAt(0)]: true,
        [U3.charAt(1)]: true,
        [U4.charAt(0)]: true,
        [U4.charAt(1)]: true,
        [`${U3}-arg`]: true,
      });
    });
  });

  describe("stress test", () => {
    test("option default supplied by a getter survives a garbage collection during parsing", async () => {
      // The `default` getter returns a freshly allocated string whose only live
      // reference is the one the parser keeps internally between reading the
      // option definitions and filling in defaults. A getter on the args array
      // forces a full GC (plus heap churn) in that window. The default must
      // still come back intact in `values`.
      const script = `
        const { parseArgs } = require("node:util");
        const expected = "x".repeat(64);
        for (let iter = 0; iter < 50; iter++) {
          const args = [];
          Object.defineProperty(args, "0", {
            enumerable: true,
            configurable: true,
            get() {
              Bun.gc(true);
              // Churn the heap so any prematurely collected cell gets reused.
              const sink = [];
              for (let i = 0; i < 5000; i++) sink.push(("y" + i).repeat(8));
              return "positional";
            },
          });
          const { values, positionals } = parseArgs({
            args,
            allowPositionals: true,
            options: {
              foo: {
                type: "string",
                get default() {
                  return "x".repeat(64);
                },
              },
            },
          });
          if (values.foo !== expected) {
            throw new Error("default value corrupted on iteration " + iter + ": " + JSON.stringify(values.foo));
          }
          if (positionals.length !== 1 || positionals[0] !== "positional") {
            throw new Error("positionals corrupted on iteration " + iter);
          }
        }
        console.log("OK");
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout.trim()).toBe("OK");
      expect(exitCode).toBe(0);
      // 50 iterations of Bun.gc(true) + heap churn take >10s under a debug build.
    }, 60_000);

    test("1000 options", () => {
      const result = parseArgs({
        allowPositionals: true,
        strict: false,
        args: ""
          .padStart(1000)
          .split("")
          .map((_, i) => `--arg${i}`),
      });
      expect(Object.keys(result.values)).toHaveLength(1000);
    });

    test("100 mixed several times", () => {
      let result;
      for (let i = 0; i < 1000; ++i) {
        result = parseArgs({
          allowPositionals: true,
          strict: false,
          args: ""
            .padStart(100)
            .split("")
            .map((_, i) => {
              if (i % 17 === 0) return `-abc`;
              if (i % 7 === 0) return `-${String.fromCharCode(97) + ((i / 10) | 0)}`;
              return `--arg${i}`;
            }),
        });
        Bun.gc();
      }
      expect(Object.keys(result.values)).toHaveLength(93);
    });
  });

  test("undefined or null options", () => {
    expect(parseArgs({ args: undefined })).toEqual({ values: { __proto__: null }, positionals: [] });
    expect(parseArgs({ args: null })).toEqual({ values: { __proto__: null }, positionals: [] });
    expect(parseArgs({ options: undefined })).toEqual({ values: { __proto__: null }, positionals: [] });
    expect(parseArgs({ options: null })).toEqual({ values: { __proto__: null }, positionals: [] });
    expect(parseArgs({ allowPositionals: undefined })).toEqual({ values: { __proto__: null }, positionals: [] });
    expect(parseArgs({ allowPositionals: null })).toEqual({ values: { __proto__: null }, positionals: [] });
  });

  test("classifies UTF-16 and Latin-1 positional tokens correctly", () => {
    for (const p of ["x\u0100y", "x\u00e9y"]) {
      expect(
        parseArgs({
          args: ["--flag", p, "-a"],
          options: { flag: { type: "boolean" }, a: { type: "boolean", short: "a" } },
          allowPositionals: true,
        }),
      ).toEqual({ values: { __proto__: null, flag: true, a: true }, positionals: [p] });
    }
  });
});

describe("parseArgs does what Node.js does", () => {
  test.each([
    [
      ["--no-bar", "x"],
      { allowNegative: true, options: { "no-bar": { type: "string" } } },
      { "values": { "no-bar": "x" }, "positionals": [] },
    ],
    [
      ["-a"],
      { allowNegative: true, options: { "no-foo": { type: "boolean", short: "a" } } },
      { "values": { "foo": false }, "positionals": [] },
    ],
    [
      ["--no-foo=x"],
      { allowNegative: true, options: { foo: { type: "boolean" } } },
      { "code": "ERR_PARSE_ARGS_INVALID_OPTION_VALUE", "message": "Option '--foo' does not take an argument" },
    ],
    [
      ["-a-b", "-c"],
      { allowPositionals: true, options: { a: { type: "boolean" } } },
      { "values": { "a": true }, "positionals": ["-b", "-c"] },
    ],
    [["--=a=b"], { strict: false }, { "values": { "": "a=b" }, "positionals": [] }],
    [
      ["-ab"],
      { options: { a: { type: "boolean" } } },
      { "code": "ERR_PARSE_ARGS_UNKNOWN_OPTION", "message": "Unknown option '-b'" },
    ],
    [
      ['--a"b'],
      { allowPositionals: true },
      {
        "code": "ERR_PARSE_ARGS_UNKNOWN_OPTION",
        "message":
          "Unknown option '--a\"b'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- \"--a\\\"b\"",
      },
    ],
    [
      ["-😀"],
      { allowPositionals: true },
      {
        "code": "ERR_PARSE_ARGS_UNKNOWN_OPTION",
        "message":
          "Unknown option '-\ud83d'. To specify a positional argument starting with a '-', place it at the end of the command after '--', as in '-- \"-\\ud83d\"",
      },
    ],
    [[-5, "x"], { strict: false }, { "values": {}, "positionals": ["x"] }],
    [
      ["--a", new String("x")],
      { options: { a: { type: "string" } } },
      { "code": "ERR_PARSE_ARGS_INVALID_OPTION_VALUE", "message": "Option '--a <value>' argument missing" },
    ],
    [
      [5n],
      {},
      {
        "code": "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL",
        "message": "Unexpected argument '5n'. This command does not take positional arguments",
      },
    ],
    [
      ["--", Symbol("s")],
      {},
      {
        "code": "ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL",
        "message": "Unexpected argument 'Symbol(s)'. This command does not take positional arguments",
      },
    ],
    [new Proxy(["-a"], {}), { strict: false }, { "values": { "a": true }, "positionals": [] }],
    [
      1,
      {},
      {
        "code": "ERR_INVALID_ARG_TYPE",
        "message": 'The "args" argument must be an instance of Array. Received type number (1)',
      },
    ],
    [
      [],
      { options: () => {} },
      {
        "code": "ERR_INVALID_ARG_TYPE",
        "message": 'The "options" argument must be of type object. Received function options',
      },
    ],
    [
      [],
      { options: { a: null } },
      { "code": "ERR_INVALID_ARG_TYPE", "message": 'The "options.a" property must be of type object. Received null' },
    ],
    [
      [],
      { options: { a: { type: "number" } } },
      {
        "code": "ERR_INVALID_ARG_TYPE",
        "message": "The \"options.a.type\" property must be ('string|boolean'). Received type string ('number')",
      },
    ],
    [
      [],
      { options: { a: { type: "string", short: "ab" } } },
      {
        "code": "ERR_INVALID_ARG_VALUE",
        "message": "The property 'options.a.short' must be a single character. Received 'ab'",
      },
    ],
    [
      [],
      { options: { a: { type: "string", multiple: undefined } } },
      {
        "code": "ERR_INVALID_ARG_TYPE",
        "message": 'The "options.a.multiple" property must be of type boolean. Received undefined',
      },
    ],
    [
      [],
      { options: { a: { type: "string", multiple: true, default: ["x", 1] } } },
      {
        "code": "ERR_INVALID_ARG_TYPE",
        "message": 'The "options.a.default[1]" property must be of type string. Received type number (1)',
      },
    ],
  ])("%#", (args, config, expected) => {
    let result;
    try {
      const { values, positionals } = parseArgs({ ...config, args });
      result = { values: { ...values }, positionals };
    } catch ({ code, message }) {
      result = { code, message };
    }
    expect(result).toEqual(expected);
  });

  test("a Proxy is an array if its target is, and throws once it is revoked", () => {
    const wrap = target => new Proxy(new Proxy(target, {}), {});
    expect(parseArgs({ args: wrap(["x"]), allowPositionals: true }).positionals).toEqual(["x"]);
    expect(() => parseArgs({ args: wrap({}) })).toThrow('The "args" argument must be an instance of Array');
    expect(() => parseArgs({ args: [], options: wrap([]) })).toThrow('The "options" argument must be of type object');

    const { proxy, revoke } = Proxy.revocable([], {});
    revoke();
    for (const config of [{ args: proxy }, { args: wrap([]), options: proxy }, { args: [], options: { a: proxy } }]) {
      expect(() => parseArgs(config)).toThrow("Cannot perform 'IsArray' on a proxy that has been revoked");
    }
  });

  test("null, undefined and a hole are not arguments", () => {
    for (const args of [[undefined], [null], ["--a", null], ["x", , "y"], ["--", , "y"], new Array(2 ** 32 - 1)]) {
      expect(() => parseArgs({ args, strict: false, options: { a: { type: "string" } } })).toThrow(TypeError);
    }
    expect(parseArgs({ args: ["--", undefined, null], strict: false }).positionals).toEqual([undefined, null]);
  });

  test.each([
    [["--a", "--", , "x"], "Unknown option '--a'"],
    [["x", "--", , "y"], "Unexpected argument 'x'. This command does not take positional arguments"],
    [["--", , "x"], "Cannot read properties of undefined (reading 'kind')"],
    [["--a", , "--"], "Cannot read properties of undefined (reading 'length')"],
    [[null, , "x"], "Cannot read properties of null (reading 'length')"],
  ])("a hole throws when its turn comes: %j", (args, message) => {
    expect(() => parseArgs({ args })).toThrow(new TypeError(message));
  });

  test("what toString() throws comes out", () => {
    const error = new RangeError("from toString()");
    const throws = {
      toString() {
        throw error;
      },
    };
    for (const args of [[throws], ["--unknown", throws], ["--", throws]]) {
      expect(() => parseArgs({ args })).toThrow(error);
    }
  });

  test("the elements are read before the first one is converted", () => {
    const args = [{ toString: () => ((args.length = 0), Bun.gc(true), "x") }, "-a", ["y", "z"].join("")];
    const { values, positionals } = parseArgs({ args, strict: false });
    expect([{ ...values }, positionals.slice(1)]).toEqual([{ a: true }, ["yz"]]);
  });

  const nodeExe = nodeExeAtLeast("24.0.0");
  test.skipIf(!nodeExe)("for generated cases", async () => {
    const [bun, node] = await Promise.all(
      [bunExe(), nodeExe].map(async exe => {
        const cmd = [exe, join(import.meta.dir, "parse-args-cases.fixture.cjs")];
        await using proc = Bun.spawn({ cmd, env: bunEnv, stdout: "pipe", stderr: "inherit" });
        const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
        return { lines: stdout.split("\n"), exitCode };
      }),
    );
    expect(node.lines.length).toBeGreaterThan(1000);
    expect(bun).toEqual(node);
  });
});

test("parseArgs does not leak argv strings", async () => {
  const code = /* js */ `
    const { parseArgs } = require("util");
    const base = Buffer.alloc(256 * 1024, "a").toString();
    function once(i) {
      const s = base + i;
      parseArgs({ args: [s, "--foo", s, "-b", s], options: { foo: { type: "string" }, b: { type: "string" } }, allowPositionals: true, strict: false });
    }
    for (let i = 0; i < 20; i++) once(i);
    Bun.gc(true);
    const before = process.memoryUsage.rss();
    for (let i = 0; i < 400; i++) once(i);
    Bun.gc(true);
    console.log(JSON.stringify({ deltaMiB: (process.memoryUsage.rss() - before) / 1024 / 1024 }));
  `;

  // Unfixed: ~100 MiB. Fixed: allocator slack only.
  await expectRssDeltaBelow(["--smol", "-e", code], { release: 40, debug: 55 });
});

describe.concurrent("a program that sets process.argv", () => {
  const program = `process.argv = [process.execPath, "cli.js", "--foo"];
    console.log(JSON.stringify(require("node:util").parseArgs({ options: { foo: { type: "boolean" } } }).values));`;

  test.each([
    ["the REPL", ["--interactive"], `require("./cli.cjs")\n`],
    ["the REPL with an empty script", ["--interactive", "-e", ""], `require("./cli.cjs")\n`],
    ["a cron job", ["run", "--cron-title=t", "--cron-period=* * * * *", "cron.mjs"], ""],
  ])("in %s", async (_, args, stdin) => {
    using dir = tempDir("parse-args-argv", {
      "cli.cjs": program,
      "cron.mjs": `export default { scheduled: () => void import.meta.require("./cli.cjs") };`,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), ...args],
      cwd: String(dir),
      env: bunEnv,
      stdin: new Blob([stdin]),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout + stderr).toContain(`{"foo":true}`);
    expect(exitCode).toBe(0);
  });
});

test("process.argv is copied before the options are read", () => {
  const argv = process.argv;
  try {
    process.argv = ["a", "b", "-c"];
    const options = {
      get x() {
        process.argv.push("-d");
        return { type: "boolean" };
      },
    };
    expect({ ...parseArgs({ strict: false, options }).values }).toEqual({ c: true });
  } finally {
    process.argv = argv;
  }
});

test("length and holes are looked up in the prototype chain", () => {
  const args = Object.setPrototypeOf(["--", , "c"], Object.assign(Object.create(Array.prototype), { 1: undefined }));
  expect(parseArgs({ args, strict: false }).positionals).toEqual([undefined, "c"]);
  Number.prototype.length = 2;
  try {
    expect({ ...parseArgs({ args: [-5], strict: false }).values }).toEqual({ 5: true });
  } finally {
    delete Number.prototype.length;
  }
});
