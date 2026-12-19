// The inputs of ../../react-compiler.test.ts, which expected.ts also runs through oxlint and ESLint. Each one is a
// directory of files that's linted in one run with no arguments except `-f json`. The inputs that weren't written for
// this test are in expected.json.

import { ESLINT_ONLY, RULE_NAMES, RULES } from "./shared.ts";

/** Returns an `.oxlintrc.json` with only `rules` enabled. */
export const rc = (rules: readonly string[] = RULE_NAMES) =>
  JSON.stringify({
    plugins: ["react"],
    categories: { correctness: "off" },
    rules: Object.fromEntries(rules.map(rule => [rule, "error"])),
  });

export type Files = Record<string, string>;

const readsRef = (comment: string) => `function Component() {
  const ref = useRef(null);
  ${comment}
  const value = ref.current;
  return <div>{value}</div>;
}
`;

/** The first label is the call, the second is the effect. */
const setsState = (beforeEffect: string, beforeCall: string) => `function Component() {
  const [state, setState] = useState(0);${beforeEffect}
  useEffect(() => {${beforeCall}
    setState(1);
  }, []);
  return <div>{state}</div>;
}
`;

export const twoLabels = setsState("", "");

const comments: Files = { ".oxlintrc.json": rc() };
for (const tool of ["eslint", "oxlint"]) {
  for (const name of ["react/refs", "react-hooks/refs", "react_hooks/refs", "refs", "react/purity"]) {
    comments[`${tool}/${name.replace("/", ".")}.jsx`] = readsRef(`// ${tool}-disable-next-line ${name}`);
  }
}
Object.assign(comments, {
  "every-rule.jsx": readsRef("// eslint-disable-next-line"),
  "same-line.jsx": readsRef("").replace("ref.current;", "ref.current; // eslint-disable-line react/refs"),
  "until-enabled.jsx": `/* eslint-disable react-hooks/refs */\n${readsRef("")}/* eslint-enable react-hooks/refs */\n${readsRef("").replace("Component", "Other")}`,
  "in-jsx.jsx": `function Component() {
  const ref = useRef(null);
  return (
    <div>
      {/* eslint-disable-next-line react/refs */}
      {ref.current}
    </div>
  );
}
`,
  "before-the-first-label.jsx": setsState("", "\n    // eslint-disable-next-line react/set-state-in-effect"),
  "before-the-second-label.jsx": setsState("\n  // eslint-disable-next-line react/set-state-in-effect", ""),
});

const notReact = (directive: string) => `export function compute(props) {${directive}
  props.value = Date.now();
  return props.value + Math.random();
}
`;

const severalRules = `function Component(props) {
  const ref = useRef(null);
  try {
    props.load();
  } finally {
    props.done();
  }
  const value = ref.current;
  props.items = [];
  return <div>{value}</div>;
}

function useThing(props) {
  props.x = 10;
  if (props.cond) later();
  return useOther({});

  function later() {
    return 5;
  }
}

function Clock() {
  return <div>{Date.now()}</div>;
}
`;

const impure = "function Component() {\n  return <div>{Date.now()}</div>;\n}\n";

/** oxlint's compiler treats `for (;;)` as `while (true)`. Upstream's reports a Todo for it. */
const forever = `import { useRef } from "react";

export function Forever(props: { a: number }) {
  const ref = useRef(0);
  const bad = ref.current;
  for (;;) {
    if (props.a) break;
  }
  return <div>{bad}</div>;
}

export function Counts(props: { a: number }) {
  let last = 0;
  for (let i = 0; ; i++) {
    if (i > props.a) break;
    last = i;
  }
  props.a = last;
  return <div>{last}</div>;
}

export function Alone(props: { a: number }) {
  for (;;) {
    if (props.a) break;
  }
  return <div>{props.a}</div>;
}
`;

/** `x = d` in a pattern has its own source location, and the value it produces gets that location. */
const defaults = `import { useState } from "react";

function useDefaultThing(): number {
  return useState(0)[0];
}

export function InAnObject({ label, useThing = useDefaultThing }: { label: string; useThing?: () => number }) {
  const v = useThing();
  return <p>{label}{v}</p>;
}

export function WithAKey({ hook: useThing = useDefaultThing }: { hook?: () => number }) {
  return <p>{useThing()}</p>;
}

export function InAnArray([useThing = useDefaultThing]: [(() => number)?]) {
  return <p>{useThing()}</p>;
}

export function useParameter(useThing = useDefaultThing) {
  return useThing();
}

export function InTheBody(props: { useThing?: () => number }) {
  const { useThing = useDefaultThing } = props;
  return <p>{useThing()}</p>;
}
`;

/** What's reported for `a = a + 1` depends on the order in which the compiler visits the loops' blocks. */
const order = `export default function Component(props) {
  let a = props.a,
    b = 0,
    c = null,
    d = 0,
    e = {};
  try {
  } catch {}
  const g1 = (p2) => {
    const h3 = (q4) => {};
    const t5 = <b x={(b = !b)}>{b}</b>;
    try {
      ({ [a]: 1 });
    } catch (err) {}
    {
    }
    {
    }
    {
    }
  };
  while (e.m0) {
    try {
    } catch (err) {}
    do {
      c = {} + (0 && <b x={g1}>{e}</b>);
      v6 = {};
      c = {};
      try {
      } catch (err) {}
    } while ({});
    const o8 = {};
    const g9 = () => {};
  }
  for (const x12 of props.x) {
    try {
      try {
        if (f0) {
          switch (g1) {
            default: {
            }
            case 0: {
            }
            case 1: {
            }
            case 2: {
              {
              }
              const g19 = () => {
                a = a + 1;
              };
              g19();
            }
          }
        }
        const o22 = {};
      } catch (e2) {}
      try {
      } catch {}
    } catch (err) {}
  }
  return (
    <div>
      {a}
      {b}
      {c}
      {d}
      {e}
    </div>
  );
}
`;

