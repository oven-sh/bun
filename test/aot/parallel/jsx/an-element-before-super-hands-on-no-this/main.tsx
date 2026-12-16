// Flags: --development
// jsxDEV gets no `this` in the constructor of a derived class, where reading it can throw.
class Base {
  constructor(...elements: string[]) {
    console.log(...elements, <base />);
  }
}
class Derived extends Base {
  field = (<field />);
  constructor(parameter = <parameter />) {
    super(parameter, <argument />, (() => <arrow />)());
    console.log(this.field, <after />);
  }
}
new Derived();
export {};
