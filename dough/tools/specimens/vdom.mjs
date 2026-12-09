// A stand-in for a component library, enough to render view.jsx to a string once.

export const Fragment = (props) => props.children;

export function createElement(type, props, ...children) {
  return { type, props: { ...props, children: children.length === 1 ? children[0] : children } };
}

export class Component {
  constructor(props) {
    this.props = props;
    this.state = {};
  }

  setState(next) {
    Object.assign(this.state, typeof next === "function" ? next(this.state) : next);
  }
}

export const useState = (initial) => [typeof initial === "function" ? initial() : initial, () => {}];
export const useMemo = (compute) => compute();
export const useCallback = (callback) => callback;
export const useRef = (current) => ({ current });
export const useEffect = () => {};

const escape = (text) => String(text).replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

export function renderToString(node) {
  if (node == null || typeof node === "boolean") return "";
  if (Array.isArray(node)) return node.map(renderToString).join("");
  if (typeof node !== "object") return escape(node);
  const { type, props } = node;
  if (typeof type === "function") {
    return renderToString(type.prototype instanceof Component ? new type(props).render() : type(props));
  }
  const attributes = Object.entries(props)
    .filter(([name, value]) => name !== "children" && name !== "key" && /^(string|number)$/.test(typeof value))
    .map(([name, value]) => ` ${name === "className" ? "class" : name}="${escape(value)}"`);
  return `<${type}${attributes.join("")}>${renderToString(props.children)}</${type}>`;
}

const library = { createElement, Fragment, Component };

export { library as default };