/**
 * oxc's compiler keeps each effect's own location. Upstream's uses the first write to a captured variable in place of
 * the later ones.
 */
const writes = `export default function Component(props) {
  let a = props.a;
  const read = () => a;
  const element = <div onClick={read}>{props.b}</div>;
  a = 1;
  if (props.c) {
    a = [a, 2];
  }
  a = 3;
  return element;
}
`;

/** These aren't React's hooks, despite their names. */
const ownHooks = `export function Component(props) {
  const f = useCallback(() => [props.a()], [props.a()]);
  const m = useMemo(() => [props.a()], [props.a()]);
  return <div onClick={f}>{m}</div>;
}

function useCallback<T>(callback: T, dependencies?: Array<unknown>): T {
  return callback;
}

const useMemo = <T,>(callback: () => T, dependencies?: Array<unknown>): T => callback();
`;

/** `React.useMemo` counts as React's because of the name `React`, no matter where it's imported from. */
const reactByItsName = `import React from "other";
import * as R from "react";

export function ByItsName(props) {
  const m = React.useMemo(() => [props.a()], [props.a()]);
  return <p>{m}</p>;
}

export function ByAnotherName(props) {
  const m = R.useMemo(() => [props.a()], [props.a()]);
  return <p>{m}</p>;
}
`;

/**
 * Two tags of the same kind in one `<fbt>`, at any depth. It's reported in addition to the function's other
 * diagnostics. The plugin also counts an attribute's name.
 */
const duplicateFbtTags = `function Both(props) {
  var x = 1;
  return (
    <fbt desc="d">
      <fbt:plural count={props.a} many="items">item</fbt:plural>
      <fbt:param name="n">{props.l.map(i => <fbt:plural count={i} many="things">thing</fbt:plural>)}</fbt:param>
      {x}
    </fbt>
  );
}

function OfAnotherTag(props) {
  return (
    <fbs desc="d">
      <fbs:pronoun type="subject" gender={props.a} />
      <fbs:enum enum-range={["a"]} value={props.c} />
      <fbt:enum enum-range={["a"]} value={props.c} />
    </fbs>
  );
}

function AnAttribute(props) {
  return (
    <fbt desc="d">
      <fbt:plural count={props.a} many="items">item</fbt:plural>
      <div fbt:plural="x" />
    </fbt>
  );
}
`;

/** `map` doesn't retain its arguments, so the callback doesn't get its own scope, which would depend on `i18n`. */
const callbackOfMap = `import { useMemo } from "react";
export function Component({ nodes, i18n }) {
  const grouped = useMemo(() => {
    const groups = [];
    for (const node of nodes) {
      groups.push(node);
    }
    return groups.map(key => format(key).locale(i18n.language));
  }, [nodes, i18n.language]);
  return <div>{grouped}</div>;
}
`;

/** JSX can't be evaluated earlier, and neither can an expression that contains JSX. */
const defaultsWithJsx = `export function A({ icon = { on: <Eye />, off: <Off /> } }) {
  return <div>{icon.on}</div>;
}

export function B({ Empty = () => <div /> }) {
  return <Empty />;
}

export function C({ icon = <Eye /> }) {
  return <div>{icon}</div>;
}

export function D({ icon = { on: 1 } }) {
  return <div>{icon.on}</div>;
}

export function E({ icon = [<Eye />] }) {
  return <div>{icon}</div>;
}

export function F({ text = css\`a\` }) {
  return <div>{text}</div>;
}
`;

/** Reads a ref during render at the top, followed by `n` copies of `unit`. */
export const long = (
  n: number,
  unit: (k: number) => string,
  result: (units: string) => [body: string, returns: string],
) => {
  const [body, returns] = result(Array.from({ length: n }, (_, k) => unit(k)).join("\n"));
  return `import { useCallback, useRef, useState } from "react";

export function Long(props: { a: number }) {
  const ref = useRef(0);
  const bad = ref.current;
${body}
  return ${returns};
}
`;
};

/** The compiler lowers a type cast to its own instruction, with its own location. It doesn't for `x!`. */
const casts = `function Hidden(props: Props) {
  const Dynamic = useComponent(props.kind) as any;
  const Plain = useComponent(props.kind);
  return (
    <div>
      <Dynamic />
      <Plain />
    </div>
  );
}

function Mutates(props: Props) {
  (props as any).value = 1;
  return <div />;
}

function Passes(props: Props) {
  const ref = useRef(null);
  const value = read({ ref } as Options);
  const current = ref.current as number;
  return <div>{value}{current}</div>;
}

function Depends(props: Props) {
  const value = useMemo(() => compute(props.a), [(props as any).a]);
  return <div>{value}</div>;
}

function Twice(props: Props) {
  ((props as unknown) as Mutable).value = 1;
  return <div />;
}

function NotNull(props: Props) {
  props.other!.value = 2;
  return <div />;
}
`;

const setsStateIf = (statements: string, test: string) => `import { useState } from "react";

export function Component() {
  const [state, setState] = useState(0);
  ${statements}
  if (${test}) setState(1);
  return <div>{state}</div>;
}
`;

