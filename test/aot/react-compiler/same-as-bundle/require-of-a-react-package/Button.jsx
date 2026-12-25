const version = "own";

export function Button({ run }) {
  return <a title={version}>{run(() => require("react-dom").version)}</a>;
}
