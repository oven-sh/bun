import { spawnSync } from "bun";
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe } from "harness";
import vm from "node:vm";

// `console.table` and `Bun.inspect.table` share the same native TablePrinter,
// so we can render in-process instead of spawning a subprocess per case.
// Two differences to mirror so the existing snapshots stay valid:
//   1. When the first argument is not an object, `console.table` falls back to
//      `console.log`-style formatting, whereas `Bun.inspect.table` returns "".
//   2. `console.table` formats cell values starting at depth 0, whereas
//      `Bun.inspect.table` starts at `max_depth` (5). Pass `{ depth: 0 }`
//      explicitly so nested objects in cells render the same way.
function renderTable(...args: any[]): string {
  const [data, properties] = args;
  if (typeof data !== "object" || data === null) {
    // console.log(x): bare strings print raw, everything else is inspected.
    return (typeof data === "string" ? data : Bun.inspect(data)) + "\n";
  }
  return properties === undefined
    ? Bun.inspect.table(data, { depth: 0 } as Bun.BunInspectOptions)
    : Bun.inspect.table(data, properties, { depth: 0 } as Bun.BunInspectOptions);
}

describe("console.table", () => {
  test("throws when second arg is invalid", () => {
    expect(() => console.table({})).not.toThrow();
    expect(() => console.table({}, [])).not.toThrow();
    // @ts-expect-error
    expect(() => console.table({}, "invalid")).toThrow();
  });

  const cases: [string, { args: () => any[] }][] = [
    [
      "not object (number)",
      {
        args: () => [42],
      },
    ],
    [
      "not object (string)",
      {
        args: () => ["bun"],
      },
    ],
    [
      "object - empty",
      {
        args: () => [{}],
      },
    ],
    [
      "object",
      {
        args: () => [{ a: 42, b: "bun" }],
      },
    ],
    [
      "array - empty",
      {
        args: () => [[]],
      },
    ],
    [
      "array - plain",
      {
        args: () => [[42, "bun"]],
      },
    ],
    [
      "array - object",
      {
        args: () => [[{ a: 42, b: "bun" }]],
      },
    ],
    [
      "array - objects with diff props",
      {
        args: () => [[{ b: "bun" }, { a: 42 }]],
      },
    ],
    [
      "array - mixed",
      {
        args: () => [[{ a: 42, b: "bun" }, 42]],
      },
    ],
    [
      "set",
      {
        args: () => [new Set([42, "bun"])],
      },
    ],
    [
      "map",
      {
        args: () => [
          new Map<any, any>([
            ["a", 42],
            ["b", "bun"],
            [42, "c"],
          ]),
        ],
      },
    ],
    [
      "properties",
      {
        args: () => [[{ a: 42, b: "bun" }], ["b", "c", "a"]],
      },
    ],
    [
      "properties - empty",
      {
        args: () => [[{ a: 42, b: "bun" }], []],
      },
    ],
    [
      "properties - interesting character",
      {
        args: () => [
          {
            a: "_字",
          },
        ],
      },
    ],
    [
      "values - array",
      {
        args: () => [
          [
            { value: { a: 42, b: "bun" } },
            { value: [42, "bun"] },
            { value: new Set([42, "bun"]) },
            {
              value: new Map<any, any>([
                [42, "bun"],
                ["bun", 42],
              ]),
            },
          ],
        ],
      },
    ],
    [
      "headers object",
      {
        args: () => [
          new Headers([
            ["abc", "bun"],
            ["potato", "tomato"],
          ]),
        ],
      },
    ],
    [
      "number keys",
      {
        args: () => [{ test: { "10": 123, "100": 154 } }],
      },
    ],
  ];

  test.each(cases)("expected output for: %s", (label, { args }) => {
    const actualOutput = renderTable(...args());
    expect(actualOutput).toMatchSnapshot();
  });
});

test("console.table json fixture", () => {
  const actualOutput = renderTable(require("./console-table-json-fixture.json"))
    // todo: fix bug causing this to be necessary:
    .replaceAll("`", "'");
  expect(actualOutput).toMatchSnapshot();
});

