// Flags: --development
// Reference: bun build --compile
// The tsconfig.json beside this file says "react-jsxdev", and the file says `react-jsx`.
// @jsxRuntime react-jsx
console.log(<a />, <></>);
