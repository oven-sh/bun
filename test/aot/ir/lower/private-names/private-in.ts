// RUN: lower
// CHECK-LABEL: function {{*}}name="hasField"
// CHECK: = PrivateHas {{*}}layout=[[layout]] field=1 @
// CHECK-LABEL: function {{*}}name="hasMethod"
// CHECK: = PrivateHas {{*}}layout=[[layout]] @

// An operand that is not an object is reported as the `in` operator reports it for any other key.
// RUN(FIELD): lower
// FIELD-LABEL: function {{*}}name="hasStaticField"
// FIELD-NOT: PrivateHas
// FIELD-NOT: RequireObject
// FIELD: [[isObject]] = TypeTest [[operand]] testedType=object
// FIELD-NEXT: Branch [[isObject]] -> taken [[objectBlock]](| 0), notTaken [[otherBlock]](| 0)
// FIELD: [[objectBlock]]([[object]]):
// FIELD: = StrictEq [[object]],
// FIELD: = TypeTest {{*}}testedType=absent
// FIELD-LABEL: function {{*}}name="hasStaticAccessorField"
// FIELD-NOT: RequireObject
// FIELD: = TypeTest {{*}}testedType=object
// FIELD: = TypeTest {{*}}testedType=absent

// RUN(THROWS): lower
// THROWS-LABEL: function {{*}}name="hasStaticField"
// THROWS: Branch {{*}}notTaken [[otherBlock]](| 0)
// THROWS: [[otherBlock]]([[other]]):
// THROWS-NEXT: = PropHas [[other]] key="#s"
// THROWS-NEXT: Unreachable
// THROWS-LABEL: function {{*}}name="hasStaticAccessorField"
// THROWS: Branch {{*}}notTaken [[accessorOtherBlock]](| 0)
// THROWS: [[accessorOtherBlock]]([[accessorOther]]):
// THROWS-NEXT: = PropHas [[accessorOther]] key="#a"
// THROWS-NEXT: Unreachable

// A static method or accessor has a message of its own, and is there as soon as the class is.
// RUN(BRAND): lower
// BRAND-LABEL: function {{*}}name="hasStaticMethod"
// BRAND-NOT: TypeTest
// BRAND: [[method]] = RequireObject {{*}}runtimeError=StaticPrivateInNotObject
// BRAND: = StrictEq [[method]],
// BRAND-NOT: TypeTest
// BRAND-LABEL: function {{*}}name="hasStaticGetter"
// BRAND-NOT: TypeTest
// BRAND: [[getter]] = RequireObject {{*}}runtimeError=StaticPrivateInNotObject
// BRAND: = StrictEq [[getter]],
// BRAND-NOT: TypeTest

// RUN(ADMISSION): lower
// ADMISSION-NOT: InvalidPrivateBrand

// A message about an operand that is not an object quotes the test, as it quotes the test of any other key. A test that is
// called has a place of its own, in front of the place of the call.
// RUN(QUOTED): link
// QUOTED: quotedSourceText="{{*}}#x in o#m in o#s in o#a in o#sm in o#sg in o(#x in o)()"
// RUN(NESTED): lower
// NESTED-LABEL: function {{*}}name="callsTheTest"
// NESTED: [[test]] = PrivateHas {{*}}
// NESTED-NEXT: = Call [[test]] @

export class C {
  #x = 1;
  #m() {}
  static #s = 2;
  static accessor #a = 3;
  static #sm() {}
  static get #sg() {
    return 4;
  }
  static hasField(o: object) {
    return #x in o;
  }
  static hasMethod(o: object) {
    return #m in o;
  }
  static hasStaticField(o: object) {
    return #s in o;
  }
  static hasStaticAccessorField(o: object) {
    return #a in o;
  }
  static hasStaticMethod(o: object) {
    return #sm in o;
  }
  static hasStaticGetter(o: object) {
    return #sg in o;
  }
  static callsTheTest(o: object) {
    // @ts-expect-error
    return (#x in o)();
  }
}

// A method has its body once reached code reads its name.
export function readsTheNames(o: any) { return [o.callsTheTest, o.hasField, o.hasMethod, o.hasStaticAccessorField, o.hasStaticField, o.hasStaticGetter, o.hasStaticMethod]; }
