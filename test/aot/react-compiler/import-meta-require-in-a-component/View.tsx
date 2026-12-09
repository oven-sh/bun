const require = (name: string) => ({ name: "the require of this file loaded " + name });

export function View({ prefix }: { prefix: string }) {
  const data: { name: string } = import.meta.require("./data.json");
  return <p title={prefix + require("./other.json").name}>{data.name}</p>;
}
