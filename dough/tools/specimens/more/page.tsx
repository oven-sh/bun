/** @jsxRuntime classic */
/** @jsx h */
/** @jsxFrag Fragment */
"use client";

import { Deck, laneMetres, routes, type RouteName, type Sailing, type Vehicle } from "./model";

declare const console: { log(text: string): void };

/* ---------- JSX declarations ---------- */

type Key = string | number;
type Child = VNode | string | number | boolean | null | undefined | readonly Child[];
type Ref<T> = { current: T | null } | ((instance: T | null) => void);
type FC<P = {}> = ((props: P) => Child) & { displayName?: string };
type ComponentType<P = {}> = FC<P> | (new (props: P) => Component<P, any>);
type PropsOf<T> = T extends keyof JSX.IntrinsicElements ? JSX.IntrinsicElements[T] : T extends ComponentType<infer P> ? P : never;
type Handler<T, E = {}> = { bivariance(event: E & { currentTarget: T; preventDefault(): void }): void }["bivariance"];
interface VNode { type: string | ComponentType<any>; props: Record<string, unknown> }
interface El { focus(): void; scrollTop: number }
interface Field extends El { value: string; checked: boolean }

interface Aria {
  role?: "alert" | "button" | "list" | "status" | "tab" | "tablist" | "img" | (string & {});
  [aria: `aria-${string}`]: string | number | boolean | undefined;
  [data: `data-${string}`]: unknown;
}
interface Attrs<T = El> extends Aria {
  key?: Key;
  ref?: Ref<T>;
  id?: string;
  className?: string | false;
  title?: string;
  hidden?: boolean;
  tabIndex?: number;
  style?: { [name: `--${string}`]: string | number } & Partial<Record<"color" | "width" | "gridArea" | "opacity", string | number>>;
  children?: Child;
  dangerouslySetInnerHTML?: { __html: string };
  onClick?: Handler<T, { shiftKey: boolean }>;
  onKeyDown?: Handler<T, { key: string }>;
}
interface FieldAttrs extends Attrs<Field> {
  name?: string; type?: string; value?: string | number; checked?: boolean; disabled?: boolean;
  min?: number; max?: number; placeholder?: string; required?: boolean;
  onChange?: Handler<Field>;
}
type Svg = Attrs & { [attribute: string]: unknown };
type Plain = "div" | "span" | "p" | "b" | "em" | "small" | "h1" | "h2" | "h3" | "ul" | "li" | "section" | "header" | "footer"
  | "main" | "nav" | "table" | "thead" | "tbody" | "tr" | "br" | "hr" | "pre" | "code" | "fieldset" | "legend" | "style";

declare global {
  namespace JSX {
    type Element = VNode;
    type ElementType = string | ComponentType<any>;
    type LibraryManagedAttributes<C, P> = C extends { defaultProps: infer D } ? Omit<P, keyof D> & Partial<Pick<P, keyof D & keyof P>> : P;
    interface ElementClass { render(): Child }
    interface ElementAttributesProperty { props: {} }
    interface ElementChildrenAttribute { children: {} }
    interface IntrinsicAttributes { key?: Key }
    interface IntrinsicClassAttributes<T> { ref?: Ref<T> }
    interface IntrinsicElements extends Record<Plain, Attrs> {
      a: Attrs & { href?: string; target?: string; rel?: string };
      img: Attrs & { src: string; alt: string; loading?: "lazy" | "eager" };
      label: Attrs & { htmlFor?: string };
      form: Attrs & { onSubmit?: Handler<El>; noValidate?: boolean };
      th: Attrs & { scope?: "row" | "col"; colSpan?: number };
      td: Attrs & { colSpan?: number };
      time: Attrs & { dateTime: string };
      input: FieldAttrs; select: FieldAttrs; option: FieldAttrs; button: FieldAttrs;
      svg: Svg; path: Svg; circle: Svg;
      "tide-gauge": Attrs & { port: string; metric?: boolean };
    }
  }
}

/* ---------- A runtime that renders once ---------- */

function h(type: VNode["type"], props: object | null, ...children: Child[]): VNode {
  const defaults = (type as { defaultProps?: object }).defaultProps;
  return { type, props: { ...defaults, ...props, ...(children.length ? { children: children.length > 1 ? children : children[0] } : {}) } };
}
const Fragment: FC<{ children?: Child }> = ({ children }) => children;

abstract class Component<P = {}, S = {}> {
  state = {} as Readonly<S>;
  constructor(readonly props: Readonly<P>) {}
  setState<K extends keyof S>(next: Pick<S, K> | ((state: Readonly<S>) => Pick<S, K>)) {
    this.state = { ...this.state, ...(typeof next === "function" ? next(this.state) : next) };
  }
  abstract render(): Child;
}

