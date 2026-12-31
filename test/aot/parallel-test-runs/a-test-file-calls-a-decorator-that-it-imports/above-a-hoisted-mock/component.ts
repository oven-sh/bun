export const seen: string[] = [];
export const Component = (options: { selector: string }) => (target: Function) => {
  seen.push(options.selector + " " + target.name);
};
