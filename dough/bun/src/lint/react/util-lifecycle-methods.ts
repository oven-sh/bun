"use on demand";
"use among threads";

export const INSTANCE: Lasting<string[]> = [
  "getDefaultProps",
  "getInitialState",
  "getChildContext",
  "componentWillMount",
  "UNSAFE_componentWillMount",
  "componentDidMount",
  "componentWillReceiveProps",
  "UNSAFE_componentWillReceiveProps",
  "shouldComponentUpdate",
  "componentWillUpdate",
  "UNSAFE_componentWillUpdate",
  "getSnapshotBeforeUpdate",
  "componentDidUpdate",
  "componentDidCatch",
  "componentWillUnmount",
  "render",
];

export const STATIC: [string] = ["getDerivedStateFromProps"];