const useState = <S,>(initial: S | (() => S)) => [initial instanceof Function ? initial() : initial, (_: S | ((old: S) => S)) => {}] as const;
const useRef = <T extends unknown>(current: T | null = null) => ({ current });
const useMemo = <T,>(make: () => T, _deps: readonly unknown[]): T => make();
const useEffect = (_effect: () => void | (() => void), _deps?: unknown[]) => {};
function useReducer<S, A>(reduce: (state: S, action: A) => S, state: S): [S, (action: A) => void] {
  return [state, (action) => void (state = reduce(state, action))];
}
function createContext<T>(value: T) {
  const Provider = (props: { value: T; children: Child }) => ((value = props.value), props.children);
  return { Provider, Consumer: ({ children }: { children(value: T): Child }) => children(value), use: () => value };
}
function forwardRef<T, P>(render: (props: P, ref?: Ref<T>) => Child): FC<P & { ref?: Ref<T> }> {
  return ({ ref, ...props }) => render(props as P, ref);
}

function toHtml(node: Child): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return `${node}`.replace(/[<&]/g, (c) => `&#${c.charCodeAt(0)};`);
  if (!("type" in node)) return node.map(toHtml).join("");
  const { type, props } = node;
  if (typeof type === "string") return `<${type}>${toHtml(props.children as Child)}</${type}>`;
  return toHtml(type.prototype?.render ? new (type as new (p: {}) => Component)(props).render() : (type as FC)(props));
}

/* ---------- Components ---------- */

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");
const Locale = createContext<{ lang: "en" | "fr"; currency: string }>({ lang: "en", currency: "€" });

type BoxProps<As extends keyof JSX.IntrinsicElements> = { as?: As; gap?: 0 | 1 | 2 } & Omit<PropsOf<As>, "as">;
function Box<As extends keyof JSX.IntrinsicElements = "div">({ as, gap = 0, ...rest }: BoxProps<As>) {
  const Tag = (as ?? "div") as "div";
  return <Tag {...(rest as Attrs)} style={{ "--gap": gap, width: `calc(100% - ${gap}rem)` }} />;
}

type ButtonProps = { children: Child; busy?: boolean } & (
  | { href: string; onClick?: never }
  | { href?: undefined; onClick: PropsOf<"button">["onClick"] }
);
export const Button: FC<ButtonProps> = ({ busy, children, ...props }) =>
  props.href !== undefined
    ? <a className="btn" href={props.href} rel="noreferrer">{children}</a>
    : <button type="button" className={cx("btn", busy && "btn--busy")} disabled={busy} onClick={props.onClick}>{busy ? "…" : children}</button>;
Button.displayName = "Button";

const Input = forwardRef<Field, PropsOf<"input"> & { label: string; error?: string }>(function Input({ label, error, id = label, ...rest }, ref) {
  return (
    <p className={cx("field", error && "field--bad")}>
      <label htmlFor={id}>{label}{rest.required && <span aria-hidden>*</span>}</label>
      <input ref={ref} id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} {...rest} />
      {error ? <small id={id + "-error"} role="alert">{error}</small> : null}
    </p>
  );
});