/** The small input directories, keyed by test name. */
export const small: Record<string, Files> = {
  comments,
  "not React": {
    ".oxlintrc.json": rc(),
    // Nothing here creates JSX or calls a hook, and nothing is named like a component or a hook.
    "plain.js": notReact(""),
    "class.js": "export class Component {\n  render() {\n    this.props.a = Date.now();\n    return null;\n  }\n}\n",
    // The same function, opted in with 'use memo'.
    "asked-for.js": notReact("\n  'use memo';"),
  },
  todo: {
    ".oxlintrc.json": rc([]),
    "on/.oxlintrc.json": rc(),
    "on/a.jsx": severalRules,
    "off/.oxlintrc.json": rc(RULE_NAMES.filter(rule => rule !== "react/todo")),
    "off/a.jsx": severalRules,
    "alone/.oxlintrc.json": rc(["react/todo"]),
    "alone/a.jsx": severalRules,
  },
  // Code that oxc's fork of the compiler accepts, or reports differently, unlike the compiler in Bun.
  fork: {
    ".oxlintrc.json": rc(),
    // The `useMemo` callback counts as part of the component.
    "ref-in-memo.jsx": `function Component(props) {
  const ref = useRef(null);
  const value = useMemo(() => compute(ref), [props.a]);
  const other = (() => compute(ref))();
  return <div>{value}{other}</div>;
}
`,
    // A value that another callback captures isn't an operand of the call.
    "ref-in-callback.jsx": `function Row() {
  const pending = useRef(null);
  const handle = rating => {
    pending.current = rating;
  };
  return [1, 2].map(rating => <Pressable onPress={() => handle(rating)} />);
}

function Brush() {
  const drag = useRef(null);
  const begin = mode => e => {
    drag.current = mode;
  };
  return <div onPointerDown={begin("end")} />;
}
`,
    "parameter.jsx": `function Component({ loading, x }) {
  const read = () => loading;
  if (x) {
    loading = true;
  }
  return <div onClick={read}>{loading}</div>;
}
`,
    "literals.jsx": `function Component(props) {
  const big = 10n;
  const className = css\`color: \${props.color};\`;
  const raw = String.raw\`a\\_b\`;
  return <div className={className}>{String(big)}{raw}</div>;
}
`,
    "import.jsx": `let cached;

function Component(props) {
  const load = async () => {
    const module = await import("./module");
    cached ??= import("./other");
    return module;
  };
  return <div onClick={load} />;
}
`,
    "catch.jsx": `function Component(props) {
  const [error, setError] = useState(null);
  useEffect(() => {
    try {
      props.load();
    } catch (thrown) {
      setError(() => thrown);
    }
  });
  return <div>{error}</div>;
}
`,
    "own-name.jsx": `function Component(props) {
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      props.draw();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  });
  return <div />;
}
`,
    "own-name-of-the-component.jsx": `import { memo, useRef } from "react";

export default memo(function Tree({ items }) {
  const ref = useRef(0);
  const bad = ref.current;
  return <div>{bad}{items.map(item => <Tree key={item.id} items={item.items} />)}<Tree items={[]} /></div>;
});
`,
    // oxc's AST has a node for parentheses.
    "parentheses.tsx": `import { useRef } from "react";

export function Left(props) {
  const ref = useRef(null);
  const a = (props.a && ref.current?.height) || 0;
  const b = (ref.current?.width as number) ?? 0;
  const c = ref.current?.depth as number || 0;
  return <div>{a}{b}{c}</div>;
}

export function Defaults({ a = (<Eye />), b = props.x as any, c = (1), d = [(1)] }) {
  return <div>{a}{b}{c}{d}</div>;
}
`,
    // The tag function is called on every evaluation.
    "tagged-template.jsx": `import { useMemo } from "react";

export function Component() {
  const text = useMemo(() => t\`No country\`, []);
  return <F text={text} />;
}
`,
    // The fork reports this at the first function. Upstream reports it at the unreachable block's first instruction,
    // which is the hoisted declaration of `second`.
    "unreachable.jsx": `function Component(props) {
  return <div>{first()}</div>;

  function first() {
    return second();
  }

  function second() {
    return props.a;
  }
}
`,
    // Upstream throws an invariant for both. The fork destructures through temporaries if the captured variable has a
    // key.
    "captured-target.jsx": `export function WithAKey(props) {
  let a = [];
  let b = [];
  ({ r: a, b } = props.q());
  const g = () => a;
  return <div onClick={g}>{b}</div>;
}

export function Shorthand(props) {
  let a = [];
  let b = [];
  ({ a, b } = props.q());
  const g = () => a;
  return <div onClick={g}>{b}</div>;
}
`,
    "computed-string.jsx": `import { useRef } from "react";

export function Component({ ["data-testid"]: testId, a }) {
  const ref = useRef(0);
  const bad = ref.current;
  return <div data-testid={testId}>{a}{bad}</div>;
}
`,
    "default.jsx": `function Component({ icon = <Icon />, empty = <></>, either = props.a || other() }) {
  return <div>{icon}{empty}{either}</div>;
}
`,
    "update.jsx": `let count = 0;

test("counts", () => {
  let renders = 0;
  function Component() {
    renders++;
    count++;
    return <div />;
  }
  render(<Component />);
});
`,
    "clock.jsx": `function Component() {
  const now = new Date();
  const text = Date();
  const then = new Date(0);
  return <div>{now.getTime()}{text}{then.getTime()}</div>;
}
`,
    "arguments.jsx": `function Component() {
  return <div>{arguments.length}</div>;
}
`,
    "virtual.jsx": `import { useWindowVirtualizer } from "@tanstack/react-virtual";

function Component(props) {
  const virtualizer = useWindowVirtualizer({ count: props.count });
  return <div>{virtualizer.getTotalSize()}</div>;
}
`,
  },
  casts: { ".oxlintrc.json": rc(), "casts.tsx": casts },
  long: {
    ".oxlintrc.json": rc(),
    "statements.tsx": long(
      2000,
      k => `  const v${k} = props.a + ${k};`,
      units => [units, "<div>{bad + v0 + v1999}</div>"],
    ),
    "states.tsx": long(
      1000,
      k => `  const [s${k}, setS${k}] = useState(${k});`,
      units => [units, "<div>{bad + s0 + s999 + (setS0 === setS999 ? 0 : 1)}</div>"],
    ),
    "callbacks.tsx": long(
      2000,
      k => `  const f${k} = useCallback(() => props.a + ${k}, [props.a]);`,
      units => [units, "<div>{bad + f0() + f1999()}</div>"],
    ),
    "children.tsx": long(
      2000,
      k => `      <span>{props.a + ${k}}</span>`,
      units => ["", `(\n    <div>\n      {bad}\n${units}\n    </div>\n  )`],
    ),
  },
  order: { ".oxlintrc.json": rc(), "order.jsx": order },
  folds: {
    ".oxlintrc.json": rc(),
    "nan.jsx": setsStateIf("let n = 1;\n  n **= 1 / 0;", "n !== n"),
    "wraps.jsx": setsStateIf("let n = 1e20;\n  n |= 0;", "n === 1661992960"),
    // What libm computes, and what Bun's engine does.
    "power.jsx": setsStateIf("let n = 1.05;\n  n **= 4;", "n === 1.2155062500000002"),
    "power-in-bun.jsx": setsStateIf("let n = 1.05;\n  n **= 4;", "n === 1.21550625"),
    "zeros.jsx": setsStateIf("const n = state ? -0 : 0;", "n === 0"),
    "nans.jsx": setsStateIf("const n = state ? 0 / 0 : 0 / 0;", "n !== n"),
    "infinity.jsx": setsStateIf("const n = 1 / 0;", 'n == "infinity"'),
  },
  writes: { ".oxlintrc.json": rc(), "writes.jsx": writes },
  names: {
    ".oxlintrc.json": rc(),
    "own-hooks.tsx": ownHooks,
    "defaults-with-jsx.jsx": defaultsWithJsx,
    "react-by-its-name.jsx": reactByItsName,
    "fbt.jsx": duplicateFbtTags,
    "callback-of-map.jsx": callbackOfMap,
  },
  lowering: { ".oxlintrc.json": rc(), "forever.tsx": forever, "defaults.tsx": defaults },
  node_modules: {
    ".oxlintrc.json": rc(),
    "a.jsx": impure,
    "node_modules/package/a.jsx": impure,
    "vendor/node_modules/package/a.jsx": impure,
    // `node_modules` only has to be a substring of the path.
    "src/not_node_modules/a.jsx": impure,
  },
};

