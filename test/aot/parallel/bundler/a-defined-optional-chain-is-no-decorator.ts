// Flags: --define=app.trace=trace
declare const app: any;
const trace = () => {};
// prettier-ignore
@app?.trace
class Traced {}
export {};
/* Build errors:
error: TS1497: Expression must be enclosed in parentheses to be used as a decorator.
*/