function ansify(str: string) {
  return `\u001b[31m${str}\u001b[39m`;
}
const ansiObj = {
  [ansify("hello")]: ansify("this is a long string with ansi color codes"),
  [ansify("world")]: ansify("this is another long string with ansi color"),
  [ansify("foo")]: ansify("bar"),
};
test("console.table ansi colors", () => {
  const actualOutput = renderTable(ansiObj)
    // todo: fix bug causing this to be necessary:
    .replaceAll("`", "'");
  expect(actualOutput).toMatchSnapshot();
});

test.skip("console.table character widths", () => {
  // note: this test cannot be automated because cannot test printed witdhs consistently.
  // so this test is just meant to be run manually

  // top ~2000 most used unicode codepoints
  const str = `~!@#$%^&*()_-+={[}]|:;"'<,>.?/¡¢£¤¥¦§¨©ª«¬ ®¯°±²³´µ¶·¸ʻ¹º»¼½¾¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿŁłŃńŅņŇňŊŋŌōŎŏŐőŒœŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŦŧŨũŪūŬŭŮůŰűŴŵŶŷŸŹźŻżŽžſƆƎƜɐɑɒɔɘəɛɜɞɟɡɢɣɤɥɨɪɬɮɯɰɴɵɶɷɸɹʁʇʌʍʎʞΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρςστυφχψωАБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюяᴀᴁᴂᴃᴄᴅᴆᴇᴈᴉᴊᴋᴌᴍᴎᴏᴐᴑᴒᴓᴔᴕᴖᴗᴘᴙᴚᴛᴜᴝᴞᴟᴠᴡᴢᴣᴤᴥᴦᴧᴨᴩᴪẞỲỳỴỵỸỹ‐‑‒–—―‖‗‘’‚‛“”„‟†‡•‣․‥…‧‰‱′″‴‵‶‷‸‹›※‼‽‾‿⁀⁁⁂⁃⁄⁅⁆⁇⁈⁉⁊⁋⁌⁍⁎⁏⁐⁑⁒⁓⁔⁕⁗⁰ⁱ⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎₠₡₢₣₤₥₦₧₨₩₪₫€₭₮₯₰₱₲₳₴₵₶₷₸₹℀℁ℂ℃℄℅℆ℇ℈℉ℊℋℌℍℎℏℐℑℒℓ℔ℕ№℗℘ℙℚℛℜℝ℞℟℠℡™℣ℤ℥Ω℧ℨ℩Åℬℭ℮ℯℰℱℲℳℴℵℶℷℸ⅁⅂⅃⅄ⅅⅆⅇⅈⅉ⅋ⅎ⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞⅟ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫⅬⅭⅮⅯⅰⅱⅲⅳⅴⅵⅶⅷⅸⅹⅺⅻⅼⅽⅾⅿↄ←↑→↓↔↕↖↗↘↙↚↛↜↝↞↟↠↡↢↣↤↥↦↧↨↩↪↫↬↭↮↯↰↱↲↳↴↵↶↷↸↹↺↻↼↽↾↿⇀⇁⇂⇃⇄⇅⇆⇇⇈⇉⇊⇋⇌⇍⇎⇏⇐⇑⇒⇓⇔⇕⇖⇗⇘⇙⇚⇛⇜⇝⇞⇟⇠⇡⇢⇣⇤⇥⇦⇧⇨⇩⇪⇫⇬⇭⇮⇯⇰⇱⇲⇳⇴⇵⇶⇷⇸⇹⇺⇻⇼⇽⇾⇿∀∁∂∃∄∅∆∇∈∉∊∋∌∍∎∏∐∑−∓∔∕∖∗∘∙√∛∜∝∞∟∠∡∢∣∤∥∦∧∨∩∪∫∬∭∮∯∰∱∲∳∴∵∶∷∸∹∺∻∼∽∾∿≀≁≂≃≄≅≆≇≈≉≊≋≌≍≎≏≐≑≒≓≔≕≖≗≘≙≚≛≜≝≞≟≠≡≢≣≤≥≦≧≨≩≪≫≬≭≮≯≰≱≲≳≴≵≶≷≸≹≺≻≼≽≾≿⊀⊁⊂⊃⊄⊅⊆⊇⊈⊉⊊⊋⊌⊍⊎⊏⊐⊑⊒⊓⊔⊕⊖⊗⊘⊙⊚⊛⊜⊝⊞⊟⊠⊡⊢⊣⊤⊥⊦⊧⊨⊩⊪⊫⊬⊭⊮⊯⊰⊱⊲⊳⊴⊵⊶⊷⊸⊹⊺⊻⊼⊽⊾⊿⋀⋁⋂⋃⋄⋅⋆⋇⋈⋉⋊⋋⋌⋍⋎⋏⋐⋑⋒⋓⋔⋕⋖⋗⋘⋙⋚⋛⋜⋝⋞⋟⋠⋡⋢⋣⋤⋥⋦⋧⋨⋩⋪⋫⋬⋭⋮⋯⋰⋱⌀⌁⌂⌃⌄⌅⌆⌇⌈⌉⌊⌋⌐⌑⌒⌓⌔⌕⌖⌗⌘⌙⌚⌛⌠⌡⌢⌣⌤⌥⌦⌧⌨⌫⌬⎛⎜⎝⎞⎟⎠⎡⎢⎣⎤⎥⎦⎧⎨⎩⎪⎫⎬⎭⏎⏏⏚⏛⏰⏱⏲⏳␢␣─━│┃┄┅┆┇┈┉┊┋┌┍┎┏┐┑┒┓└┕┖┗┘┙┚┛├┝┞┟┠┡┢┣┤┥┦┧┨┩┪┫┬┭┮┯┰┱┲┳┴┵┶┷┸┹┺┻┼┽┾┿╀╁╂╃╄╅╆╇╈╉╊╋╌╍╎╏═║╒╓╔╕╖╗╘╙╚╛╜╝╞╟╠╡╢╣╤╥╦╧╨╩╪╫╬╭╮╯╰╱╲╳╴╵╶╷╸╹╺╻╼╽╾╿▀▁▂▃▄▅▆▇█▉▊▋▌▍▎▏▐░▒▓▔▕▖▗▘▙▚▛▜▝▞▟■□▢▣▤▥▦▧▨▩▪▫▬▭▮▯▰▱▲△▴▵▶▷▸▹►▻▼▽▾▿◀◁◂◃◄◅◆◇◈◉◊○◌◍◎●◐◑◒◓◔◕◖◗◘◙◚◛◜◝◞◟◠◡◢◣◤◥◦◧◨◩◪◫◬◭◮◯◰◱◲◳◴◵◶◷◸◹◺◻◼◽◾◿☀☁☂☃☄★☆☇☈☉☊☋☌☍☎☏☐☑☒☓☔☕☖☗☘☙☚☛☜☝☞☟☠☡☢☣☤☥☦☧☨☩☪☫☬☭☮☯☰☱☲☳☴☵☶☷☸☹☺☻☼☽☾☿♀♁♂♃♄♅♆♇♈♉♊♋♌♍♎♏♐♑♒♓♔♕♖♗♘♙♚♛♜♝♞♟♠♡♢♣♤♥♦♧♨♩♪♫♬♭♮♯♲♳♴♵♶♷♸♹♺♻♼♽♾♿⚀⚁⚂⚃⚄⚅⚐⚑⚒⚓⚔⚕⚖⚗⚘⚙⚚⚛⚜⚝⚞⚟⚠⚡⚢⚣⚤⚥⚦⚧⚨⚩⚪⚫⚬⚭⚮⚯⚰⚱⚲⚳⚴⚵⚶⚷⚸⚹⚺⚻⚼⛀⛁⛂⛃⛢⛤⛥⛦⛧⛨⛩⛪⛫⛬⛭⛮⛯⛰⛱⛲⛳⛴⛵⛶⛷⛸⛹⛺⛻⛼⛽⛾⛿✁✂✃✄✅✆✇✈✉✊✋✌✍✎✏✐✑✒✓✔✕✖✗✘✙✚✛✜✝✞✟✠✡✢✣✤✥✦✧✨✩✪✫✬✭✮✯✰✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿❀❁❂❃❄❅❆❇❈❉❊❋❌❍❎❏❐❑❒❓❔❕❖❗❘❙❚❛❜❝❞❟❠❡❢❣❤❥❦❧➔➘➙➚➛➜➝➞➟➠➡➢➣➤➥➦➧➨➩➪➫➬➭➮➯➱➲➳➴➵➶➷➸➹➺➻➼➽➾⟰⟱⟲⟳⟴⟵⟶⟷⟸⟹⟺⟻⟼⟽⟾⟿⤀⤁⤂⤃⤄⤅⤆⤇⤈⤉⤊⤋⤌⤍⤎⤏⤐⤑⤒⤓⤔⤕⤖⤗⤘⤙⤚⤛⤜⤝⤞⤟⤠⤡⤢⤣⤤⤥⤦⤧⤨⤩⤪⤫⤬⤭⤮⤯⤰⤱⤲⤳⤴⤵⤶⤷⤸⤹⤺⤻⤼⤽⤾⤿⥀⥁⥂⥃⥄⥅⥆⥇⥈⥉⥊⥋⥌⥍⥎⥏⥐⥑⬀⬁⬂⬃⬄⬅⬆⬇⬈⬉⬊⬋⬌⬍⬎⬏⬐⬑⬒⬓⬔⬕⬖⬗⬘⬙⬚ⱠⱡⱣⱥⱦⱭⱯⱰ⸢⸣⸤⸥⸮〃〄ﬀﬁﬂﬃﬄﬅﬆ﴾﴿﷼︐︑︒︓︔︕︖︗︘︙︰︱︲︳︴︵︶︷︸︹︺︻︼︽︾︿﹀﹁﹂﹃﹄﹅﹆﹉﹊﹋﹌﹍﹎﹏﹐﹑﹒﹔﹕﹖﹗﹘﹙﹚﹛﹜﹝﹞﹟﹠﹡﹢﹣﹤﹥﹦﹨﹩﹪﹫\ufeff！＂＃＄％＆＇（）＊＋，－．／０１２３４５６７８９：；＜＝＞？＠ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺ［＼］＾＿｀ａｂｃｄｅｆｇｈｉｊｋｌｍｎｏｐｑｒｓｔｕｖｗｘｙｚ｛｜｝～｟｠￠￡￢￣￤￥￦￼�`;
  const { stdout } = spawnSync({
    cmd: [bunExe(), "-e", `console.table(${JSON.stringify([...str.matchAll(/.{16}|.+/g)].map(g => g[0].split("")))})`],
    stdout: "pipe",
    stderr: "inherit",
    env: bunEnv,
  });
  const actualOutput = stdout.toString();

  console.log(actualOutput);
});