/**
 * A function isn't called during render when a function that runs during render only holds it, like an `onClick`
 * handler that's created in the callback of `map`. oxlint 1.87 reports what such a function does as done during render,
 * and so does the plugin. oxlint stopped in 1.91 (oxc-project/oxc#27315), and `bun lint` follows it. Nothing here
 * depends on another change that oxlint made between 1.87 and the version that `later` is recorded with.
 */
const capturedFunctions: Files = {
  // From #51177.
  "picker.tsx": `import { useState } from 'react';

type Preset = 'today' | 'week' | 'custom';

const PRESETS: Preset[] = ['today', 'week', 'custom'];

declare function rangeOf(preset: Preset, now: Date): [Date, Date];

// Reported: the handler is referenced from an onClick created inside \`.map()\`.
export function PickerWithMap({ onChange }: { onChange?: (range: [Date, Date]) => void }) {
  const [preset, setPreset] = useState<Preset>('week');

  const pick = (next: Preset) => {
    setPreset(next);
    if (next !== 'custom') {
      const now = new Date();
      onChange?.(rangeOf(next, now));
    }
  };

  return (
    <div>
      {PRESETS.map((p) => (
        <button key={p} type="button" onClick={() => pick(p)}>
          {p === preset ? \`[\${p}]\` : p}
        </button>
      ))}
    </div>
  );
}

// Not reported: same handler, onClick created directly in the returned JSX.
export function PickerWithoutMap({ onChange }: { onChange?: (range: [Date, Date]) => void }) {
  const [preset, setPreset] = useState<Preset>('week');

  const pick = (next: Preset) => {
    setPreset(next);
    if (next !== 'custom') {
      const now = new Date();
      onChange?.(rangeOf(next, now));
    }
  };

  return (
    <button type="button" onClick={() => pick('today')}>
      {preset}
    </button>
  );
}
`,
  // The callback of `map` runs during render. It only creates the handlers.
  "handlers-in-a-map.jsx": `const ITEMS = [{ id: "a" }, { id: "b" }];

export function HelperCalledFromAHandler({ onPick }) {
  function handlePick(item) {
    onPick(item.id, Date.now());
  }
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}

export function InlineHandler() {
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => Date.now()} />
      ))}
    </div>
  );
}

export function HandlerPassedByName() {
  function handlePick() {
    Math.random();
  }
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={handlePick} />
      ))}
    </div>
  );
}

export function OutsideTheMap({ onPick }) {
  function handlePick(item) {
    onPick(item.id, Date.now());
  }
  return (
    <div>
      <button onClick={() => handlePick(ITEMS[0])} />
    </div>
  );
}

export function ArrowHelper({ onPick }) {
  const stamp = item => onPick(item.id, performance.now());
  return (
    <ul>
      {ITEMS.filter(item => item.id).map(item => (
        <li key={item.id} onClick={() => stamp(item)} onKeyDown={event => stamp(event.target)} />
      ))}
    </ul>
  );
}

export function TwoLevels({ groups, onPick }) {
  function handlePick(item) {
    onPick(item.id, Math.random());
  }
  return (
    <div>
      {groups.map(group => (
        <ul key={group.id}>
          {group.items.map(item => (
            <li key={item.id} onClick={() => handlePick(item)} />
          ))}
        </ul>
      ))}
    </div>
  );
}

export function HandlerThatCallsAHelper({ onPick }) {
  const stamp = () => Math.random();
  const handlePick = item => onPick(item.id, stamp());
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}
`,
  // Other things that run during render and only hold the handler.
  "without-a-map.jsx": `import { useMemo } from "react";

const ITEMS = [{ id: "a" }, { id: "b" }];

export function Loop({ onPick }) {
  const handlePick = item => onPick(item.id, Date.now());
  const rows = [];
  for (const item of ITEMS) {
    rows.push(<button key={item.id} onClick={() => handlePick(item)} />);
  }
  return <div>{rows}</div>;
}

export function RenderHelper({ onPick }) {
  const handlePick = item => onPick(item.id, Date.now());
  const row = item => <button key={item.id} onClick={() => handlePick(item)} />;
  return <div>{row(ITEMS[0])}</div>;
}

export function Option({ onPick }) {
  const handlePick = item => onPick(item.id, Math.random());
  const table = makeTable({ onRowClick: item => handlePick(item) });
  return <div>{table}</div>;
}

export function ObjectOfHandlers({ onPick }) {
  const handlers = {
    pick: item => onPick(item.id, Math.random()),
  };
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlers.pick(item)} />
      ))}
    </div>
  );
}

export function InAMemo({ onPick }) {
  const handlePick = item => onPick(item.id, Date.now());
  const rows = useMemo(
    () => ITEMS.map(item => <button key={item.id} onClick={() => handlePick(item)} />),
    [handlePick],
  );
  return <div>{rows}</div>;
}

export function OneOfTwo({ onPick, fast }) {
  const quick = item => onPick(item.id, Date.now());
  const slow = item => onPick(item.id, Math.random());
  const handlePick = fast ? quick : slow;
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}

export function HandlerThatReturnsAHandler({ onPick }) {
  const handlePick = item => () => onPick(item.id, Date.now());
  return <div>{wrap(() => () => handlePick(ITEMS[0]))}</div>;
}
`,
  // However the handler is made. `OrNothing` and `InARef` are still reported: what the callback captured isn't a
  // function to the compiler.
  "kinds-of-handlers.jsx": `import { useCallback, useRef } from "react";

const ITEMS = [{ id: "a" }, { id: "b" }];

export function Memoized({ onPick }) {
  const handlePick = useCallback(item => onPick(item.id, Date.now()), [onPick]);
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}

export function DeclaredAfterTheJsx({ onPick }) {
  const rows = ITEMS.map(item => <button key={item.id} onClick={() => handlePick(item)} />);
  function handlePick(item) {
    onPick(item.id, Date.now());
  }
  return <div>{rows}</div>;
}

export function AssignedLater({ onPick, fast }) {
  let handlePick = item => onPick(item.id, Date.now());
  if (fast) {
    handlePick = item => onPick(item.id, Math.random());
  }
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}

export function FromAnObject({ onPick }) {
  const { handlePick } = { handlePick: item => onPick(item.id, Date.now()) };
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}

export function Async({ onPick }) {
  const handlePick = async item => {
    await onPick(item.id, Date.now());
  };
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}

export function Bound({ onPick }) {
  const handlePick = item => onPick(item.id, Date.now());
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={handlePick.bind(null, item)} />
      ))}
    </div>
  );
}

export function OrNothing({ onPick, disabled }) {
  const pick = item => onPick(item.id, Date.now());
  const handlePick = disabled ? undefined : pick;
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}

export function InARef({ onPick }) {
  const handlePick = useRef(item => onPick(item.id, Date.now()));
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick.current(item)} />
      ))}
    </div>
  );
}
`,
  // Calls that do run during render are still reported.
  "called-during-render.jsx": `const ITEMS = [{ id: "a" }, { id: "b" }];

export function InTheMapCallback() {
  return <div>{ITEMS.map(item => Date.now())}</div>;
}

export function HelperCalledFromTheMapCallback() {
  function getTime() {
    return Date.now();
  }
  return <div>{ITEMS.map(item => getTime())}</div>;
}

export function HandlerAndCall({ onPick }) {
  function stamp(item) {
    return onPick(item.id, Date.now());
  }
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => stamp(item)}>
          {stamp(item)}
        </button>
      ))}
    </div>
  );
}

export function HelperOfAHelper() {
  const stamp = item => item.id + Math.random();
  const row = item => <li key={item.id}>{stamp(item)}</li>;
  return <ul>{ITEMS.map(item => row(item))}</ul>;
}

export function PassedToAFunction() {
  const stamp = () => Math.random();
  const value = compute(() => stamp());
  return <div>{value}</div>;
}

export function PassedByName() {
  const stamp = () => Math.random();
  const value = compute(stamp);
  return <div>{value}</div>;
}

export function CalledInTheBody() {
  const stamp = () => Math.random();
  const rows = ITEMS.map(item => (
    <button key={item.id} onClick={() => stamp()} />
  ));
  return <div data-stamp={stamp()}>{rows}</div>;
}

export function RenderProp({ List }) {
  const stamp = item => item.id + Math.random();
  return <List>{item => <li key={item.id}>{stamp(item)}</li>}</List>;
}
`,
  "use-memo.jsx": `import { useMemo } from "react";

export function useDuringRender() {
  function later(n) {
    return n;
  }
  return useMemo(() => later(performance.now()), [later]);
}
`,
  // The callback both holds the function and calls it, or calls something that does. The order doesn't matter.
  "two-ways-in-one-walk.jsx": `const ITEMS = [{ id: "a" }, { id: "b" }];

export function RowThenHandler() {
  const stamp = item => item.id + Math.random();
  const row = item => stamp(item);
  return (
    <div>
      {ITEMS.map(item => {
        row(item);
        return <b key={item.id} onClick={() => stamp(item)} />;
      })}
    </div>
  );
}

export function HandlerThenRow() {
  const stamp = item => item.id + Math.random();
  const row = item => stamp(item);
  return (
    <div>
      {ITEMS.map(item => {
        const b = <b key={item.id} onClick={() => stamp(item)} />;
        row(item);
        return b;
      })}
    </div>
  );
}

export function AliasThenHandler() {
  const stamp = item => item.id + Math.random();
  const again = stamp;
  return (
    <div>
      {ITEMS.map(item => {
        again(item);
        return <b key={item.id} onClick={() => stamp(item)} />;
      })}
    </div>
  );
}

export function HandlerThenAlias() {
  const stamp = item => item.id + Math.random();
  const again = stamp;
  return (
    <div>
      {ITEMS.map(item => {
        const b = <b key={item.id} onClick={() => stamp(item)} />;
        again(item);
        return b;
      })}
    </div>
  );
}

export function RowJsx() {
  const stamp = item => item.id + Math.random();
  const row = item => <i>{stamp(item)}</i>;
  return (
    <div>
      {ITEMS.map(item => (
        <b key={item.id} onClick={() => stamp(item)}>
          {row(item)}
        </b>
      ))}
    </div>
  );
}

export function JsxRow() {
  const stamp = item => item.id + Math.random();
  const row = item => <i>{stamp(item)}</i>;
  return (
    <div>
      {ITEMS.map(item => (
        <b key={item.id} title={row(item)} onClick={() => stamp(item)} />
      ))}
    </div>
  );
}

export function TwoHelpers() {
  const stamp = item => item.id + Math.random();
  const hold = item => () => stamp(item);
  const call = item => stamp(item);
  return <div>{ITEMS.map(item => [hold(item), call(item)])}</div>;
}

export function TwoHelpersMirrored() {
  const stamp = item => item.id + Math.random();
  const hold = item => () => stamp(item);
  const call = item => stamp(item);
  return <div>{ITEMS.map(item => [call(item), hold(item)])}</div>;
}
`,
  // One callback holds the function, and another one or the component calls it.
  "order-of-walks.jsx": `const ITEMS = [{ id: "a" }, { id: "b" }];

export function CapturedThenCalled() {
  const stamp = item => item.id + Math.random();
  const rows = ITEMS.map(item => <button key={item.id} onClick={() => stamp(item)} />);
  const labels = ITEMS.map(item => stamp(item));
  return <div data-labels={labels}>{rows}</div>;
}

export function CalledThenCaptured() {
  const stamp = item => item.id + Math.random();
  const labels = ITEMS.map(item => stamp(item));
  const rows = ITEMS.map(item => <button key={item.id} onClick={() => stamp(item)} />);
  return <div data-labels={labels}>{rows}</div>;
}

export function CapturedThenPassed() {
  const stamp = item => item.id + Math.random();
  const rows = ITEMS.map(item => <button key={item.id} onClick={() => stamp(item)} />);
  compute(stamp);
  return <div>{rows}</div>;
}

export function CapturedThenRendered({ List }) {
  const stamp = item => item.id + Math.random();
  const rows = ITEMS.map(item => <button key={item.id} onClick={() => stamp(item)} />);
  return <List rows={rows}>{item => stamp(item)}</List>;
}
`,
  // These do run during render. Only `OptionalCall` is reported: the callback has to call the function by its name.
  "not-called-by-name.jsx": `const ITEMS = [{ id: "a", items: [{ id: "b" }] }];

export function NestedMap() {
  const stamp = item => item.id + Math.random();
  return (
    <ul>
      {ITEMS.map(group => (
        <li key={group.id}>{group.items.map(item => stamp(item))}</li>
      ))}
    </ul>
  );
}

export function Alias() {
  const stamp = item => item.id + Math.random();
  return (
    <ul>
      {ITEMS.map(item => {
        const again = stamp;
        return <li key={item.id}>{again(item)}</li>;
      })}
    </ul>
  );
}

export function DotCall() {
  const stamp = item => item.id + Math.random();
  return (
    <ul>
      {ITEMS.map(item => (
        <li key={item.id}>{stamp.call(null, item)}</li>
      ))}
    </ul>
  );
}

export function New() {
  function Stamp(item) {
    return { value: item.id + Math.random() };
  }
  return (
    <ul>
      {ITEMS.map(item => (
        <li key={item.id}>{new Stamp(item).value}</li>
      ))}
    </ul>
  );
}

export function PassedByNameInside() {
  const stamp = item => item.id + Math.random();
  return (
    <ul>
      {ITEMS.map(group => (
        <li key={group.id}>{group.items.map(stamp)}</li>
      ))}
    </ul>
  );
}

export function PassedToAFunctionInside() {
  const stamp = item => item.id + Math.random();
  return (
    <ul>
      {ITEMS.map(item => (
        <li key={item.id}>{compute(stamp)}</li>
      ))}
    </ul>
  );
}

export function ClosureCalledInside() {
  const stamp = item => item.id + Math.random();
  return (
    <ul>
      {ITEMS.map(item => {
        const label = () => stamp(item);
        return <li key={item.id}>{label()}</li>;
      })}
    </ul>
  );
}

export function CalledWhereItIsCreated() {
  const stamp = item => item.id + Math.random();
  return (
    <ul>
      {ITEMS.map(item => (
        <li key={item.id}>{(() => stamp(item))()}</li>
      ))}
    </ul>
  );
}

export function MethodInTheCallback() {
  const stamp = item => item.id + Math.random();
  const api = { stamp };
  return (
    <ul>
      {ITEMS.map(item => (
        <li key={item.id}>{api.stamp(item)}</li>
      ))}
    </ul>
  );
}

export function MethodInTheBody() {
  const clock = { now: () => Date.now() };
  return <time>{clock.now()}</time>;
}

export function OptionalCall() {
  const stamp = item => item.id + Math.random();
  return (
    <ul>
      {ITEMS.map(item => (
        <li key={item.id}>{stamp?.(item)}</li>
      ))}
    </ul>
  );
}
`,
  // A handler that's created in a function that is passed to a component is still reported.
  "render-prop.jsx": `export function RenderProp({ rows, onPick }) {
  const handlePick = row => onPick(row.id, Date.now());
  return <List rows={rows} renderRow={row => <Row key={row.id} onClick={() => handlePick(row)} />} />;
}

export function FunctionAsChildren({ rows, onPick }) {
  const handlePick = row => onPick(row.id, Math.random());
  return <List rows={rows}>{row => <Row key={row.id} onClick={() => handlePick(row)} />}</List>;
}

export function MutatedAfterTheRenderProp({ rows, dense, onPick }) {
  const options = {};
  const handlePick = row => onPick(row.id, Date.now());
  const renderRow = row => <Row key={row.id} {...rowProps(row, options)} onClick={() => handlePick(row)} />;
  options.dense = dense;
  return <List rows={rows} renderRow={renderRow} />;
}
`,
  // A handler that captured a variable that's declared after it is still reported. oxlint stopped in 1.97.
  "later-declaration.jsx": `import { useState } from "react";

export function ReadsALaterState({ onPick, timed }) {
  const pickNow = () => {
    if (!timed) {
      onPick(day);
      return;
    }
    onPick(Date.now());
  };
  const [day] = useState("2026-12-07");
  return <button onClick={pickNow}>Today</button>;
}

export function ReadsAnEarlierState({ onPick, timed }) {
  const [day] = useState("2026-12-07");
  const pickNow = () => {
    if (!timed) {
      onPick(day);
      return;
    }
    onPick(Date.now());
  };
  return <button onClick={pickNow}>Today</button>;
}

export function ReadsALaterObject({ onPick }) {
  const pickNow = () => onPick(options.day, Math.random());
  const options = { day: "monday" };
  options.week = 1;
  return <button onClick={pickNow}>Today</button>;
}

export function CalledAfterTheDeclaration() {
  const stamp = () => day + Math.random();
  const [day] = useState("2026-12-07");
  return <div>{stamp()}</div>;
}
`,
  // The function is one of two. In `OneOfTwoFirst`, `slow` is called during render and isn't reported: the walk came to
  // `stamp` from `quick` before it came to it from `call`, and doesn't go on from there twice.
  "one-of-two-functions.jsx": `const ITEMS = [{ id: "a" }];

export function OtherFunctionFirst({ fast }) {
  const quick = item => item.id + Math.random();
  const slow = item => item.id + Date.now();
  const stamp = fast ? quick : slow;
  const hold = item => () => stamp(item);
  const call = item => [quick(item), stamp(item)];
  return <div>{ITEMS.map(item => [call(item), hold(item)])}</div>;
}

export function OneOfTwoFirst({ fast }) {
  const quick = item => item.id + Math.random();
  const slow = item => item.id + Date.now();
  const stamp = fast ? quick : slow;
  const hold = item => () => stamp(item);
  const call = item => [stamp(item), quick(item)];
  return <div>{ITEMS.map(item => [call(item), hold(item)])}</div>;
}
`,
  // A call that is never reached still counts as a call by name, so both handlers are reported.
  "dead-code.jsx": `const ITEMS = [{ id: "a" }];

export function CallAfterReturn({ onPick }) {
  const pick = item => onPick(item.id, Date.now());
  return (
    <div>
      {ITEMS.map(item => {
        return <button key={item.id} onClick={() => pick(item)} />;
        pick(item);
      })}
    </div>
  );
}

export function CallInDeadBranch({ onPick }) {
  const pick = item => onPick(item.id, Date.now());
  return (
    <div>
      {ITEMS.map(item => {
        if (false) {
          pick(item);
        }
        return <button key={item.id} onClick={() => pick(item)} />;
      })}
    </div>
  );
}
`,
  // `react/globals` and `react/immutability` report through the same path.
  "other-rules.jsx": `const ITEMS = [{ id: "a" }, { id: "b" }];
let picked = null;

export function WritesAGlobalInAHandler() {
  const handlePick = item => {
    picked = item;
  };
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => handlePick(item)} />
      ))}
    </div>
  );
}

export function WritesAGlobalDuringRender() {
  const remember = item => {
    picked = item;
  };
  return (
    <div>
      {ITEMS.map(item => (
        <span key={item.id}>{remember(item)}</span>
      ))}
    </div>
  );
}

export function MutatesAGlobalInAHandler() {
  const open = item => {
    window.location.href = "/" + item.id;
  };
  return (
    <div>
      {ITEMS.map(item => (
        <button key={item.id} onClick={() => open(item)} />
      ))}
    </div>
  );
}

export function MutatesAGlobalDuringRender() {
  const open = item => {
    window.location.href = "/" + item.id;
  };
  return (
    <div>
      {ITEMS.map(item => (
        <span key={item.id}>{open(item)}</span>
      ))}
    </div>
  );
}
`,
};

