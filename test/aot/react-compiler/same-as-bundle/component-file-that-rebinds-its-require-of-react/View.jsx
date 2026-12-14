// The bundler parses this file twice: the first parse makes React the namespace of an import, and then finds the assignment to it.
// The compiler's output of the first parse is dropped with its tree, and the second parse numbers its symbols from the start again.
let React = require("react");
React = Object.assign({ label: "rebound" }, React);
const memo = React.memo;

function View(props) {
  const list = React.useMemo(() => [props.a, "kept"], [props.a]);
  return (
    <p>
      {list.map(item => item + "!").join(" ")}
      {React.label}
    </p>
  );
}

function useLabel(a) {
  "use memo";
  return [a, React.label];
}

module.exports = { View: memo(View), useLabel };
