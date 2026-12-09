"use on demand";
"use among threads";
import { BuiltinId } from "../../codegen/aot-builtin-ids.ts";
import { canonicalId } from "../../codegen/aot-builtin-table.ts";
import { type StaticReferent, StaticReferentKind } from "../../sema/bind/static-referent.ts";
import { type NamedValue, NamedValueKind, type PrototypeOperation, PrototypeOperationKind } from "../../sema/check/aot/prototype-links.ts";

export function prototypeOperationOf(builtin: BuiltinId): PrototypeOperation | null {
  switch (canonicalId(builtin)) {
    case BuiltinId.ObjectSetPrototypeOf:
    case BuiltinId.ReflectSetPrototypeOf:
      return { kind: PrototypeOperationKind.SetPrototype, object: 0, parent: 1 };
    case BuiltinId.ObjectCreate:
      return { kind: PrototypeOperationKind.CreateObject, parent: 0 };
    case BuiltinId.NodeUtilInherits:
      return { kind: PrototypeOperationKind.LinkClasses, child: 0, parent: 1 };
    case BuiltinId.PrivateGlobalsToClass:
      return { kind: PrototypeOperationKind.LinkClasses, child: 0, parent: 2 };
    case BuiltinId.ObjectAssign:
      return { kind: PrototypeOperationKind.CopyProperties, target: 0 };
    case BuiltinId.ObjectDefineProperty:
    case BuiltinId.ReflectDefineProperty:
      return { kind: PrototypeOperationKind.DefineProperty, object: 0, key: 1, descriptor: 2 };
    case BuiltinId.ObjectDefineProperties:
      return { kind: PrototypeOperationKind.DefineProperties, object: 0, descriptors: 1 };
    case BuiltinId.FunctionPrototypeCall:
    case BuiltinId.FunctionPrototypeApply:
      return { kind: PrototypeOperationKind.CallFunction, receiver: 0 };
    default:
      return null;
  }
}

export function namedValueOf(referent: StaticReferent<true>): NamedValue | null {
  switch (referent.kind) {
    case StaticReferentKind.Class: {
      const class_ = referent.value;
      return { kind: NamedValueKind.Class, value: class_ };
    }
    case StaticReferentKind.Function: {
      const function_ = referent.value;
      return { kind: NamedValueKind.Function, value: function_ };
    }
    case StaticReferentKind.Builtin: {
      const builtin = referent.value;
      const prototypeOperation = prototypeOperationOf(builtin);
      return prototypeOperation !== null ? { kind: NamedValueKind.PrototypeOperation, value: prototypeOperation } : null;
    }
    case StaticReferentKind.Namespace:
    case StaticReferentKind.Unknown:
      return null;
  }
}