test("console.table repeat 50", () => {
  const expected = `┌───┬───┐
│   │ n │
├───┼───┤
│ 0 │ 8 │
└───┴───┘
`;
  for (let i = 0; i < 50; i++) {
    expect(renderTable([{ n: 8 }])).toBe(expected);
  }
});

// Every cell must be read exactly once, matching Node. The table is built in
// two logical passes (column sizing, then rendering); re-reading in the second
// pass doubles getter side effects and renders the second call's value.
describe("console.table reads each cell once", () => {
  const box = (v: string) => `┌───┬───┐\n│   │ x │\n├───┼───┤\n│ 0 │ ${v} │\n└───┴───┘\n`;

  test("enumerable getter on an array row", () => {
    let calls = 0;
    const row = {};
    Object.defineProperty(row, "x", { get: () => ++calls, enumerable: true });
    const out = Bun.inspect.table([row]);
    expect({ calls, out }).toEqual({ calls: 1, out: box("1") });
  });

  test("enumerable getter with an explicit properties list", () => {
    let calls = 0;
    const row = {};
    Object.defineProperty(row, "x", { get: () => ++calls, enumerable: true });
    const out = Bun.inspect.table([row], ["x"]);
    expect({ calls, out }).toEqual({ calls: 1, out: box("1") });
  });

  test("getter on a plain-object row key", () => {
    let calls = 0;
    const data = {};
    Object.defineProperty(data, "r", {
      get() {
        calls++;
        return { a: calls };
      },
      enumerable: true,
    });
    const out = Bun.inspect.table(data);
    expect({ calls, out }).toEqual({
      calls: 1,
      out: `┌───┬───┐\n│   │ a │\n├───┼───┤\n│ r │ 1 │\n└───┴───┘\n`,
    });
  });

  test("a generator is not consumed twice", () => {
    function* rows() {
      yield { a: 1 };
      yield { a: 2 };
    }
    expect(Bun.inspect.table(rows())).toBe(`┌───┬───┐\n│   │ a │\n├───┼───┤\n│ 0 │ 1 │\n│ 1 │ 2 │\n└───┴───┘\n`);
  });

  test("getter on a primitive routed to the Values column", () => {
    let calls = 0;
    const data = {};
    Object.defineProperty(data, "a", { get: () => ++calls, enumerable: true });
    const out = Bun.inspect.table(data);
    expect({ calls, out }).toEqual({
      calls: 1,
      out: `┌───┬────────┐\n│   │ Values │\n├───┼────────┤\n│ a │ 1      │\n└───┴────────┘\n`,
    });
  });

  // String-ifying a cell runs user code. It must run exactly once per cell,
  // and the table must show that single call's result, not a later one's.
  test("a custom inspect on a cell value is invoked exactly once", () => {
    let calls = 0;
    const out = Bun.inspect.table([
      {
        x: {
          [Bun.inspect.custom]() {
            return "C" + ++calls;
          },
        },
      },
    ]);
    expect({ calls, out }).toEqual({
      calls: 1,
      out: `┌───┬────┐\n│   │ x  │\n├───┼────┤\n│ 0 │ C1 │\n└───┴────┘\n`,
    });
  });

  test("a throwing custom inspect in a cell still propagates", () => {
    const boom = new Error("boom");
    expect(() =>
      Bun.inspect.table([
        {
          x: {
            [Bun.inspect.custom]() {
              throw boom;
            },
          },
        },
      ]),
    ).toThrow(boom);
  });

  // Each getter runs arbitrary user code, including a full GC. The cell must
  // still render the value that its single read returned.
  test("cell values survive a full GC between the width and render passes", () => {
    const N = 64;
    const rows = Array.from({ length: N }, (_, i) => ({
      get x() {
        Bun.gc(true);
        return { id: i };
      },
    }));
    const out = Bun.inspect.table(rows);
    const missing: number[] = [];
    for (let i = 0; i < N; i++) if (!out.includes(`{ id: ${i} }`)) missing.push(i);
    expect(missing).toEqual([]);
  });

  // Cells are keyed by column index in the width pass. A row that revisits an
  // already-discovered column after creating a later one must not displace or
  // truncate the cells it already captured.
  test("a row whose key order differs from the column order", () => {
    expect(Bun.inspect.table([{ a: 1 }, { b: 2, a: 3 }])).toBe(
      `┌───┬───┬───┐\n│   │ a │ b │\n├───┼───┼───┤\n│ 0 │ 1 │   │\n│ 1 │ 3 │ 2 │\n└───┴───┴───┘\n`,
    );
  });

  // A single read per cell means the column is sized from the same value that
  // gets rendered: the [[Get]] result, matching Node. The old render pass
  // re-read through [[GetOwnProperty]], which a Proxy can observably diverge.
  test("a Proxy row renders the [[Get]] value the width pass saw", () => {
    const p = new Proxy({ x: "FROM_TARGET" }, { get: () => "FROM_GET" });
    expect(Bun.inspect.table([p])).toBe(
      `┌───┬──────────┐\n│   │ x        │\n├───┼──────────┤\n│ 0 │ FROM_GET │\n└───┴──────────┘\n`,
    );
  });

  test("console.table", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `let calls = 0;
const row = {};
Object.defineProperty(row, "x", { get: () => ++calls, enumerable: true });
console.table([row]);
console.log("calls=" + calls);`,
      ],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: box("1") + "calls=1\n", stderr: "", exitCode: 0 });
  });
});

