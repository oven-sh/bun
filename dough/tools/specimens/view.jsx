import React, { Component, Fragment, useCallback, useEffect, useMemo, useRef, useState } from "./vdom.mjs";
import { formatPrice, plural, season } from "./format.mjs";

const SORTS = {
  name: (a, b) => a.name.localeCompare(b.name),
  price: (a, b) => a.cents - b.cents,
};

function Badge({ tone = "neutral", children, ...rest }) {
  return (
    <span className={`badge badge--${tone}`} {...rest}>
      {children}
    </span>
  );
}

const Icon = ({ name, size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <use href={"#icon-" + name} />
  </svg>
);

const Card = ({ title, footer, children }) => (
  <section className="card">
    <h2 className="card__title">{title}</h2>
    {children}
    {footer && <footer>{footer}</footer>}
  </section>
);

Card.Row = function Row({ label, children }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
};

class Toggle extends Component {
  state = { open: this.props.initiallyOpen ?? false };

  toggle = () => this.setState(({ open }) => ({ open: !open }));

  render() {
    return this.props.children({ open: this.state.open, toggle: this.toggle });
  }
}

function SeedRow({ seed, selected, onSelect }) {
  const stock =
    seed.stock === 0 ? (
      <Badge tone="danger">Sold out</Badge>
    ) : seed.stock < 5 ? (
      <Badge tone="warning" title='Only a "few" left'>{plural(seed.stock, "packet")} left</Badge>
    ) : null;

  return (
    <tr className={selected ? "row row--selected" : "row"} data-id={seed.id} onClick={() => onSelect(seed.id)}>
      <th scope="row">
        {seed.name} {stock}
      </th>
      <td>{season(...seed.sow)}</td>
      <td style={{ textAlign: "right", fontWeight: selected ? 600 : 400 }}>{formatPrice(seed.cents)}</td>
    </tr>
  );
}

export function Catalogue({ seeds, notice }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("name");
  const [selected, setSelected] = useState(() => seeds[0]?.id);
  const input = useRef(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  const visible = useMemo(
    () => seeds.filter((seed) => seed.name.toLowerCase().includes(query.toLowerCase())).sort(SORTS[sort]),
    [seeds, query, sort],
  );
  const clear = useCallback((event) => {
    event.preventDefault();
    setQuery("");
  }, []);
  const current = seeds.find((seed) => seed.id === selected);
  const Heading = notice ? "h2" : "h1";

  return (
    <main id="catalogue">
      {/* The notice comes from the editors and is trusted. */}
      {notice ? <p className="notice" dangerouslySetInnerHTML={{ __html: notice }} /> : null}
      <Heading>
        Seeds &amp; bulbs&nbsp;&mdash; spring&#x2009;/&#8201;summer <Icon name="leaf" size={20} />
      </Heading>
      <form role="search" onReset={clear}>
        <label htmlFor="query">Search</label>{" "}
        <input id="query" ref={input} type="search" value={query} autoFocus onChange={(e) => setQuery(e.target.value)} />
        <select value={sort} onChange={({ target }) => setSort(target.value)}>
          {Object.keys(SORTS).map((key) => (
            <option key={key} value={key}>
              by {key}
            </option>
          ))}
        </select>
        <button type="reset" disabled={!query}>Clear</button>
      </form>
      {visible.length > 0 ? (
        <table>
          <tbody>
            {visible.map((seed) => (
              <SeedRow key={seed.id} seed={seed} selected={seed.id === selected} onSelect={setSelected} />
            ))}
          </tbody>
        </table>
      ) : (
        <p>
          Nothing matches <q>{query}</q>. Try a shorter word, or{" "}
          <a href="https://example.com/ask" target="_blank" rel="noopener noreferrer">ask us</a>.
        </p>
      )}
      {current && (
        <Card title={<Fragment><Icon name="packet" /> {current.name}</Fragment>} footer="Prices include tax.">
          <dl>
            <Card.Row label="Family">{current.family || <em>unknown</em>}</Card.Row>
            {current.tags.map((tag, i) => (
              <React.Fragment key={tag}>
                <Card.Row label={i === 0 ? "Tags" : ""}>{tag}</Card.Row>
              </React.Fragment>
            ))}
          </dl>
          <Toggle initiallyOpen>
            {({ open, toggle }) => (
              <div>
                <button onClick={toggle} aria-expanded={open}>{open ? "Less" : "More"}</button>
                {open && <seed-notes lang="en">Sow thinly; keep {"{moist}"} and {">"} 10 °C.</seed-notes>}
                <br />
                {}
              </div>
            )}
          </Toggle>
        </Card>
      )}
    </main>
  );
}

export default function App() {
  const seeds = [
    { id: 1, name: "Runner bean", family: "legume", cents: 280, stock: 12, sow: [5, 7], tags: ["climbing", "edible"] },
    { id: 2, name: "Beetroot", family: "", cents: 195, stock: 3, sow: [4, 7], tags: [] },
    { id: 3, name: "Cornflower", family: "aster", cents: 240, stock: 0, sow: [3, 5], tags: ["bees"] },
  ];
  return <Catalogue seeds={seeds} notice="Orders ship on <b>Mondays</b>." />;
}