interface Column<T> { key: keyof T & string; title?: Child; render?(row: T, index: number): Child }
function Table<T extends { id: Key }>(props: { rows: readonly T[]; columns: Column<T>[]; empty?: JSX.Element }) {
  const { rows, columns, empty = <em>No rows</em> } = props;
  return (
    <table>
      <thead><tr>{columns.map(({ key, title = key }) => <th key={key} scope="col">{title}</th>)}</tr></thead>
      <tbody>
        {rows.length === 0 && <tr><td colSpan={columns.length}>{empty}</td></tr>}
        {rows.map((row, i) => (
          <tr key={row.id} className={i % 2 === 1 && "odd"}>
            {columns.map((column) => {
              const value = column.render?.(row, i) ?? String(row[column.key]);
              return <td {...{ "data-label": column.key }} key={column.key}>{value}</td>;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

class Boundary extends Component<{ fallback(error: Error): Child; retries: number; children: Child }, { error?: Error; tries: number }> {
  static defaultProps = { retries: 2 };
  static getDerivedStateFromError = (error: Error) => ({ error });
  override state: { error?: Error; tries: number } = { tries: 0 };
  private Notice = ({ text }: { text: string }) => <b>{text}</b>;
  retry() { this.setState(({ tries }) => ({ tries: tries + 1 })); }

  render() {
    if (this.state.error) return this.props.fallback(this.state.error);
    return <>{this.state.tries > this.props.retries && <this.Notice text="Giving up" />}{this.props.children}</>;
  }
}

function withLocale<P extends { currency: string }>(Inner: ComponentType<P>) {
  return (props: Omit<P, "currency">) => <Locale.Consumer>{({ currency }) => <Inner {...(props as P)} currency={currency} />}</Locale.Consumer>;
}
const Price = withLocale(({ amount, currency }: { amount: number; currency: string }) => <>{currency}&#8239;{amount.toFixed(2)}</>);

const icons = {
  car: <path d="M2 10h12l-2-5H4z" />,
  bike: <><circle cx={4} cy="11" r={3} /><circle cx={12} cy="11" r={3} strokeWidth={1.5} /></>,
  lorry: <path d='M1 4h9v7H1zM10 7h4v4h-4' fillRule="evenodd" />,
} satisfies Record<Vehicle["kind"], JSX.Element>;

function DeckBadge({ deck }: { deck: Deck }) {
  switch (deck) {
    case Deck.Crew: return null;
    case Deck.Sun: return <span title="It's &quot;open air&quot;">☀️ Sun&nbsp;deck</span>;
    default: return deck.toUpperCase();
  }
}

type Action = { type: "add"; vehicle: Vehicle } | { type: "remove"; index: number } | { type: "clear" };
const reducer = (state: Vehicle[], action: Action): Vehicle[] =>
  action.type === "add" ? [...state, action.vehicle] : action.type === "remove" ? state.filter((_, i) => i !== action.index) : [];

const UI = { Layout: { Main: (p: Attrs) => <main {...p} /> } };

export async function Status({ load, as: As = "p" }: { load: () => Promise<string[]>; as?: "p" | "footer" }) {
  const lines: Child[] = [];
  for (const line of await load()) lines.push(<code key={line}>{line}</code>, <br />);
  return <As hidden={lines.length < 1}>{lines}</As>;
}

export default function BookingPage({ sailings, note }: { sailings: Sailing[]; note?: string }) {
  const [route, setRoute] = useState<RouteName>("north");
  const [name, setName] = useState("");
  const [vehicles, dispatch] = useReducer(reducer, [{ kind: "bike" }, { kind: "car", length: 4.5 }]);
  const first = useRef<Field>(), boundary = useRef<Boundary>();
  const metres = useMemo(() => vehicles.reduce((sum, v) => sum + laneMetres(v), 0), [vehicles]);
  useEffect(() => { first.current!.focus(); return () => boundary.current?.retry(); }, []);

  return (
    <Locale.Provider value={{ lang: "fr", currency: "EUR" }}>
      <style>{`.btn--busy::after { content: "\\2026" }`}</style>
      <UI.Layout.Main
        id="booking" // the skip link points here
        /* no tab stop */ tabIndex={-1}
        data-route={route}
      >
        <Box as="nav" gap={1} role="tablist">
          {(Object.keys(routes) as RouteName[]).map((key) => (
            <Button key={key} busy={key === route} onClick={(event) => (event.shiftKey ? undefined : setRoute(key))}>
              {routes[key].from} &rarr; {routes[key].to}
            </Button>
          ))}
        </Box>

        {note && <div className="note" dangerouslySetInnerHTML={{ __html: note }}></div>}
        <Boundary ref={boundary} fallback={(error) => <pre>{error.message}</pre>}>
          <Table<Sailing>
            rows={sailings}
            empty={<Fragment>Nothing sails today. <Button href="https://example.com/status?a=1&b=2">Why?</Button></Fragment>}
            columns={[
              { key: "departs", title: <>When <small>(UTC)</small></>, render: (s) => <time dateTime={s.departs.toISOString()}>{s.departs.getUTCHours()}:00</time> },
              { key: "route", render: ({ route: [from, ...rest] }) => [from, " → ", rest.at(-1)] },
              { key: "vessel", render: (s) => (Object.keys(s.vessel.decks) as Deck[]).map((d) => <DeckBadge key={d} deck={d} />) },
            ]}
          />
        </Boundary>

        <form noValidate onSubmit={(e) => { e.preventDefault(); dispatch({ type: "clear" }); }}>
          <Input ref={first} label="Name" required value={name} placeholder="As on
            your ticket" error={name.length > 40 ? "Too long" : undefined} onChange={({ currentTarget }) => setName(currentTarget.value)} />
          <ul>
            {vehicles.map((vehicle, index) => <li key={index} onKeyDown={(e) => e.key === "Delete" && dispatch({ type: "remove", index })}>
              <svg viewBox="0 0 16 16" width="16" role="img" aria-label={vehicle.kind}>{icons[vehicle.kind]}</svg>
              {"length" in vehicle ? `${vehicle.length} m` : "—"}{' '}
              {(() => {
                if (vehicle.kind !== "lorry") return;
                return <em>{vehicle.axles} axles</em>;
              })()}
            </li>)}
          </ul>
          {/* Totals
              span two lines. */}
          <p>
            Lane: {metres.toFixed(1)}&#x20;m, fare: <Price amount={routes[route].fares[0] + metres} />{"\n"}
            Don't forget: {"{"}tickets{"}"} &amp; passports &gt; luggage.<br/>
            {
              // nothing but a comment
            }
          </p>
        </form>
        <tide-gauge port={routes[route].to} metric />
        <></>
      </UI.Layout.Main>
    </Locale.Provider>
  );
}

const sample: Sailing = { id: 1, route: ["NH-1", "IB-2"], departs: new Date(0), vessel: { name: "Tern", decks: { sun: 20, crew: 4, car: 9 } } };
console.log(toHtml(<BookingPage sailings={[sample]} />));
