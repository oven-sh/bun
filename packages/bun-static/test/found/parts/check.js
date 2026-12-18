// What the programs of this directory share. With an argument, they train a profile.
export const isTraining = process.argv.length > 2;
export const opaque = x => (process.argv.length > 9 ? { x } : x);
export function check(name, body, rounds = 1100) {
  let seen;
  for (let n = isTraining ? rounds : 1; n--;)
    try {
      seen = [];
      body((...values) => void seen.push(...values));
    } catch (error) {
      seen.push(error?.name ?? error);
    }
  console.log(name + ":", JSON.stringify(seen));
}