/** The inputs for which `bun lint` follows a later oxlint than the one that reports `small`, without a config. */
export const later: Record<string, Files> = { "captured functions": capturedFunctions };

type RawDiagnostic = { filename?: string; url?: string; [key: string]: unknown };

/** Returns the same value with every object's keys sorted. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1));
  return Object.fromEntries(entries.map(([key, item]) => [key, ordered(item)]));
}

/**
 * Groups a `-f json` report's diagnostics by file. Drops the filename and the rule's docs URL, and sorts them so the
 * order doesn't depend on the tool.
 */
export function byFile(report: { diagnostics: RawDiagnostic[] }): Record<string, unknown[]> {
  const files = new Map<string, string[]>();
  for (const { filename = "", url, ...diagnostic } of report.diagnostics) {
    const path = filename.replaceAll("\\", "/");
    if (!files.has(path)) files.set(path, []);
    files.get(path)!.push(JSON.stringify(ordered(diagnostic)));
  }
  const sorted = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  return Object.fromEntries(sorted.map(([path, found]) => [path, found.sort().map(it => JSON.parse(it))]));
}

// ── ESLint, with eslint-plugin-react-hooks ──

/** The plugin's compiler rules. */
export const ESLINT_RULES = [
  ...RULES.map(([rule]) => `react-hooks/${rule}`),
  ...ESLINT_ONLY.map(([rule]) => `react-hooks/${rule}`),
  "react-hooks/component-hook-factories",
];

