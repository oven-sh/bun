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

  describe("braced parameter", () => {
    const echo = [{ Text: "echo" }, { Delimit: {} }];
    const lexed = (source: string) => JSON.parse(lex({ raw: [source] }));

    // `${NAME}` gives the token of `$NAME`, and `${0}`..`${9}` the token of `$0`..`$9`.
    test.each([
      ["a word of its own", "echo ${FOO}", [{ Var: "FOO" }, { Eof: {} }]],
      ["a name with a digit and an underscore", "echo ${_FOO_1}", [{ Var: "_FOO_1" }, { Eof: {} }]],
      [
        "in a word",
        "echo a${FOO}b c",
        [{ Text: "a" }, { Var: "FOO" }, { Text: "b" }, { Delimit: {} }, { Text: "c" }, { Delimit: {} }, { Eof: {} }],
      ],
      [
        "before a name character",
        "echo ${FOO}BAR_1",
        [{ Var: "FOO" }, { Text: "BAR_1" }, { Delimit: {} }, { Eof: {} }],
      ],
      ["two in a row", "echo ${FOO}${BAR}$BAZ", [{ Var: "FOO" }, { Var: "BAR" }, { Var: "BAZ" }, { Eof: {} }]],
      [
        "in double quotes",
        'echo "a ${FOO} b"',
        [{ DoubleQuotedText: "a " }, { Var: "FOO" }, { DoubleQuotedText: " b" }, { Eof: {} }],
      ],
      ["${0}..${9}", "echo ${1}x ${0}", [{ VarArgv: 1 }, { Text: "x" }, { Delimit: {} }, { VarArgv: 0 }, { Eof: {} }]],
      [
        "before a brace expansion",
        "echo ${FOO}{a,b}",
        [
          { Var: "FOO" },
          { BraceBegin: {} },
          { Text: "a" },
          { Comma: {} },
          { Text: "b" },
          { BraceEnd: {} },
          { Eof: {} },
        ],
      ],
      ["before a glob", "echo ${FOO}*", [{ Var: "FOO" }, { Asterisk: {} }, { Eof: {} }]],
      [
        "in a command substitution",
        "echo $(echo ${FOO})",
        [{ CmdSubstBegin: {} }, ...echo, { Var: "FOO" }, { Delimit: {} }, { CmdSubstEnd: {} }, { Eof: {} }],
      ],
      [
        "in a non-ASCII script",
        "echo héllo${FOO}ñ",
        [{ Text: "héllo" }, { Var: "FOO" }, { Text: "ñ" }, { Delimit: {} }, { Eof: {} }],
      ],
    ])("${NAME} %s", (_name, source, expected) => {
      expect(lexed(source)).toEqual([...echo, ...expected]);
    });

    // A `$` that is quoted or escaped is text, so the braces after it are not the braces of a variable.
    test.each([
      ["single quotes", "echo '${FOO}'", [{ SingleQuotedText: "${FOO}" }, { Eof: {} }]],
      [
        "an escaped `$`",
        "echo \\${FOO}",
        [{ Text: "$" }, { BraceBegin: {} }, { Text: "FOO" }, { BraceEnd: {} }, { Eof: {} }],
      ],
      ["an escaped `$` in double quotes", 'echo "\\${FOO}"', [{ DoubleQuotedText: "${FOO}" }, { Eof: {} }]],
      ["an escaped `{`", "echo $\\{FOO}", [{ Text: "$" }, { Text: "{FOO" }, { BraceEnd: {} }, { Eof: {} }]],
    ])("no variable: %s", (_name, source, expected) => {
      expect(lexed(source)).toEqual([...echo, ...expected]);
    });

    // `eat_braced_param` reads only `{NAME}` and `{0}`..`{9}`. It reads nothing of any other body, so the `$` is
    // text and the arms that lexed the rest before still lex it. These rows say what this lexer change leaves
    // alone. They do not say what Bun Shell is to do with these forms.
    const unread = (...body: object[]) => [{ Text: "$" }, { BraceBegin: {} }, ...body];
    test.each([
      ["an empty body", "echo ${}", [...unread(), { BraceEnd: {} }, { Eof: {} }]],
      ["two digits", "echo ${10}", [...unread({ Text: "10" }), { BraceEnd: {} }, { Eof: {} }]],
      ["a digit and then a letter", "echo ${1a}", [...unread({ Text: "1a" }), { BraceEnd: {} }, { Eof: {} }]],
      ["an operator after the name", "echo ${FOO:-x}", [...unread({ Text: "FOO:-x" }), { BraceEnd: {} }, { Eof: {} }]],
      ["a `#` before the name", "echo ${#FOO}", [...unread({ Text: "#FOO" }), { BraceEnd: {} }, { Eof: {} }]],
      [
        "a space before the name",
        "echo ${ FOO}",
        [...unread({ Delimit: {} }, { Text: "FOO" }), { BraceEnd: {} }, { Eof: {} }],
      ],
      ["a name that is not ASCII", "echo ${É}", [...unread({ Text: "É" }), { BraceEnd: {} }, { Eof: {} }]],
      ["no `}` before the end of the script", "echo ${FOO", [...unread({ Text: "FOO" }), { Delimit: {} }, { Eof: {} }]],
      ["an escaped `}`", "echo ${FOO\\}", [...unread({ Text: "FOO}" }), { Delimit: {} }, { Eof: {} }]],
      [
        "an operator after the name, in double quotes",
        'echo "${FOO:-x}"',
        [{ DoubleQuotedText: "$" }, { DoubleQuotedText: "{FOO:-x}" }, { Eof: {} }],
      ],
    ])("not read: %s", (_name, source, expected) => {
      expect(lexed(source)).toEqual([...echo, ...expected]);
    });

    // An interpolated value is data. It cannot name the variable of a `${` that the script text opens: the `$`
    // stays text, and the value is a `Text` of its own after the text of the script.
    test.each([
      ["a name after ${", () => lex`echo ${{ raw: "${" }}${"FOO"}}`, [{ Text: "FOO" }]],
      ["the rest of a name", () => lex`echo ${{ raw: "${FO" }}${"O"}}`, [{ Text: "FO" }, { Text: "O" }]],
      [
        "the rest of a name, from a file path",
        () => lex`echo ${{ raw: "${FO" }}${Bun.file("O")}}`,
        [{ Text: "FO" }, { Text: "O" }],
      ],
    ])("an interpolated value is not %s", (_name, tokens, body) => {
      expect(JSON.parse(tokens())).toEqual([...echo, ...unread(...body), { BraceEnd: {} }, { Eof: {} }]);
    });
    test("an interpolated value after a closed ${NAME} is still plain text", () => {
      expect(JSON.parse(lex`echo ${{ raw: "${FOO}" }}${"bar"} {a${"b"},c}`)).toEqual([
        ...echo,
        { Var: "FOO" },
        { Text: "bar" },
        { Delimit: {} },
        { BraceBegin: {} },
        { Text: "ab" },
        { Comma: {} },
        { Text: "c" },
        { BraceEnd: {} },
        { Eof: {} },
      ]);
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
