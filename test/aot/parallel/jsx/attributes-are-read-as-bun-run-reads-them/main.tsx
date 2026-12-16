// Flags: --development
// Attributes in their rarer forms.
// @ts-expect-error
console.log(<a key="first" b key="last" />);
console.log(<a:b c:d=<e /> />);
console.log(
  <a
    b="é &amp;
  c"
    d="&#xyz;"
  >
    &# e;
  </a>,
);
export {};
