import { Facing, Soil, drainage } from "./shapes";
import type { Plot } from "./shapes";
import { describeLoan } from "./types";
import type { Loan, Seed, SeedId } from "./types";

// Just enough of a component library for this file to check on its own.
declare namespace React {
  type Node = JSX.Element | string | number | boolean | null | undefined | readonly Node[];
  type Style = { [property: string]: string | number };
  interface Event<T = unknown> {
    target: T;
    preventDefault(): void;
  }
  interface Attributes {
    key?: string | number;
    children?: Node;
    className?: string;
    style?: Style;
    onClick?: (event: Event) => void;
    onChange?: (event: Event<{ value: string }>) => void;
    [attribute: string]: unknown;
  }
  class Component<Props = {}, State = {}> {
    constructor(props: Props);
    readonly props: Readonly<Props>;
    state: State;
    setState(next: Partial<State>): void;
  }
  function createElement(type: unknown, props: object | null, ...children: Node[]): JSX.Element;
  function Fragment(props: { children?: Node }): JSX.Element;
  function useState<T>(initial: T): [T, (next: T | ((previous: T) => T)) => void];
  function useMemo<T>(compute: () => T, inputs: readonly unknown[]): T;

  namespace JSX {
    interface Element {
      type: unknown;
      props: object;
    }
    interface ElementClass {
      render(): Node;
    }
    interface ElementAttributesProperty {
      props: {};
    }
    interface ElementChildrenAttribute {
      children: {};
    }
    interface IntrinsicAttributes {
      key?: string | number;
    }
    interface IntrinsicElements {
      [name: string]: Attributes;
    }
  }
}

interface ListProps<T> {
  items: readonly T[];
  keyOf(item: T): string | number;
  empty?: React.Node;
  children: (item: T, index: number) => React.Node;
}

function List<T>({ items, keyOf, empty = <em>Nothing here</em>, children }: ListProps<T>) {
  if (items.length === 0) return <p className="empty">{empty}</p>;
  return (
    <ul>
      {items.map((item, index) => (
        <li key={keyOf(item)}>{children(item, index)}</li>
      ))}
    </ul>
  );
}

type Tone = "neutral" | "warning" | "danger";
type PillProps = { tone?: Tone; children: React.Node } & Pick<React.Attributes, "style" | "onClick">;

const Pill = ({ tone = "neutral", children, ...rest }: PillProps): React.JSX.Element => (
  <span className={`pill pill--${tone}`} {...rest}>
    {children}
  </span>
);

const last = <T,>(items: readonly T[]): T | undefined => items[items.length - 1];
const tones: Record<Loan["status"], Tone> = { reserved: "neutral", lent: "neutral", returned: "warning", lost: "danger" };
const Panel = { Title: (props: { children: string }) => <h2 className="panel__title">{props.children}</h2> };

class PlotCard extends React.Component<{ plot: Plot; compact?: boolean }, { open: boolean }> {
  state = { open: !this.props.compact };

  private toggle = (event: React.Event): void => {
    event.preventDefault();
    this.setState({ open: !this.state.open });
  };

  render() {
    const { plot } = this.props;
    return (
      <article data-plot={plot.id} style={{ width: plot.perimeter() * 10, opacity: plot.tenant ? 1 : 0.6 }}>
        <a href="#" role="button" aria-expanded={this.state.open} onClick={this.toggle}>
          {plot.kind} &ndash; {plot.area.toFixed(1)}&nbsp;m&sup2;
        </a>
        {this.state.open && (
          <>
            <p>{Soil[plot.soil]} drains {drainage(plot.soil)}.</p>
            {plot.isRound() ? <small>Radius {plot.radius} m</small> : null}
          </>
        )}
      </article>
    );
  }
}

export interface DashboardProps {
  seeds: Seed[];
  loans: Loan[];
  plots: Plot[];
  onBorrow?(id: SeedId): void;
}

export default function Dashboard({ seeds, loans, plots, onBorrow }: DashboardProps) {
  const [facing, setFacing] = React.useState<Facing>(Facing.South);
  const [clicks, setClicks] = React.useState(0);
  const inStock = React.useMemo(() => seeds.filter((seed) => seed.stock > 0), [seeds]);
  const latest = last(loans);

  return (
    <div className="dashboard" onClick={() => setClicks((count) => count + 1)}>
      <Panel.Title>Seed library</Panel.Title>
      {/* The newest loan stands out. */}
      {latest && <Pill tone={tones[latest.status]}>{describeLoan(latest)}</Pill>}
      <List<Seed> items={inStock} keyOf={(seed) => seed.id} empty="All seeds are out">
        {(seed, index) => (
          <React.Fragment>
            {index + 1}. {seed.name}{" "}
            <button type="button" disabled={!onBorrow} onClick={() => onBorrow!(seed.id)}>
              Borrow
            </button>
          </React.Fragment>
        )}
      </List>
      <select value={facing} onChange={(event) => setFacing(event.target.value as Facing)}>
        {Object.entries(Facing).map(([label, value]) => (
          <option key={value} value={value}>{label}</option>
        ))}
      </select>
      {plots.map((plot) => <PlotCard key={plot.id} plot={plot} compact />)}
      <hr />
      <footer title='Counted "per visit"'>&copy; {clicks} clicks &#8212; {"<none>"}</footer>
    </div>
  );
}
