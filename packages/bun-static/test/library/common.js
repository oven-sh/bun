console.log("start");
/** 1, which the build cannot know. */
export const one = process.argv.length - 1;
export function show(name, f) {
  try {
    console.log(name, JSON.stringify(f()));
  } catch (error) {
    console.log(name, error.name, error.message);
  }
}