/** An `eslint.config.js`. It only names the plugin and typescript-eslint's parser, which are built in to `bun lint`. */
export const eslintConfig = `export default [
  {
    files: ["**/*.{js,jsx,ts,tsx}"],
    plugins: { "react-hooks": { meta: { name: "eslint-plugin-react-hooks" } } },
    rules: ${JSON.stringify(Object.fromEntries(ESLINT_RULES.map(rule => [rule, "error"])))},
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: "off" },
  },
  { files: ["**/*.{ts,tsx}"], languageOptions: { parser: { meta: { name: "typescript-eslint/parser" } } } },
];
`;

const extraDependency = (parameters: string) => `function Component(${parameters}) {
  const value = useMemo(() => [a], [a, b]);
  return <div>{value}</div>;
}
`;

export const eslintSmall: Files = {
  // The plugin parses `.ts` and `.tsx` files with Babel, which records the filename and each node's offsets.
  "typescript.tsx": extraDependency("{ a, b }: { a: number; b: number }"),
  // It parses everything else with Hermes, which records neither, so there's no filename line and no suggestion that
  // needs the dependency list's offsets.
  "javascript.jsx": extraDependency("{ a, b }"),
  // A location that spans more than ten lines.
  "long.jsx": `function Component(props) {
  let value = 0;
  try {
${["a", "b", "c", "d", "e", "f", "g", "h", "i"].map(name => `    value += props.${name};\n`).join("")}  } finally {
    props.done();
  }
  return <div>{value}</div>;
}
`,
  "casts.tsx": casts,
  "defaults.tsx": defaults,
  "writes.jsx": writes,
  "own-hooks.tsx": ownHooks,
  "defaults-with-jsx.jsx": defaultsWithJsx,
  "react-by-its-name.jsx": reactByItsName,
  "fbt.jsx": duplicateFbtTags,
  "callback-of-map.jsx": callbackOfMap,
  "disabled.jsx": readsRef("// eslint-disable-next-line react-hooks/refs"),
  "flow-hook.jsx": readsRef("// $FlowFixMe[react-rule-hook]"),
  "flow-ref.jsx": readsRef("// $FlowFixMe[react-rule-unsafe-ref]"),
  "flow-other.jsx": readsRef("// $FlowFixMe[other]"),
  // typescript-eslint parses it. Babel, with the plugin's options, doesn't.
  "decorator.tsx": `@sealed\nclass Store {}\n\n${readsRef("")}`,
  // No function is named like a component or a hook, so the plugin doesn't compile anything.
  "memo.jsx": `export default memo(props => {
  const ref = useRef(null);
  const value = ref.current;
  return <div>{value}</div>;
});
`,
};