// The rows of an array are the elements it holds, as in Node. The Array iterator visits every index below `length`
// instead, and the `length` of an array can be 2^32 - 1 with nothing held.
describe("console.table lists the elements an array holds, not one row per index below its length", () => {
  const text = (...lines: string[]) => lines.map(line => line + "\n").join("");
  const table = (...rows: string[]) => text("┌───┬───┐", "│   │ a │", "├───┼───┤", ...rows, "└───┴───┘");
  const far = (...rows: string[]) =>
    text("┌────────────┬───┐", "│            │ a │", "├────────────┼───┤", ...rows, "└────────────┴───┘");
  const empty = text("┌───┐", "│   │", "├───┤", "└───┘");

  test("a hole is not a row", () => {
    expect(Bun.inspect.table([1, , 3])).toBe(
      text("┌───┬────────┐", "│   │ Values │", "├───┼────────┤", "│ 0 │ 1      │", "│ 2 │ 3      │", "└───┴────────┘"),
    );
  });

  test("an element that is undefined is a row", () => {
    expect(Bun.inspect.table([undefined, , null, undefined])).toBe(
      text(
        "┌───┬───────────┐",
        "│   │ Values    │",
        "├───┼───────────┤",
        "│ 0 │ undefined │",
        "│ 2 │ null      │",
        "│ 3 │ undefined │",
        "└───┴───────────┘",
      ),
    );
  });

  test("an array that holds nothing is an empty table", () => {
    expect(Bun.inspect.table(new Array(5))).toBe(empty);
  });

  // Each array keeps its elements in another way: integers, doubles and values in a vector, and every element in a
  // sparse map after Object.freeze, Object.seal or Object.defineProperty.
  test.each<[string, () => unknown[]]>([
    ["integers", () => [1, , 3]],
    ["doubles", () => [1.5, , 2.5]],
    ["objects", () => [{ a: 1 }, , { a: 2 }]],
    ["undefined and null", () => [undefined, , null]],
    [
      "an Array subclass",
      () => {
        class Rows extends Array {}
        const rows = Rows.from([{ a: 1 }, { a: 2 }, { a: 3 }]);
        delete rows[1];
        return rows;
      },
    ],
    ["a frozen array", () => Object.freeze([{ a: 1 }, , { a: 2 }]) as unknown[]],
    ["a sealed array", () => Object.seal([{ a: 1 }, , { a: 2 }])],
    [
      "an array with a getter at an index",
      () => Object.defineProperty([{ a: 1 }, , , { a: 3 }], 1, { get: () => ({ a: 2 }), enumerable: true }),
    ],
    [
      "an array with an element that is not enumerable",
      () => Object.defineProperty([{ a: 1 }, { a: 2 }, { a: 3 }], 1, { enumerable: false }),
    ],
    ["an array from another realm", () => vm.runInNewContext("[{ a: 1 }, , { a: 2 }]")],
  ])("%s with a hole has the rows that Object.keys lists", (_, make) => {
    const rows = make();
    const listed = Object.fromEntries(Object.keys(rows).map(key => [key, rows[Number(key)]]));
    expect(Bun.inspect.table(rows)).toBe(Bun.inspect.table(listed));
  });

  test("a getter at an index is called once", () => {
    let calls = 0;
    const rows: unknown[] = [{ a: 1 }, , { a: 3 }];
    Object.defineProperty(rows, 1, { get: () => ({ a: ++calls + 1 }), enumerable: true });
    expect({ out: Bun.inspect.table(rows), calls }).toEqual({
      out: table("│ 0 │ 1 │", "│ 1 │ 2 │", "│ 2 │ 3 │"),
      calls: 1,
    });
  });

  test("an element that a row adds while it is printed is not a row", () => {
    const rows: unknown[] = [];
    rows.push({
      get a() {
        rows.push({ a: "added" });
        return 1;
      },
    });
    expect(Bun.inspect.table(rows)).toBe(table("│ 0 │ 1 │"));
  });

  test("a row that freezes the array while it is printed", () => {
    const rows: unknown[] = [, { a: 2 }, , { a: 3 }];
    rows[0] = {
      get a() {
        Object.freeze(rows);
        return 1;
      },
    };
    expect(Bun.inspect.table(rows)).toBe(table("│ 0 │ 1 │", "│ 1 │ 2 │", "│ 3 │ 3 │"));
  });

  test("a row that truncates the array while it is printed", () => {
    const rows: unknown[] = [, { a: 2 }, { a: 3 }];
    rows[0] = {
      get a() {
        rows.length = 2;
        return 1;
      },
    };
    expect(Bun.inspect.table(rows)).toBe(table("│ 0 │ 1 │", "│ 1 │ 2 │"));
  });

  // The getter at index 3 puts every element in the sparse map.
  test("a row that deletes a later element of the sparse map", () => {
    const rows: unknown[] = [, { a: 2 }, { a: 3 }];
    rows[0] = {
      get a() {
        delete rows[1];
        return 1;
      },
    };
    Object.defineProperty(rows, 3, { get: () => ({ a: 4 }), enumerable: true, configurable: true });
    expect(Bun.inspect.table(rows)).toBe(table("│ 0 │ 1 │", "│ 2 │ 3 │", "│ 3 │ 4 │"));
  });

  const boom = new Error("boom");
  const throws = () => ({
    get a(): never {
      throw boom;
    },
  });
  test.each<[string, () => unknown[]]>([
    ["a row", () => [throws(), { a: 2 }]],
    ["a row of a frozen array", () => Object.freeze([throws(), { a: 2 }]) as unknown[]],
    [
      "a getter at an index",
      () =>
        Object.defineProperty([{ a: 1 }, ,] as unknown[], 1, {
          get() {
            throw boom;
          },
          enumerable: true,
        }),
    ],
  ])("an error that %s throws is the error of the table", (_, make) => {
    expect(() => Bun.inspect.table(make())).toThrow(boom);
  });

  test("an Array subclass with an iterator of its own is listed by its elements", () => {
    class Rows extends Array {
      *[Symbol.iterator]() {
        yield { a: "from the iterator" };
      }
    }
    expect(Bun.inspect.table(Rows.from([{ a: 1 }]))).toBe(table("│ 0 │ 1 │"));
  });

  // A Bun.sql result is such an array: its `count` and `command` are not rows.
  test("the named properties of an array are not rows", () => {
    class Result extends Array {
      count = 2;
      command = "SELECT";
    }
    const result = Result.from([{ a: 1 }, { a: 2 }, { a: 3 }]);
    delete result[1];
    expect(Bun.inspect.table(result)).toBe(table("│ 0 │ 1 │", "│ 2 │ 3 │"));
  });

  // Such an array was listed by its own properties before, and still is.
  test("an array with no Symbol.iterator", () => {
    const rows = Object.assign(Object.setPrototypeOf([{ a: 1 }, , { a: 2 }], null), { named: { a: 3 } });
    expect(Bun.inspect.table(rows)).toBe(
      text(
        "┌───────┬───┐",
        "│       │ a │",
        "├───────┼───┤",
        "│     0 │ 1 │",
        "│     2 │ 2 │",
        "│ named │ 3 │",
        "└───────┴───┘",
      ),
    );
  });

  describe("properties", () => {
    const header = (properties: unknown[]) =>
      Bun.inspect.table([{ a: 1, b: 2 }], properties as string[]).split("\n")[1];

    test("rows with a hole", () => {
      expect(Bun.inspect.table([{ a: 1, b: 2 }, , { a: 3, b: 4 }], ["a"])).toBe(table("│ 0 │ 1 │", "│ 2 │ 3 │"));
    });

    test("a row that is undefined has no cells", () => {
      expect(Bun.inspect.table([undefined, , { a: 1 }], ["a"])).toBe(table("│ 0 │   │", "│ 2 │ 1 │"));
    });

    test("holes are one undefined column, where the first one is", () => {
      expect(Bun.inspect.table([{ a: 1, b: 2 }], ["a", , , "b"])).toBe(
        text(
          "┌───┬───┬───────────┬───┐",
          "│   │ a │ undefined │ b │",
          "├───┼───┼───────────┼───┤",
          "│ 0 │ 1 │           │ 2 │",
          "└───┴───┴───────────┴───┘",
        ),
      );
    });

    test("holes after the last name", () => {
      const properties = ["a"];
      properties.length = 1000;
      expect(header(properties)).toBe("│   │ a │ undefined │");
    });

    test("only holes", () => {
      expect(header(new Array(1000))).toBe("│   │ undefined │");
    });

    // Only a hole is folded: each of these names is a column, as before.
    test("a name that is undefined", () => {
      expect({
        names: header(["a", undefined, undefined, "b"]),
        nameThenHole: header(["a", undefined, , "b"]),
      }).toEqual({
        names: "│   │ a │ undefined │ undefined │ b │",
        nameThenHole: "│   │ a │ undefined │ undefined │ b │",
      });
    });

    // Each of these lists keeps its names in its sparse map. A name is a column whether or not it is enumerable.
    test.each<[string, () => unknown[]]>([
      ["a name that is not enumerable", () => Object.defineProperty(["a", "b"], 1, { enumerable: false })],
      ["a name that a getter gives", () => Object.defineProperty(["a"], 1, { get: () => "b" })],
      ["a frozen list", () => Object.freeze(["a", "b"]) as unknown[]],
    ])("%s", (_, properties) => {
      expect(header(properties())).toBe("│   │ a │ b │");
    });

    test("a frozen list with a hole", () => {
      expect(header(Object.freeze(["a", , "b"]) as unknown[])).toBe("│   │ a │ undefined │ b │");
    });
  });

  async function run(source: string) {
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", source],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
      // Kill switch only: each child ends by itself, with exit code 2, as soon as the table reads what it must not.
      timeout: 30_000,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode, signalCode: proc.signalCode };
  }

  // A table that visits each index below these lengths does not end. Each array has a hole at index 1000, and a read of
  // that index finds the getter on Array.prototype: such a table ends the child at once, with exit code 2.
  test.concurrent("lengths that cannot be walked", async () => {
    expect(
      await run(`
        Object.defineProperty(Array.prototype, 1000, {
          get() {
            process.exit(2);
          },
        });

        const sparse = [];
        sparse[1e9] = { a: 1 };
        console.table(sparse);

        console.table(new Array(4294967295));
        console.log(Bun.inspect.table(Object.assign([{ a: 1 }], { length: 4294967295 })));

        const vectorAndSparseMap = [{ a: 1 }, { a: 2 }];
        vectorAndSparseMap[2e9] = { a: 3 };
        console.table(vectorAndSparseMap);

        const grows = [];
        grows[0] = {
          get a() {
            grows[3e9] = { a: "added" };
            return 1;
          },
        };
        grows[1e9] = { a: 2 };
        console.table(grows);

        console.table([{ a: 1 }], new Array(4294967295));
        const names = ["a"];
        names[1e9] = "b";
        console.table([{ a: 1, b: 2 }], names);
      `),
    ).toEqual({
      stdout:
        far("│ 1000000000 │ 1 │") +
        empty +
        table("│ 0 │ 1 │") +
        "\n" +
        far("│          0 │ 1 │", "│          1 │ 2 │", "│ 2000000000 │ 3 │") +
        far("│          0 │ 1 │", "│ 1000000000 │ 2 │") +
        text("┌───┬───────────┐", "│   │ undefined │", "├───┼───────────┤", "│ 0 │           │", "└───┴───────────┘") +
        text(
          "┌───┬───┬───────────┬───┐",
          "│   │ a │ undefined │ b │",
          "├───┼───┼───────────┼───┤",
          "│ 0 │ 1 │           │ 2 │",
          "└───┴───┴───────────┴───┘",
        ),
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  // Each child ends with exit code 2 as soon as the table reads what it must not, and does not run until memory is gone.
  test.concurrent("Array.prototype[Symbol.iterator] is not called", async () => {
    expect(
      await run(`
        let yielded = 0;
        Array.prototype[Symbol.iterator] = function* () {
          for (;;) {
            if (++yielded > 5000) process.exit(2);
            yield { a: "from the iterator" };
          }
        };
        console.table([{ a: 1 }, { a: 2 }]);
        console.log("yielded=" + yielded);
      `),
    ).toEqual({
      stdout: table("│ 0 │ 1 │", "│ 1 │ 2 │") + "yielded=0\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });

  test.concurrent("an index that Array.prototype holds is not read", async () => {
    expect(
      await run(`
        let calls = 0;
        Object.defineProperty(Array.prototype, 1, {
          get() {
            if (++calls > 100) process.exit(2);
            return { a: "from the prototype" };
          },
        });
        console.table([{ a: 1 }, , { a: 2 }]);
        console.log("calls=" + calls);
      `),
    ).toEqual({
      stdout: table("│ 0 │ 1 │", "│ 2 │ 2 │") + "calls=0\n",
      stderr: "",
      exitCode: 0,
      signalCode: null,
    });
  });
});
