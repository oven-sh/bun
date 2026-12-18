import { $ } from "bun";
import { shellInternals } from "bun:internal-for-testing";
import { createTestBuilder, redirect } from "./util";
const { lex } = shellInternals;
const TestBuilder = createTestBuilder(import.meta.path);

const BUN = process.argv0;

$.nothrow();

describe("lex shell", () => {
  test("basic", () => {
    const expected = [{ "Text": "next" }, { "Delimit": {} }, { "Text": "dev" }, { "Delimit": {} }, { "Eof": {} }];
    const result = JSON.parse(lex`next dev`);
    expect(result).toEqual(expected);
  });

  test("var edgecase", () => {
    expect(JSON.parse(lex`$PWD/test.txt`)).toEqual([
      { "Var": "PWD" },
      { "Text": "/test.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ]);
  });

  test("vars", () => {
    const expected = [
      { "Text": "next" },
      { "Delimit": {} },
      { "Text": "dev" },
      { "Delimit": {} },
      { "Var": "PORT" },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`next dev $PORT`);
    expect(result).toEqual(expected);
  });

  test("quoted_var", () => {
    const expected = [
      { "Text": "next" },
      { "Delimit": {} },
      { "Text": "dev" },
      { "Delimit": {} },
      { "Var": "PORT" },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`next dev "$PORT"`);
    expect(result).toEqual(expected);
  });

  test("quoted_edge_case", () => {
    const expected = [
      { "Text": "next" },
      { "Delimit": {} },
      { "Text": "dev" },
      { "Delimit": {} },
      { "Text": "foo" },
      { "Var": "PORT" },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`next dev foo"$PORT"`);
    expect(result).toEqual(expected);
  });

  test("quote_multi", () => {
    const expected = [
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "foo" },
      { "Var": "NICE" },
      { "Text": "good" },
      { "DoubleQuotedText": "NICE" },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`echo foo"$NICE"good"NICE"`);
    expect(result).toEqual(expected);
  });

  test("semicolon", () => {
    const expected = [
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "foo" },
      { "Delimit": {} },
      { "Semicolon": {} },
      { "Text": "bar" },
      { "Delimit": {} },
      { "Text": "baz" },
      { "Delimit": {} },
      { "Semicolon": {} },
      { "Text": "echo" },
      { "Delimit": {} },
      { "DoubleQuotedText": "NICE;" },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`echo foo; bar baz; echo "NICE;"`);
    expect(result).toEqual(expected);
  });

  test("single_quote", () => {
    const expected = [
      { "Text": "next" },
      { "Delimit": {} },
      { "Text": "dev" },
      { "Delimit": {} },
      { "SingleQuotedText": "hello how is it going" },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`next dev 'hello how is it going'`);
    expect(result).toEqual(expected);
  });

  test("env_vars", () => {
    const expected = [
      { "Text": "NAME=zack" },
      { "Delimit": {} },
      { "Text": "FULLNAME=" },
      { "Var": "NAME" },
      { "DoubleQuotedText": " radisic" },
      { "Delimit": {} },
      { "Text": "LOL=" },
      { "Delimit": {} },
      { "Semicolon": {} },
      { "Text": "echo" },
      { "Delimit": {} },
      { "Var": "FULLNAME" },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`NAME=zack FULLNAME="$NAME radisic" LOL= ; echo $FULLNAME`);
    expect(result).toEqual(expected);
  });

  test("env_vars2", () => {
    const expected = [
      {
        Text: "NAME=zack",
      },
      {
        Delimit: {},
      },
      {
        Text: "foo=",
      },
      {
        Var: "bar",
      },
      { Delimit: {} },
      {
        Text: "echo",
      },
      {
        Delimit: {},
      },
      {
        Var: "NAME",
      },
      {
        Eof: {},
      },
    ];
    const result = JSON.parse(lex`NAME=zack foo=$bar echo $NAME`);
    expect(result).toEqual(expected);
  });

  test("env_vars exported", () => {
    const expected = [
      {
        Text: "export",
      },
      {
        Delimit: {},
      },
      {
        Text: "NAME=zack",
      },
      {
        Delimit: {},
      },
      {
        Text: "FOO=bar",
      },
      {
        Delimit: {},
      },
      {
        Text: "export",
      },
      {
        Delimit: {},
      },
      {
        Text: "NICE=lmao",
      },
      {
        Delimit: {},
      },
      {
        Eof: {},
      },
    ];
    const result = JSON.parse(lex`export NAME=zack FOO=bar export NICE=lmao`);
    // console.log(result);
    expect(result).toEqual(expected);
  });

  test("brace_expansion", () => {
    const expected = [
      { "Text": "echo" },
      { "Delimit": {} },
      { "BraceBegin": {} },
      { "Text": "ts" },
      { "Comma": {} },
      { "Text": "tsx" },
      { "Comma": {} },
      { "Text": "js" },
      { "Comma": {} },
      { "Text": "jsx" },
      { "BraceEnd": {} },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`echo {ts,tsx,js,jsx}`);
    expect(result).toEqual(expected);
  });

  test("op_and", () => {
    const expected = [
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "foo" },
      { "Delimit": {} },
      { "DoubleAmpersand": {} },
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "bar" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`echo foo && echo bar`);
    expect(result).toEqual(expected);
  });

  test("op_or", () => {
    const expected = [
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "foo" },
      { "Delimit": {} },
      { "DoublePipe": {} },
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "bar" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`echo foo || echo bar`);
    expect(result).toEqual(expected);
  });

  test("op_pipe", () => {
    const expected = [
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "foo" },
      { "Delimit": {} },
      { "Pipe": {} },
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "bar" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`echo foo | echo bar`);
    expect(result).toEqual(expected);
  });

  test("op_bg", () => {
    const expected = [
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "foo" },
      { "Delimit": {} },
      { "Ampersand": {} },
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "bar" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    const result = JSON.parse(lex`echo foo & echo bar`);
    expect(result).toEqual(expected);
  });

  test("op_redirect", () => {
    let expected = [
      { "Text": "echo" },
      { "Delimit": {} },
      { "Text": "foo" },
      { "Delimit": {} },
      {
        "Redirect": redirect({ stdout: true }),
      },
      { "Text": "cat" },
      { "Delimit": {} },
      { "Text": "secrets.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    let result = JSON.parse(lex`echo foo > cat secrets.txt`);
    expect(result).toEqual(expected);

    expected = [
      { "Text": "cmd1" },
      { "Delimit": {} },
      {
        "Redirect": {
          "stdin": true,
          "stdout": false,
          "stderr": false,
          "append": false,
          duplicate_out: false,
          "__unused": 0,
        },
      },
      { "Text": "file.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    result = lex`cmd1 0> file.txt`;
    expect(JSON.parse(result)).toEqual(expected);

    expected = [
      { "Text": "cmd1" },
      { "Delimit": {} },
      {
        "Redirect": {
          "stdin": false,
          "stdout": true,
          "stderr": false,
          "append": false,
          duplicate_out: false,
          "__unused": 0,
        },
      },
      { "Text": "file.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    result = lex`cmd1 1> file.txt`;
    expect(JSON.parse(result)).toEqual(expected);

    expected = [
      { "Text": "cmd1" },
      { "Delimit": {} },
      {
        "Redirect": {
          "stdin": false,
          "stdout": false,
          "stderr": true,
          "append": false,
          duplicate_out: false,
          "__unused": 0,
        },
      },
      { "Text": "file.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    result = lex`cmd1 2> file.txt`;
    expect(JSON.parse(result)).toEqual(expected);

    expected = [
      { "Text": "cmd1" },
      { "Delimit": {} },
      {
        "Redirect": {
          "stdin": false,
          "stdout": true,
          "stderr": true,
          "append": false,
          duplicate_out: false,
          "__unused": 0,
        },
      },
      { "Text": "file.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    result = lex`cmd1 &> file.txt`;
    expect(JSON.parse(result)).toEqual(expected);

    expected = [
      { "Text": "cmd1" },
      { "Delimit": {} },
      {
        "Redirect": {
          "stdin": false,
          "stdout": true,
          "stderr": false,
          "append": true,
          duplicate_out: false,
          "__unused": 0,
        },
      },
      { "Text": "file.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    result = lex`cmd1 1>> file.txt`;
    expect(JSON.parse(result)).toEqual(expected);

    expected = [
      { "Text": "cmd1" },
      { "Delimit": {} },
      {
        "Redirect": {
          "stdin": false,
          "stdout": false,
          "stderr": true,
          "append": true,
          duplicate_out: false,
          "__unused": 0,
        },
      },
      { "Text": "file.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    result = lex`cmd1 2>> file.txt`;
    expect(JSON.parse(result)).toEqual(expected);

    expected = [
      { "Text": "cmd1" },
      { "Delimit": {} },
      {
        "Redirect": {
          "stdin": false,
          "stdout": true,
          "stderr": true,
          "append": true,
          duplicate_out: false,
          "__unused": 0,
        },
      },
      { "Text": "file.txt" },
      { "Delimit": {} },
      { "Eof": {} },
    ];
    result = lex`cmd1 &>> file.txt`;
    expect(JSON.parse(result)).toEqual(expected);
  });

  test("obj_ref", () => {
    const expected = [
      {
        Text: "echo",
      },
      {
        Delimit: {},
      },
      {
        Text: "foo",
      },
      {
        Delimit: {},
      },
      {
        Redirect: redirect({ stdout: true }),
      },
      {
        JSObjRef: 0,
      },
      {
        DoubleAmpersand: {},
      },
      {
        Text: "echo",
      },
      {
        Delimit: {},
      },
      {
        Text: "lmao",
      },
      {
        Delimit: {},
      },
      {
        Redirect: redirect({ stdout: true }),
      },
      {
        JSObjRef: 1,
      },
      {
        Eof: {},
      },
    ];
    const buffer = new Uint8Array(1 << 20);
    const buffer2 = new Uint8Array(1 << 20);
    const result = JSON.parse(lex`echo foo > ${buffer} && echo lmao > ${buffer2}`);
    expect(result).toEqual(expected);
  });

  test("cmd_sub_dollar", () => {
    const expected = [
      {
        Text: "echo",
      },
      {
        Delimit: {},
      },
      {
        Text: "foo",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstBegin: {},
      },
      {
        Text: "ls",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstEnd: {},
      },
      {
        Eof: {},
      },
    ];

    const result = lex`echo foo $(ls)`;

    expect(JSON.parse(result)).toEqual(expected);
  });

  test("cmd_sub_dollar_nested", () => {
    const expected = [
      {
        Text: "echo",
      },
      {
        Delimit: {},
      },
      {
        Text: "foo",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstBegin: {},
      },
      {
        Text: "ls",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstBegin: {},
      },
      {
        Text: "ls",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstEnd: {},
      },
      {
        Delimit: {},
      },
      {
        CmdSubstBegin: {},
      },
      {
        Text: "ls",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstEnd: {},
      },
      {
        Delimit: {},
      },
      {
        CmdSubstEnd: {},
      },
      {
        Eof: {},
      },
    ];

    const result = lex`echo foo $(ls $(ls) $(ls))`;
    // console.log(JSON.parse(result));
    expect(JSON.parse(result)).toEqual(expected);
  });

  test("cmd_sub_edgecase", () => {
    const expected = [
      {
        Text: "echo",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstBegin: {},
      },
      {
        Text: "FOO=bar",
      },
      {
        Delimit: {},
      },
      {
        Var: "FOO",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstEnd: {},
      },
      {
        Eof: {},
      },
    ];

    const result = lex`echo $(FOO=bar $FOO)`;

    expect(JSON.parse(result)).toEqual(expected);
  });

  test("cmd_sub_combined_word", () => {
    const expected = [
      {
        Text: "echo",
      },
      {
        Delimit: {},
      },
      {
        CmdSubstBegin: {},
      },
      {
        Text: "FOO=bar",
      },
      {
        Delimit: {},
      },
      {
        Var: "FOO",
      },
      { Delimit: {} },
      {
        CmdSubstEnd: {},
      },
      { Text: "NICE" },
      { Delimit: {} },
      {
        Eof: {},
      },
    ];

    const result = lex`echo $(FOO=bar $FOO)NICE`;

    expect(JSON.parse(result)).toEqual(expected);
  });

  test("cmd_sub_backtick", () => {
    const expected = [
      {
        Text: "echo",
      },
      {
        Delimit: {},
      },
      {
        Text: "foo",
      },
      {
        Delimit: {},
      },
      {
        Text: "`ls`",
      },
      {
        Delimit: {},
      },
      {
        Eof: {},
      },
    ];

    const result = lex`echo foo \`ls\``;

    expect(JSON.parse(result)).toEqual(expected);
  });

  // Where the lexer puts `Delimit` when a word's last part is not plain text
  // (a variable, a closing quote, a brace group), or when the word is split
  // into several tokens. Whitespace and operators delimit such a word; `;`
  // and the end of input do not; the token that splits a word never does.
  test.each([
    [
      "space after a variable",
      "echo $FOO bar",
      [
        { Text: "echo" },
        { Delimit: {} },
        { Var: "FOO" },
        { Delimit: {} },
        { Text: "bar" },
        { Delimit: {} },
        { Eof: {} },
      ],
    ],
    [
      "newline after a variable",
      "echo $FOO\nls",
      [
        { Text: "echo" },
        { Delimit: {} },
        { Var: "FOO" },
        { Delimit: {} },
        { Newline: {} },
        { Text: "ls" },
        { Delimit: {} },
        { Eof: {} },
      ],
    ],
    [
      "escaped newline after a variable",
      "echo $FOO\\\nls",
      [
        { Text: "echo" },
        { Delimit: {} },
        { Var: "FOO" },
        { Delimit: {} },
        { Text: "ls" },
        { Delimit: {} },
        { Eof: {} },
      ],
    ],
    [
      "operator after a variable",
      "$FOO|b",
      [{ Var: "FOO" }, { Delimit: {} }, { Pipe: {} }, { Text: "b" }, { Delimit: {} }, { Eof: {} }],
    ],
    [
      "operator after a space adds no second delimiter",
      "$FOO | b",
      [{ Var: "FOO" }, { Delimit: {} }, { Pipe: {} }, { Text: "b" }, { Delimit: {} }, { Eof: {} }],
    ],
    [
      "space after a closing quote",
      '"a" b',
      [{ DoubleQuotedText: "a" }, { Delimit: {} }, { Text: "b" }, { Delimit: {} }, { Eof: {} }],
    ],
    [
      "space after a brace group",
      "{a,b} c",
      [
        { BraceBegin: {} },
        { Text: "a" },
        { Comma: {} },
        { Text: "b" },
        { BraceEnd: {} },
        { Delimit: {} },
        { Text: "c" },
        { Delimit: {} },
        { Eof: {} },
      ],
    ],
    [
      "semicolon after a variable",
      "$FOO;b",
      [{ Var: "FOO" }, { Semicolon: {} }, { Text: "b" }, { Delimit: {} }, { Eof: {} }],
    ],
    [
      "semicolon after a closing quote",
      '"a";b',
      [{ DoubleQuotedText: "a" }, { Semicolon: {} }, { Text: "b" }, { Delimit: {} }, { Eof: {} }],
    ],
    [
      "semicolon after a brace group",
      "{a,b};c",
      [
        { BraceBegin: {} },
        { Text: "a" },
        { Comma: {} },
        { Text: "b" },
        { BraceEnd: {} },
        { Semicolon: {} },
        { Text: "c" },
        { Delimit: {} },
        { Eof: {} },
      ],
    ],
    ["end of input after a variable", "$FOO", [{ Var: "FOO" }, { Eof: {} }]],
    [
      "variable inside a word",
      "foo$BAR baz",
      [{ Text: "foo" }, { Var: "BAR" }, { Delimit: {} }, { Text: "baz" }, { Delimit: {} }, { Eof: {} }],
    ],
    [
      "glob inside a word",
      "a*b c",
      [{ Text: "a" }, { Asterisk: {} }, { Text: "b" }, { Delimit: {} }, { Text: "c" }, { Delimit: {} }, { Eof: {} }],
    ],
  ])("delimit: %s", (_name, source, expected) => {
    expect(JSON.parse(lex({ raw: [source] }))).toEqual(expected);
  });

  // `${` in a JS template literal starts an interpolation, so the sources
  // here go to the lexer as a raw array.
  describe("${NAME}", () => {
    const tokens = (source: string) => JSON.parse(lex({ raw: [source] }));

    test.each([
      ["a whole word", "echo ${PORT}", "echo $PORT"],
      ["in double quotes", 'echo "${X}"', 'echo "$X"'],
      ["in double quotes beside text", 'echo "a ${X} b"', 'echo "a $X b"'],
      ["two in one word", "${A}${B}", "$A$B"],
      ["a positional parameter", "echo ${1}", "echo $1"],
      ["before a brace group", "${X}{a,b}", "$X{a,b}"],
      ["in a brace group", "{${X},b}", "{$X,b}"],
      ["in a script that is not ASCII", "é${X}", "é$X"],
      ["before a character that is not ASCII", "${X}é", "$Xé"],
      ["in $(...)", "echo $(echo ${X})", "echo $(echo $X)"],
      ["in $(...) in a script that is not ASCII", "é $(echo ${X})", "é $(echo $X)"],
      ["in backticks", "echo `echo ${X}`", "echo `echo $X`"],
      ["in a subshell", "(echo ${X})", "(echo $X)"],
      ["before a space", "${FOO} bar", "$FOO bar"],
      ["before a newline", "echo ${FOO}\nls", "echo $FOO\nls"],
      ["before a semicolon", "${FOO};b", "$FOO;b"],
      ["before an operator", "${FOO}|b", "$FOO|b"],
      ["before a #", "${X}#c", "$X#c"],
      ["after a literal $", "$${X}", "$$X"],
      ["after a form that is not supported", "${X:-{a}} ${Y}", "${X:-{a}} $Y"],
      ["after a form that is not supported, in $(...)", "$(echo ${X:-d}) ${Y}", "$(echo ${X:-d}) $Y"],
    ])("the same tokens as $NAME: %s", (_name, braced, bare) => {
      expect(tokens(braced)).toEqual(tokens(bare));
    });

    test.each([
      [
        "text after the brace",
        "echo ${FOO}bar",
        [{ Text: "echo" }, { Delimit: {} }, { Var: "FOO" }, { Text: "bar" }, { Delimit: {} }, { Eof: {} }],
      ],
      ["text on both sides", "a${X}b", [{ Text: "a" }, { Var: "X" }, { Text: "b" }, { Delimit: {} }, { Eof: {} }]],
      [
        "text on both sides in a script that is not ASCII",
        "é${X}b",
        [{ Text: "é" }, { Var: "X" }, { Text: "b" }, { Delimit: {} }, { Eof: {} }],
      ],
      ["name characters after the brace", "${X}_1", [{ Var: "X" }, { Text: "_1" }, { Delimit: {} }, { Eof: {} }]],
      ["a digit after a positional parameter", "${1}0", [{ VarArgv: 1 }, { Text: "0" }, { Delimit: {} }, { Eof: {} }]],
      ["an underscore and digits in the name", "${_X_1}", [{ Var: "_X_1" }, { Eof: {} }]],
    ])("the braces end the name: %s", (_name, source, expected) => {
      expect(tokens(source)).toEqual(expected);
    });

    const nested = [{ Text: "$" }, { BraceBegin: {} }, { Text: "Y" }, { BraceEnd: {} }];
    const literal = (...inside: object[]) => [
      { Text: "$" },
      { BraceBegin: {} },
      ...inside,
      { BraceEnd: {} },
      { Eof: {} },
    ];
    test.each([
      ["an escaped $", "\\${X}", literal({ Text: "X" })],
      ["an escaped {", "$\\{X}", [{ Text: "$" }, { Text: "{X" }, { BraceEnd: {} }, { Eof: {} }]],
      ["single quotes", "'${X}'", [{ SingleQuotedText: "${X}" }, { Eof: {} }]],
      ["an escaped $ in double quotes", '"\\${X}"', [{ DoubleQuotedText: "${X}" }, { Eof: {} }]],
    ])("stays text, as in sh: %s", (_name, source, expected) => {
      expect(tokens(source)).toEqual(expected);
    });

    // sh expands or rejects each of these. Bun's shell does not support them:
    // the `$` is text and the rest is lexed as ordinary shell syntax. The rows
    // record that reading `${NAME}` left these tokens as they were.
    test.each([
      ["an operator", "${X:-d}", literal({ Text: "X:-d" })],
      [
        "an operator in double quotes",
        '"${X:-d}"',
        [{ DoubleQuotedText: "$" }, { DoubleQuotedText: "{X:-d}" }, { Eof: {} }],
      ],
      ["${NAME} in it", "${X:-${Y}}", literal({ Text: "X:-" }, ...nested)],
      [
        "${NAME} in it, in double quotes",
        '"${X:-${Y}}"',
        [
          { DoubleQuotedText: "$" },
          { DoubleQuotedText: "{X:-" },
          { DoubleQuotedText: "$" },
          { DoubleQuotedText: "{Y}}" },
          { Eof: {} },
        ],
      ],
      [
        "${NAME} in a $(...) in it",
        "${X:-$(echo ${Y})}",
        literal(
          { Text: "X:-" },
          { CmdSubstBegin: {} },
          { Text: "echo" },
          { Delimit: {} },
          ...nested,
          { Delimit: {} },
          { CmdSubstEnd: {} },
        ),
      ],
      ["a length", "${#X}", literal({ Text: "#X" })],
      ["two digits", "${10}", literal({ Text: "10" })],
      ["no name", "${}", literal()],
      ["a digit then a letter", "${1a}", literal({ Text: "1a" })],
      ["a name that is not ASCII", "${é}", literal({ Text: "é" })],
      ["spaces around the name", "${ X }", literal({ Delimit: {} }, { Text: "X" }, { Delimit: {} })],
      ["a backslash in the name", "${F\\OO}", literal({ Text: "FOO" })],
      ["a brace group after $", "${a,b}", literal({ Text: "a" }, { Comma: {} }, { Text: "b" })],
      ["no closing brace", "${X", [{ Text: "$" }, { BraceBegin: {} }, { Text: "X" }, { Delimit: {} }, { Eof: {} }]],
      [
        "no closing brace in $(...)",
        "$(echo ${X)",
        [
          { CmdSubstBegin: {} },
          { Text: "echo" },
          { Delimit: {} },
          { Text: "$" },
          { BraceBegin: {} },
          { Text: "X" },
          { Delimit: {} },
          { CmdSubstEnd: {} },
          { Eof: {} },
        ],
      ],
    ])("not supported, tokens unchanged: %s", (_name, source, expected) => {
      expect(tokens(source)).toEqual(expected);
    });

    // An interpolated value is data. It never supplies the name, or a part of
    // the name, of a `${NAME}` that the template opens.
    test.each([
      ["the whole name", ["echo ${", "}"], "X", literal({ Text: "X" })],
      ["the end of the name", ["echo ${FOO", "}"], "BAR", literal({ Text: "FOO" }, { Text: "BAR" })],
      ["a digit", ["echo ${", "}"], 1, literal({ Text: "1" })],
      ["the name, after an escaped $", ["echo \\${", "}"], "X", literal({ Text: "X" })],
    ])("an interpolated value is not a braced name: %s", (_name, raw, value, word) => {
      expect(JSON.parse(lex({ raw }, value))).toEqual([{ Text: "echo" }, { Delimit: {} }, ...word]);
    });
  });

  describe("errors", async () => {
    // This is disallowed because the js object references get turned into special vars: $__bun_0, $__bun_1, etc.
    // this will break things inside of a quote.
    test("JS object ref in quotes", async () => {
      const buffer = new Uint8Array(1);
      await TestBuilder.command`FOO=bar ${BUN} -e "console.log(process.env) > ${buffer}"`
        .error("JS object reference not allowed in double quotes")
        .run();
    });

    describe("Unexpected ')'", async () => {
      TestBuilder.command`echo )`.error("Unexpected ')'").runAsTest("lone closing paren");
      TestBuilder.command`echo (echo hi)`.error("Unexpected token: `(`").runAsTest("subshell in invalid position");
      TestBuilder.command`echo "()"`.stdout("()\n").runAsTest("quoted parens");
    });

    test("Unexpected EOF", async () => {
      await TestBuilder.command`echo hi |`.error("Unexpected EOF").run();
      await TestBuilder.command`echo hi &`.error('Background commands "&" are not supported yet.').run();
    });

    test("Unclosed subshell", async () => {
      await TestBuilder.command`echo hi && $(echo uh oh`.error("Unclosed command substitution").run();
      await TestBuilder.command`echo hi && $(echo uh oh)`
        .stdout("hi\n")
        .stderr("bun: command not found: uh\n")
        .exitCode(1)
        .run();

      await TestBuilder.command`echo hi && ${{ raw: "`echo uh oh" }}`.error("Unclosed command substitution").run();
      await TestBuilder.command`echo hi && ${{ raw: "`echo uh oh`" }}`
        .stdout("hi\n")
        .stderr("bun: command not found: uh\n")
        .exitCode(1)
        .run();

      await TestBuilder.command`echo hi && (echo uh oh`.error("Unclosed subshell").run();
    });

    describe("Unclosed quote", () => {
      // The message that the `$` tag throws, or undefined when the tag accepts the script.
      const thrown = (tag: () => unknown): string | undefined => {
        try {
          tag();
        } catch (e) {
          return (e as Error).message;
        }
      };
      const lexError = (script: string) => thrown(() => $`${{ raw: script }}`);

      test.each([
        ["at the end of the script", `echo "abc`],
        ["that swallows the rest of the script", `echo "start; touch MARKER; echo done`],
        ["with a backslash as the last byte", `echo "abc\\`],
        ["whose closing quote is escaped", `echo "abc\\"`],
        ["around a path that ends in a backslash", `echo "C:\\foo\\"`],
        ["at the end of a word", `echo hi"`],
        ["in an assignment", `FOO="a`],
        ["in a non-ASCII script", `echo "héllo`],
        ["that a closing backtick cuts off", 'echo `echo "hi`'],
        ["that a closing backtick cuts off inside a quoted word", 'echo "`echo "hi`"'],
        ["in two backtick substitutions", 'echo `echo "a` `echo b"`'],
      ])("double quote %s", (_, script) => {
        expect(lexError(script)).toBe("Unclosed double quote");
      });

      test.each([
        ["at the end of the script", `echo 'abc`],
        ["that swallows the rest of the script", `echo 'start; touch MARKER`],
        ["with a backslash as the last byte", `echo 'a\\`],
        ["at the end of a word", `echo hi'`],
        ["used as an apostrophe", `echo it's done`],
        ["after a complete command", `echo a; '`],
        ["in a non-ASCII script", `echo 'héllo`],
      ])("single quote %s", (_, script) => {
        expect(lexError(script)).toBe("Unclosed single quote");
      });

      // A lexer reports its open quote only when no lexer error came before it. These scripts were
      // refused before the quote check existed, and only the first one gets a new message.
      test.each([
        ["a later error follows the quote error", 'echo `echo "hi` )', "Unclosed double quote\nUnexpected ')'"],
        ["an earlier error stands alone", 'echo ) ; echo `echo "hi`', "Unexpected ')'"],
        ["a quote open at the end of a command substitution", `echo $(echo "hi`, "Unclosed command substitution"],
        ["a command substitution open at the end of a quote", `echo "$(echo hi`, "Unclosed command substitution"],
        ["a quote open at the end of a subshell", `(echo 'hi`, "Unclosed subshell"],
        ["a single quote that makes the closing backtick literal", "echo `echo 'hi`", "Unclosed command substitution"],
        [
          "`|&` stops the sublexer and leaves the rest of the script unpaired",
          `echo "$(cmd |& tr -d '"')"`,
          "Piping stdout and stderr (`|&`) is not supported yet. Please file an issue on GitHub.",
        ],
      ])("with another lexer error: %s", (_, script, message) => {
        expect(lexError(script)).toBe(message);
      });

      test("with another lexer error: a JS object reference stops the sublexer inside its quote", () => {
        expect(thrown(() => $`echo $(echo "${new Uint8Array(1)}")`)).toBe(
          "JS object reference not allowed in double quotes",
        );
      });

      // A lexer error stops the parse, so the open quote is reported in place of the parser's error.
      test.each([
        ["a background command", 'sleep 1 & echo "done', "Unclosed double quote"],
        ["a subshell with a redirect", "(echo a) > x; echo it's", "Unclosed single quote"],
        ["an `if` with no `fi`", 'if true; then echo "x', "Unclosed double quote"],
        ["a redirect with no file", 'a>"', "Unclosed double quote"],
      ])("in place of a parser error: %s", (_, script, message) => {
        expect(lexError(script)).toBe(message);
      });

      // Every quote below is closed, or is data and not syntax.
      for (const [name, script, stdout] of [
        ["a path that ends in an escaped backslash", `echo "C:\\foo\\\\"`, "C:\\foo\\\n"],
        ["a backslash before the closing single quote", `echo 'abc\\'`, "abc\\\n"],
        ["a quote inside a command substitution inside a quote", `echo "a $(echo "b") c"`, "a b c\n"],
        ["a quoted paren inside a command substitution", `echo "$(echo ")")"`, ")\n"],
        ["a closed quote inside backticks inside a quote", 'echo "`echo "hi"`"', "hi\n"],
        ["a quote that spans a newline", `echo "a\nb"`, "a\nb\n"],
        ["an apostrophe inside double quotes", `echo "it's"`, "it's\n"],
        ["an escaped apostrophe", `echo it\\'s`, "it's\n"],
        ["an apostrophe in a comment", `echo hi # it's a comment`, "hi\n"],
      ]) {
        TestBuilder.command`${{ raw: script }}`.quiet().stdout(stdout).runAsTest(`accepted: ${name}`);
      }
      TestBuilder.command`echo ${'"'} ${"it's"}`
        .quiet()
        .stdout(`" it's\n`)
        .runAsTest("accepted: interpolated quotes are data");
    });

    // https://github.com/oven-sh/bun/issues/33235
    TestBuilder.command`(((( |||`
      .error("Unexpected EOF\nUnclosed subshell\nUnclosed subshell\nUnclosed subshell")
      .runAsTest("multiple errors are newline separated");
  });
});