type EslintMessage = {
  ruleId: string | null;
  severity: number;
  message: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
  suggestions?: { desc: string; fix: { range: [number, number]; text: string } }[];
};
type EslintResult = { filePath: string; messages: EslintMessage[]; suppressedMessages: EslintMessage[] };

/**
 * Groups ESLint's `-f json` results by file, for files with messages (including suppressed ones). Paths are made
 * relative to one of `directories`, which becomes `<dir>` in message text.
 */
export function byEslintFile(results: EslintResult[], directories: string[]) {
  const inside = (path: string) => {
    const directory = directories.find(it => path.startsWith(it));
    return directory === undefined ? null : path.slice(directory.length + 1).replaceAll("\\", "/");
  };
  const plain = (it: EslintMessage) => ({
    ruleId: it.ruleId,
    severity: it.severity,
    // The line above a code frame: `path:line:column`.
    message: it.message.replace(/^.+(?=:\d+:\d+$)/gm, path => (inside(path) === null ? path : `<dir>/${inside(path)}`)),
    line: it.line,
    column: it.column,
    endLine: it.endLine,
    endColumn: it.endColumn,
    suggestions: (it.suggestions ?? []).map(({ desc, fix }) => ({ desc, range: fix.range, text: fix.text })),
  });
  const files: Record<string, { messages: ReturnType<typeof plain>[]; suppressed: ReturnType<typeof plain>[] }> = {};
  for (const { filePath, messages, suppressedMessages } of results) {
    if (messages.length + suppressedMessages.length === 0) continue;
    files[inside(filePath) ?? filePath] = { messages: messages.map(plain), suppressed: suppressedMessages.map(plain) };
  }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Reduces each message to its rule, location and first line. */
export const briefly = (files: ReturnType<typeof byEslintFile>) =>
  Object.fromEntries(
    Object.entries(files).map(([path, { messages }]) => [
      path,
      messages.map(
        it => `${it.ruleId} ${it.line}:${it.column}-${it.endLine}:${it.endColumn} ${it.message.split("\n")[0]}`,
      ),
    ]),
  );
