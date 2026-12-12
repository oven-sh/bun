class Base {
  static set label(value: string) {
    console.log("registered", value);
  }
}
class Unused extends Base {
  static label = "unused";
}
export {};
