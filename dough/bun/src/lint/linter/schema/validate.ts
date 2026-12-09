"use on demand";
"use among threads";
import { Buf, charInBytes, stripPrefix } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, isAsciiAlphanumeric, isAsciiLetter, isSame, isText } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { parseUsize } from "../../../../rust/integers.ts";
import { type Aim, aim, aimed, oneOf } from "../../../../rust/pointers.ts";
import { Records } from "../../../../rust/records.ts";
import { Vec, mappedList, pinned, reversePart, vecOf } from "../../../../rust/vec.ts";
import { isUtf8 } from "../../../../simd/utf8.ts";
import { bitOf, ch, latin1, letters, rawEquals } from "dough";
import { replaceOwned } from "../../../bun-core/index.ts";
import { split } from "../../../bun-core/string/immutable.ts";
import { OfBuf } from "../../../common/manuals.ts";
import { writeJsString, writeJson } from "../message.ts";
import { Regex } from "../../regex/index.ts";
import { ThrownValidatorSyntaxError } from "../../regex/validator.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import {
  type Json,
  JsonKind,
  getValueOfJson_2,
  getValueOfJson_4,
  jsonAsArray,
  jsonAsObject,
  jsonAsStr,
  jsonClone,
  jsonEq,
  jsonGet,
} from "../../../sema/json.ts";

const GROUPS_TABLE: Lasting<Bytes[]> = [letters("maximum"), letters("minimum"), letters("multipleOf"), letters("format")];
const GROUPS_MAX_LENGTH_ETC: Lasting<Bytes[]> = [letters("maxLength"), letters("minLength"), letters("pattern"), letters("format")];

const GROUPS_MAX_ITEMS_ETC: Lasting<Bytes[]> = [
  letters("maxItems"),
  letters("minItems"),
  letters("items"),
  letters("contains"),
  letters("uniqueItems"),
];

const GROUPS_MAX_PROPERTIES_ETC: Lasting<Bytes[]> = [
  letters("maxProperties"),
  letters("minProperties"),
  letters("required"),
  letters("dependencies"),
  letters("propertyNames"),
  letters("properties"),
  letters("additionalProperties"),
  letters("patternProperties"),
];

/** The types that have type-specific keywords, each with those keywords, in the order Ajv checks them. */
const GROUPS: [[Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>], [Bytes, Lasting<Bytes[]>]] = [
  [letters("number"), GROUPS_TABLE],
  [letters("string"), GROUPS_MAX_LENGTH_ETC],
  [letters("array"), GROUPS_MAX_ITEMS_ETC],
  [letters("object"), GROUPS_MAX_PROPERTIES_ETC],
];

const CHECK_TABLE: Lasting<[Bytes, Lasting<Bytes[]>][]> = [GROUPS[0], GROUPS[1], GROUPS[2], GROUPS[3]];

export function cloneStep(step: Step): Step {
  switch (step.kind) {
    case StepKind.Index:
      return { kind: StepKind.Index, value: step.value };
    case StepKind.Key:
      return { kind: StepKind.Key, value: pinned(step.value.clone()) };
  }
}

export function equalsStep(step: Step, step2: Step): boolean {
  switch (step.kind) {
    case StepKind.Index:
      return step2.kind === StepKind.Index && step.value === step2.value;
    case StepKind.Key:
      return step2.kind === StepKind.Key && isSame(step.value.bytes(), step2.value.bytes());
  }
}

/** One step of a path into nested arrays and objects. */
export const enum StepKind {
  Index,
  Key,
}
export type Step = { readonly kind: StepKind.Index; readonly value: usize } | { readonly kind: StepKind.Key; readonly value: Pinned<Buf> };

/** The quantity that a minimum or maximum limits. */
export const enum Of {
  /** The number itself. */
  Value,
  Characters,
  Items,
  Properties,
}

/** The reason a schema keyword rejected the data. */
export const enum WhyKind {
  /** `type` */
  Type,
  /** `enum`, `const` */
  Allowed,
  Most,
  Least,
  Pattern,
  Duplicates,
  /** `required` */
  Missing,
  /** `additionalProperties: false`. Holds the unknown property and the properties the schema has. */
  Unknown,
  /** `anyOf`, `oneOf`, `not`, `then` or `else` failed. The errors before this one have the details. */
  Composite,
}
export type Why =
  | { readonly kind: WhyKind.Type; readonly value: Pinned<Vec<Pinned<Buf>>> }
  | { readonly kind: WhyKind.Allowed; readonly value: Pinned<Vec<Json>> }
  | { readonly kind: WhyKind.Most; readonly first: number; readonly second: Of }
  | { readonly kind: WhyKind.Least; readonly first: number; readonly second: Of }
  | { readonly kind: WhyKind.Pattern; readonly value: Pinned<Buf> }
  | { readonly kind: WhyKind.Duplicates }
  | { readonly kind: WhyKind.Missing; readonly value: Pinned<Buf> }
  | { readonly kind: WhyKind.Unknown; readonly first: Pinned<Buf>; readonly second: Pinned<Vec<Pinned<Buf>>> }
  | { readonly kind: WhyKind.Composite };

/** An Ajv error object. */
export class SchemaError implements Value {
  constructor(
    /** Path from the root to `data`. */
    readonly path: Inline<Pinned<Vec<Step>>>,
    public why: Why,
    /** `error.data` */
    public data: Json,
    /** `error.message` */
    readonly message: Inline<Pinned<Buf>>,
    /** For `additionalProperties: false`: the unknown property and the properties the schema has. */
    public additionalProperty: [Pinned<Buf>, Pinned<Vec<Pinned<Buf>>>] | null,
  ) {}

  moved(): SchemaError {
    return new SchemaError(this.path.moved(), this.why, this.data, this.message.moved(), this.additionalProperty);
  }

  become(this: Pinned<SchemaError>, other: SchemaError): void {
    this.path.become(other.path);
    this.why = other.why;
    this.data = other.data;
    this.message.become(other.message);
    this.additionalProperty = other.additionalProperty;
  }
}

export class Validator implements Value {
  constructor(
    readonly root: Json,
    readonly errors: Inline<Pinned<Records<SchemaError>>>,
    /** True if the data is nested too deeply for the stack. The validator's other results are meaningless then. */
    public isOutOfStack: boolean,
  ) {}

  error(this: Pinned<Validator>, cx: Context, data: Json, why: Why, message: Lasting<Bytes[]>): boolean {
    if (cx.makesErrors) {
      // Under `anyOf`, every level of the data records an error, and most of them are discarded. So
      // `validate` copies arrays and objects only at the end. Ajv stores a reference here too.
      const json: Json =
        data.kind === JsonKind.Array
          ? { kind: JsonKind.Array, value: new Vec<Json>() }
          : data.kind === JsonKind.Object
            ? { kind: JsonKind.Object, value: new Vec<[Pinned<Buf>, Json]>() }
            : jsonClone(data);
      const all = pinned(new Buf());
      for (const item of message) all.add(item);
      this.errors.push(
        new SchemaError(/* path */ new Vec<Step>(), why, /* data */ json, /* message */ all.moved(), /* additionalProperty */ null),
      );
    }
    return false;
  }

  /** Resolves a reference like `#/definitions/value`. */
  resolve(this: Pinned<Validator>, reference: Bytes): Json | null {
    let at = this.root;
    const self_ = stripPrefix(reference, "#");
    if (self_ === null) return null;
    const iterator = split(self_, letters("/"));
    let count = 0;
    for (let part = iterator.iteratorNext(); part !== null; part = iterator.iteratorNext()) {
      if (!(count++ >= 1)) continue;
      const part2 = pinned(replaceOwned(replaceOwned(part, letters("~1"), letters("/")).bytes(), letters("~0"), letters("~")));
      let json: Json;
      if (at.kind === JsonKind.Array) {
        const items = at.value;
        const bytes = part2.bytes();
        if (!isUtf8(bytes)) return null;
        const usize2 = parseUsize(latin1(bytes), 10);
        if (usize2 === null) return null;
        if (usize2 >= items.length) return null;
        json = items.room[usize2];
      } else {
        const json2 = jsonGet(at, part2.bytes());
        if (json2 === null) return null;
        json = json2;
      }
      at = json;
    }
    return at;
  }

  /** Returns true if `data` is valid. Otherwise adds the errors to `this.errors`. */
  validate(this: Pinned<Validator>, schema: Json, data: Ref<Json>): boolean {
    const cx = new Context(false, true);
    const isValid = this.check(schema, data, cx);
    for (const error of this.errors.all()) {
      reversePart(error.path.room, 0, error.path.length);
      const steps = error.path.all();
      let json: Json | null = data.value;
      for (const step of steps) {
        if (json === null) break;
        const f = (at: Json, step: Step): Json | null => {
          if (step.kind === StepKind.Index) {
            const index = step.value;
            const array = jsonAsArray(at);
            if (array === null) return null;
            return index < array.length ? array[index] : null;
          }
          const key = step.value;
          return jsonGet(at, key.bytes());
        };
        json = f(json, step);
      }
      const errorData = error.data;
      if ((errorData.kind === JsonKind.Array || errorData.kind === JsonKind.Object) && json !== null) error.data = jsonClone(json);
    }
    return isValid;
  }

  /**
   * Runs `Validator.check` on a child value, one `step` below the current one. Each level appends its step to the
   * new errors on the way up, so paths are built in reverse.
   */
  checkIn(this: Pinned<Validator>, step: Step, schema: Json, data: Ref<Json>, cx: Context): boolean {
    const errorsBefore = this.errors.length;
    const isValid = this.check(schema, data, cx);
    const all = this.errors.all();
    for (let i = errorsBefore; i < all.length; i++) {
      const error = all[i];
      error.path.push(cloneStep(step));
    }
    return isValid;
  }

  check(this: Pinned<Validator>, schema: Json, data: Ref<Json>, cx: Context): boolean {
    if (!isSafeToRecurse(init())) {
      this.isOutOfStack = true;
      return true;
    }
    if (jsonAsObject(schema) === null) return true;
    // Keywords next to `$ref` are ignored.
    const json = jsonGet(schema, letters("$ref"));
    const reference = json !== null ? jsonAsStr(json) : null;
    if (reference !== null) {
      const target = this.resolve(reference);
      if (target === null) return true;
      // Ajv compiles a target that itself has references to a separate function, which doesn't know its caller's
      // context.
      const isComposite = cx.isComposite && !hasReference(target);
      return this.check(target, data, new Context(isComposite, cx.makesErrors));
    }
    const json2 = jsonGet(schema, letters("type"));
    let types: Pinned<Vec<Bytes>>;
    done: {
      if (json2 !== null && json2.kind === JsonKind.String) {
        const name = json2.value;
        const wanted = name.bytes();
        if (!(
          isSame(wanted, TYPES[0]) ||
          isSame(wanted, TYPES[1]) ||
          isSame(wanted, TYPES[2]) ||
          isSame(wanted, TYPES[3]) ||
          isSame(wanted, TYPES[4]) ||
          isSame(wanted, TYPES[5]) ||
          isSame(wanted, TYPES[6])
        )) {
          // Ajv generates no check for a single unknown type like `"any"`. In a list of types, an unknown one never
          // matches.
          types = new Vec<Bytes>();
          break done;
        }
      }
      if (json2 !== null && json2.kind === JsonKind.String) {
        const name = json2.value;
        types = vecOf([name.bytes()]);
      } else if (json2 !== null && json2.kind === JsonKind.Array) {
        const names = json2.value;
        const all = names.all();
        const vec = pinned(new Vec<Bytes>());
        for (const item of all) {
          const str = jsonAsStr(item);
          if (str === null) continue;
          vec.push(str);
        }
        types = vec;
      } else {
        types = new Vec<Bytes>();
      }
    }
    if (types.length !== 0 && !types.all().some(x => hasType(data.value, x))) {
      const names = mappedList<Bytes, Pinned<Buf>>(types.all(), item => Buf.of(item));
      const why: Why = { kind: WhyKind.Type, value: names };
      const buf = pinned(new Buf());
      let isFirst = true;
      for (const type2 of types.all()) {
        if (!isFirst) buf.push(ch(","));
        isFirst = false;
        buf.add(type2);
      }
      this.error(cx, data.value, why, [letters("should be "), buf.bytes()]);
      // Ajv checks `type` first, unless it's a single type whose own keywords appear in the schema. Inside a
      // composite, where an error doesn't stop validation, it still checks the first keyword group afterwards.
      const json = jsonGet(schema, letters("type"));
      let isCheckedFirst: boolean = json !== null && jsonAsArray(json) !== null;
      if (!isCheckedFirst) {
        let group: [Bytes, Lasting<Bytes[]>] | null = null;
        for (const item of [GROUPS[0], GROUPS[1], GROUPS[2], GROUPS[3]] as const) {
          if (isSame(item[0], types.room[0])) {
            group = item;
            break;
          }
        }
        isCheckedFirst = group === null || !usesGroup(schema, group[1]);
      }
      if (cx.isComposite && isCheckedFirst) {
        let group: [Bytes, Lasting<Bytes[]>] | null = null;
        for (const item of [GROUPS[0], GROUPS[1], GROUPS[2], GROUPS[3]] as const) {
          if (usesGroup(schema, item[1])) {
            group = item;
            break;
          }
        }
        if (group !== null) this.checkTyped(group[0], schema, data, cx);
        else this.checkAny(schema, data, cx);
      }
      return false;
    }
    return CHECK_TABLE.every(x => this.checkTyped(x[0], schema, data, cx)) && this.checkAny(schema, data, cx);
  }

  /** Checks the keywords specific to one type, if `data` has that type. */
  checkTyped(this: Pinned<Validator>, group: Bytes, schema: Json, data: Ref<Json>, cx: Context): boolean {
    const x = data.value;
    if (isText(group, "number") && x.kind === JsonKind.Number) return this.checkNumber(schema, data.value, cx);
    if (isText(group, "string") && x.kind === JsonKind.String) return this.checkString(schema, data.value, cx);
    if (isText(group, "array") && x.kind === JsonKind.Array) return this.checkArray(schema, data, cx);
    if (isText(group, "object") && x.kind === JsonKind.Object) return this.checkObject(schema, data, cx);
    return true;
  }

  checkNumber(this: Pinned<Validator>, schema: Json, data: Json, cx: Context): boolean {
    if (data.kind !== JsonKind.Number) return true;
    const value = data.value;
    const limit = validateNumberOf(schema, letters("maximum"));
    if (limit !== null && (value > limit || !rawEquals(value, value))) {
      const why: Why = { kind: WhyKind.Most, first: limit, second: Of.Value };
      return this.error(cx, data, why, [letters("should be <= "), formatNumber(limit).bytes()]);
    }
    const limit2 = validateNumberOf(schema, letters("minimum"));
    if (limit2 !== null && (value < limit2 || !rawEquals(value, value))) {
      const why: Why = { kind: WhyKind.Least, first: limit2, second: Of.Value };
      return this.error(cx, data, why, [letters("should be >= "), formatNumber(limit2).bytes()]);
    }
    return true;
  }

  checkString(this: Pinned<Validator>, schema: Json, data: Json, cx: Context): boolean {
    if (data.kind !== JsonKind.String) return true;
    const value = data.value;
    // `ucs2length` counts code points.
    const limit = validateNumberOf(schema, letters("maxLength"));
    if (limit !== null) {
      const text = value.bytes();
      let count = 0;
      for (let next: usize = 0; next < text.length;) {
        next = next + charInBytes(text, next)[1];
        count++;
      }
      if (count > limit) {
        return this.error(cx, data, { kind: WhyKind.Most, first: limit, second: Of.Characters }, [
          letters("should NOT be longer than "),
          formatNumber(limit).bytes(),
          letters(" characters"),
        ]);
      }
    }
    const limit2 = validateNumberOf(schema, letters("minLength"));
    if (limit2 !== null) {
      const text = value.bytes();
      let count = 0;
      for (let next: usize = 0; next < text.length;) {
        next = next + charInBytes(text, next)[1];
        count++;
      }
      if (count < limit2) {
        return this.error(cx, data, { kind: WhyKind.Least, first: limit2, second: Of.Characters }, [
          letters("should NOT be shorter than "),
          formatNumber(limit2).bytes(),
          letters(" characters"),
        ]);
      }
    }
    const json = jsonGet(schema, letters("pattern"));
    const pattern = json !== null ? jsonAsStr(json) : null;
    if (pattern !== null) {
      const regex = regexOf(pattern);
      if (regex !== null && !regex.test(value.bytes())) {
        const why: Why = { kind: WhyKind.Pattern, value: pinned(Buf.of(pattern)) };
        return this.error(cx, data, why, [letters('should match pattern "'), pattern, letters('"')]);
      }
    }
    return true;
  }

  checkArray(this: Pinned<Validator>, schema: Json, data: Ref<Json>, cx: Context): boolean {
    const itemsSchema = jsonGet(schema, letters("items"));
    if (!cx.isComposite) {
      const x = data.value;
      if (itemsSchema !== null && itemsSchema.kind === JsonKind.Array && x.kind === JsonKind.Array) {
        const schemas = itemsSchema.value;
        const items = x.value;
        const all = schemas.all();
        for (let i = 0; i < all.length; i++) {
          const default_ = jsonGet(all[i], letters("default"));
          if (default_ !== null && i >= items.length) {
            // Assigning past the end leaves holes, which print as `null`.
            const each: Json = { kind: JsonKind.Null };
            items.resizeWith(i, () => jsonClone(each));
            items.push(jsonClone(default_));
          }
        }
      }
    }
    const array = jsonAsArray(data.value);
    const len = array !== null ? array.length : 0;
    const limit = validateNumberOf(schema, letters("maxItems"));
    if (limit !== null && (len as number) > limit) {
      return this.error(cx, data.value, { kind: WhyKind.Most, first: limit, second: Of.Items }, [
        letters("should NOT have more than "),
        formatNumber(limit).bytes(),
        letters(" items"),
      ]);
    }
    const limit2 = validateNumberOf(schema, letters("minItems"));
    if (limit2 !== null && (len as number) < limit2) {
      return this.error(cx, data.value, { kind: WhyKind.Least, first: limit2, second: Of.Items }, [
        letters("should NOT have fewer than "),
        formatNumber(limit2).bytes(),
        letters(" items"),
      ]);
    }
    if (itemsSchema !== null && itemsSchema.kind === JsonKind.Array) {
      const schemas = itemsSchema.value;
      const additional = jsonGet(schema, letters("additionalItems"));
      if (additional !== null && jsonEq(additional, { kind: JsonKind.Bool, value: false }) && len > schemas.length) {
        return this.error(cx, data.value, { kind: WhyKind.Most, first: schemas.length, second: Of.Items }, [
          letters("should NOT have more than "),
          formatNumber(schemas.length).bytes(),
          letters(" items"),
        ]);
      }
      const x = data.value;
      if (x.kind !== JsonKind.Array) return true;
      const all = x.value.all();
      for (let i = 0; i < all.length; i++) {
        const itemSchema =
          i < schemas.length ? schemas.room[i] : additional !== null && jsonAsObject(additional) !== null ? additional : null;
        if (itemSchema !== null) {
          const ref = new Ref<Json>(all[i]);
          const result = this.checkIn({ kind: StepKind.Index, value: i }, itemSchema, ref, cx);
          all[i] = ref.value;
          if (!result) return false;
        }
      }
    } else if (itemsSchema !== null && itemsSchema.kind === JsonKind.Object) {
      const x = data.value;
      if (x.kind !== JsonKind.Array) return true;
      const all = x.value.all();
      for (let i = 0; i < all.length; i++) {
        const ref = new Ref<Json>(all[i]);
        const result = this.checkIn({ kind: StepKind.Index, value: i }, itemsSchema, ref, cx);
        all[i] = ref.value;
        if (!result) return false;
      }
    }
    const json = jsonGet(schema, letters("uniqueItems"));
    if (json !== null && jsonEq(json, { kind: JsonKind.Bool, value: true })) {
      const array = jsonAsArray(data.value);
      const x = Validator.duplicate(itemsSchema, array !== null ? array : []);
      if (x !== null) {
        const [j, i] = x;
        const message = `should NOT have duplicate items (items ## ${j} and ${i} are identical)`;
        return this.error(cx, data.value, { kind: WhyKind.Duplicates }, [bytesNear(message)]);
      }
    }
    return true;
  }

  /** The two items that the `uniqueItems` error mentions, in the order it mentions them. */
  static duplicate(itemsSchema: Json | null, items: Lasting<Json[]>): [usize, usize] | null {
    const json = itemsSchema !== null ? jsonGet(itemsSchema, letters("type")) : null;
    let types: Pinned<Vec<Bytes>>;
    if (json !== null && json.kind === JsonKind.String) {
      const name = json.value;
      types = vecOf([name.bytes()]);
    } else if (json !== null && json.kind === JsonKind.Array) {
      const names = json.value;
      const all = names.all();
      const vec = pinned(new Vec<Bytes>());
      for (const item of all) {
        const str = jsonAsStr(item);
        if (str === null) continue;
        vec.push(str);
      }
      types = vec;
    } else {
      types = new Vec<Bytes>();
    }
    if (types.length === 0 || types.all().some(x => isText(x, "object") || isText(x, "array"))) {
      const end = items.length;
      for (let i = end - 1; i >= 0; i--) {
        for (let j = i - 1; j >= 0; j--) if (isEqual(items[i], items[j])) return [j, i];
      }
      return null;
    }
    const seen = pinned(HashMap.default2<Pinned<Buf>, usize, typeof OfBuf>(OfBuf));
    for (let i = items.length - 1; i >= 0; i--) {
      const data = items[i];
      if (types.all().some(x => hasType(data, x))) {
        // Ajv walks items of simple types from the end and uses their string form as keys of an object. With several
        // types, it prefixes strings so they differ from other values that print the same.
        const out = pinned(new Buf());
        if (types.length > 1 && data.kind === JsonKind.String) out.push(ch('"'));
        writeJsString(out, data);
        const later = seen.insert(out, i);
        if (later !== null) return [later, i];
      }
    }
    return null;
  }

  checkObject(this: Pinned<Validator>, schema: Json, data: Ref<Json>, cx: Context): boolean {
    const json = jsonGet(schema, letters("properties"));
    const bufs = json !== null ? jsonAsObject(json) : null;
    const properties: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
    if (!cx.isComposite) {
      const x = data.value;
      if (x.kind === JsonKind.Object) {
        const entries = x.value;
        for (const [key, property] of properties) {
          const default_ = jsonGet(property, letters("default"));
          if (default_ !== null && !entries.all().some(x => isSame(x[0].bytes(), key.bytes())))
            entries.push([key.clone(), jsonClone(default_)]);
        }
      }
    }
    const object2 = jsonAsObject(data.value);
    const count = object2 !== null ? object2.length : 0;
    const limit = validateNumberOf(schema, letters("maxProperties"));
    if (limit !== null && count > limit) {
      return this.error(cx, data.value, { kind: WhyKind.Most, first: limit, second: Of.Properties }, [
        letters("should NOT have more than "),
        formatNumber(limit).bytes(),
        letters(" properties"),
      ]);
    }
    const limit2 = validateNumberOf(schema, letters("minProperties"));
    if (limit2 !== null && count < limit2) {
      return this.error(cx, data.value, { kind: WhyKind.Least, first: limit2, second: Of.Properties }, [
        letters("should NOT have fewer than "),
        formatNumber(limit2).bytes(),
        letters(" properties"),
      ]);
    }
    // A required property with a schema in `properties` is checked below, together with that schema.
    const json2 = jsonGet(schema, letters("required"));
    const jsons = json2 !== null ? jsonAsArray(json2) : null;
    const all: Lasting<Json[]> = jsons !== null ? jsons : [];
    const required = pinned(new Vec<Bytes>());
    for (const item of all) {
      const str = jsonAsStr(item);
      if (str === null) continue;
      required.push(str);
    }
    for (const name of required.all()) {
      if (!!properties.some(x => isSame(x[0].bytes(), name) && hasRules(x[1]))) continue;
      if (jsonGet(data.value, name) === null) {
        // Here Ajv prints the property as an accessor (`getProperty`).
        const holds = name.length > 0 && (isAsciiLetter(name[0]) || name[0] === 36 || name[0] === 95);
        const isIdentifier = holds && name.every(x => isAsciiAlphanumeric(x) || x === 36 || x === 95);
        let before: Bytes;
        let after: Bytes;
        if (isIdentifier) {
          before = letters(".");
          after = NOTHING;
        } else {
          before = letters("['");
          after = letters("']");
        }
        return this.error(cx, data.value, { kind: WhyKind.Missing, value: pinned(Buf.of(name)) }, [
          letters("should have required property '"),
          before,
          name,
          after,
          letters("'"),
        ]);
      }
    }
    // Each dependency is a schema for the whole object that applies if the object has the property. No rule uses
    // the other form, a list of properties.
    const json3 = jsonGet(schema, letters("dependencies"));
    const dependencies = json3 !== null ? jsonAsObject(json3) : null;
    const bufs2: Lasting<[Pinned<Buf>, Json][]> = dependencies !== null ? dependencies : [];
    for (const [key, dependent] of bufs2) {
      if (hasRules(dependent) && jsonGet(data.value, key.bytes()) !== null && !this.check(dependent, data, cx)) return false;
    }
    const json4 = jsonGet(schema, letters("patternProperties"));
    const bufs3 = json4 !== null ? jsonAsObject(json4) : null;
    const bufs4: Lasting<[Pinned<Buf>, Json][]> = bufs3 !== null ? bufs3 : [];
    const patterns = pinned(new Vec<[Pinned<Regex> | null, Json]>());
    patterns.reserve(bufs4.length);
    for (const [pattern, schema] of bufs4) patterns.push([regexOf(pattern.bytes()), schema]);
    const additional = jsonGet(schema, letters("additionalProperties"));
    if (additional !== null && jsonEq(additional, { kind: JsonKind.Bool, value: false })) {
      const bufs = jsonAsObject(data.value);
      const bufs2: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
      let found: [Pinned<Buf>, Json] | null = null;
      for (const item of bufs2) {
        const key = item[0].bytes();
        let some = !properties.some(x => isSame(x[0].bytes(), key));
        if (some) {
          some = !patterns.all().some(([regex]) => {
            return regex !== null && regex.test(key);
          });
        }
        if (some) {
          found = item;
          break;
        }
      }
      if (found !== null) {
        const key = found[0];
        const key2 = pinned(key.clone());
        const known = pinned(new Vec<Pinned<Buf>>());
        known.reserve(properties.length);
        for (const property of properties) known.push(property[0].clone());
        this.error(cx, data.value, { kind: WhyKind.Unknown, first: pinned(key2.clone()), second: known }, [
          letters("should NOT have additional properties"),
        ]);
        if (cx.makesErrors && jsonGet(schema, letters("properties")) !== null) {
          const last = this.errors.length - 1;
          if (this.errors.length > 0) {
            const error = this.errors.room[last];
            const vec = pinned(new Vec<Pinned<Buf>>());
            vec.reserve(properties.length);
            for (const property of properties) vec.push(property[0].clone());
            error.additionalProperty = [key2, vec];
          }
        }
        return false;
      }
    }
    const x = data.value;
    if (x.kind !== JsonKind.Object) return true;
    const entries = x.value;
    if (additional !== null && additional.kind === JsonKind.Object) {
      const bufs = entries.all();
      for (let i = 0; i < bufs.length; i++) {
        const key = bufs[i][0];
        const key2 = key.bytes();
        let some = !properties.some(x => isSame(x[0].bytes(), key2));
        if (some) {
          some = !patterns.all().some(([regex]) => {
            return regex !== null && regex.test(key2);
          });
        }
        if (some) {
          const ref = new Ref<Json>(bufs[i][1]);
          const result = this.checkIn({ kind: StepKind.Key, value: pinned(key.clone()) }, additional, ref, cx);
          bufs[i] = [bufs[i][0], ref.value];
          if (!result) return false;
        }
      }
    }
    for (const property of properties) {
      if (!hasRules(property[1])) continue;
      const [key, property2] = property;
      const bufs = entries.all();
      let found: Aim<[Pinned<Buf>, Json]> | null = null;
      for (let i = 0; i < bufs.length; i++) {
        if (isSame(bufs[i][0].bytes(), key.bytes())) {
          found = oneOf(bufs, i);
          break;
        }
      }
      if (found !== null) {
        const ref = new Ref<Json>(aimed<[Pinned<Buf>, Json]>(found)[1]);
        const checkIn = this.checkIn({ kind: StepKind.Key, value: pinned(key.clone()) }, property2, ref, cx);
        aim<[Pinned<Buf>, Json]>(found, [aimed<[Pinned<Buf>, Json]>(found)[0], ref.value]);
        if (!checkIn) return false;
      } else if (found === null && required.all().some(other => isSame(other, key.bytes()))) {
        const data: Json = {
          kind: JsonKind.Object,
          value: pinned(vecOf(entries.all().map(x => [pinned(x[0].clone()), jsonClone(x[1])]))),
        };
        const why: Why = { kind: WhyKind.Missing, value: pinned(key.clone()) };
        return this.error(cx, data, why, [letters("should have required property '"), key.bytes(), letters("'")]);
      }
    }
    const regexs = patterns.all();
    for (const [regex, property] of regexs) {
      const bufs = entries.all();
      for (let i = 0; i < bufs.length; i++) {
        const key = bufs[i][0];
        if (regex !== null && regex.test(key.bytes())) {
          const ref = new Ref<Json>(bufs[i][1]);
          const result = this.checkIn({ kind: StepKind.Key, value: pinned(key.clone()) }, property, ref, cx);
          bufs[i] = [bufs[i][0], ref.value];
          if (!result) return false;
        }
      }
    }
    return true;
  }

  /** Checks the keywords that apply to every type. */
  checkAny(this: Pinned<Validator>, schema: Json, data: Ref<Json>, cx: Context): boolean {
    const constant = jsonGet(schema, letters("const"));
    if (constant !== null && !isEqual(data.value, constant)) {
      const why: Why = { kind: WhyKind.Allowed, value: pinned(vecOf([jsonClone(constant)])) };
      return this.error(cx, data.value, why, [letters("should be equal to constant")]);
    }
    const json = jsonGet(schema, letters("enum"));
    const allowed = json !== null ? jsonAsArray(json) : null;
    if (allowed !== null && !allowed.some(x => isEqual(data.value, x))) {
      return this.error(cx, data.value, { kind: WhyKind.Allowed, value: pinned(vecOf(allowed.map(x => jsonClone(x)))) }, [
        letters("should be equal to one of the allowed values"),
      ]);
    }
    const composite = new Context(true, cx.makesErrors);
    const not = jsonGet(schema, letters("not"));
    if (not !== null) {
      const silent = new Context(composite.isComposite, false);
      if (this.check(not, data, silent)) return this.error(cx, data.value, { kind: WhyKind.Composite }, [letters("should NOT be valid")]);
    }
    const errorsBefore = this.errors.length;
    const json2 = jsonGet(schema, letters("anyOf"));
    const alternatives = json2 !== null ? jsonAsArray(json2) : null;
    if (alternatives !== null) {
      if (!alternatives.some(x => this.check(x, data, composite))) {
        return this.error(cx, data.value, { kind: WhyKind.Composite }, [letters("should match some schema in anyOf")]);
      }
      this.errors.truncate(errorsBefore);
    }
    const json3 = jsonGet(schema, letters("oneOf"));
    const alternatives2 = json3 !== null ? jsonAsArray(json3) : null;
    if (alternatives2 !== null) {
      let matching: usize = 0;
      for (const alternative of alternatives2) {
        const more = bitOf(this.check(alternative, data, composite));
        matching += more;
        if (matching > 1) break;
      }
      if (matching !== 1) {
        return this.error(cx, data.value, { kind: WhyKind.Composite }, [letters("should match exactly one schema in oneOf")]);
      }
      this.errors.truncate(errorsBefore);
    }
    const json4 = jsonGet(schema, letters("allOf"));
    const jsons = json4 !== null ? jsonAsArray(json4) : null;
    const all: Lasting<Json[]> = jsons !== null ? jsons : [];
    for (const all2 of all) if (!this.check(all2, data, cx)) return false;
    const condition = jsonGet(schema, letters("if"));
    if (condition !== null) {
      const silent = new Context(composite.isComposite, false);
      const name = this.check(condition, data, silent) ? letters("then") : letters("else");
      const branch = jsonGet(schema, name);
      if (branch !== null && !this.check(branch, data, cx)) {
        // Outside a composite, the first error stops validation, and the branch already recorded it.
        return (
          cx.isComposite && this.error(cx, data.value, { kind: WhyKind.Composite }, [letters('should match "'), name, letters('" schema')])
        );
      }
    }
    return true;
  }
}

class Context implements Value {
  constructor(
    /** True inside `anyOf`, `oneOf` or `not`, where defaults aren't assigned. */
    readonly isComposite: boolean,
    /** False inside `not`, where errors aren't recorded. */
    readonly makesErrors: boolean,
  ) {}
}

/** `!(value % 1) && !isNaN(value)` */
function isInteger(value: number): boolean {
  "use inline";
  const rest: number = value % 1;
  return rawEquals(value, value) && (rest === 0 || !rawEquals(rest, rest));
}

const TYPES: Lasting<Bytes[]> = [
  letters("number"),
  letters("integer"),
  letters("string"),
  letters("array"),
  letters("object"),
  letters("boolean"),
  letters("null"),
];

function hasType(data: Json, name: Bytes): boolean {
  switch (data.kind) {
    case JsonKind.Null:
      if (isText(name, "null")) return true;
      break;
    case JsonKind.Bool:
      if (isText(name, "boolean")) return true;
      break;
    case JsonKind.String:
      if (isText(name, "string")) return true;
      break;
    case JsonKind.Array:
      if (isText(name, "array")) return true;
      break;
    case JsonKind.Object:
      if (isText(name, "object")) return true;
      break;
    case JsonKind.Number:
      if (isText(name, "number")) return true;
      if (isText(name, "integer")) return isInteger(data.value);
      break;
  }
  return false;
}

/** `fast-deep-equal`, and the opposite of ESLint's `containsDifferentProperty`. Key order doesn't matter. */
export function isEqual(a: Json, b: Json): boolean {
  const unseen = pinned(new Vec<[Json, Json]>());
  let json: [Json, Json] = [a, b];
  for (;;) {
    const json2 = json;
    done: {
      if (json2[0].kind === JsonKind.Array && json2[1].kind === JsonKind.Array) {
        const a = getValueOfJson_4(json2[0]);
        const b = getValueOfJson_4(json2[1]);
        if (a.length === b.length) {
          const all = a.all();
          const jsons = b.all();
          const count = Math.min(all.length, jsons.length);
          for (let i = 0; i < count; i++) unseen.push([all[i], jsons[i]]);
          break done;
        }
      }
      done2: {
        if (json2[0].kind === JsonKind.Object && json2[1].kind === JsonKind.Object) {
          const a = getValueOfJson_2(json2[0]);
          const entries = getValueOfJson_2(json2[1]);
          if (a.length === entries.length) {
            const all = a.all();
            for (const [key, a] of all) {
              const b = jsonGet(json[1], key.bytes());
              if (b !== null) unseen.push([a, b]);
              else return false;
            }
            break done2;
          }
        }
        if (json2[0].kind === JsonKind.Array || json2[0].kind === JsonKind.Object) return false;
        const [a, b] = json2;
        if (!jsonEq(a, b)) return false;
      }
    }
    const next = unseen.length > 0 ? unseen.pop() : null;
    if (next !== null) json = next;
    else return true;
  }
}

function validateNumberOf(schema: Json, key: Bytes): number | null {
  "use inline";
  const json = jsonGet(schema, key);
  if (json !== null && json.kind === JsonKind.Number) return json.value;
  return null;
}

function usesGroup(schema: Json, keywords: Lasting<Bytes[]>): boolean {
  "use inline";
  return keywords.some(x => jsonGet(schema, x) !== null);
}

/** True if there's a `$ref` anywhere in the schema. */
function hasReference(schema: Json): boolean {
  if (!isSafeToRecurse(init())) return false;
  if (schema.kind === JsonKind.Array) return schema.value.all().some(x => hasReference(x));
  if (schema.kind === JsonKind.Object) {
    const entries = schema.value;
    return entries.all().some(x => isText(x[0].bytes(), "$ref") || hasReference(x[1]));
  }
  return false;
}

/** `schemaHasRules`: true if the schema has a keyword that validates. */
function hasRules(schema: Json): boolean {
  const bufs = jsonAsObject(schema);
  const all: Lasting<[Pinned<Buf>, Json][]> = bufs !== null ? bufs : [];
  return all.some(([key]) => {
    return !(
      isText(key.bytes(), "default") ||
      isText(key.bytes(), "definitions") ||
      isText(key.bytes(), "$defs") ||
      isText(key.bytes(), "description") ||
      isText(key.bytes(), "title") ||
      isText(key.bytes(), "id") ||
      isText(key.bytes(), "$id") ||
      isText(key.bytes(), "$schema") ||
      isText(key.bytes(), "examples")
    );
  });
}

/** `new RegExp(pattern)` */
function regexOf(pattern: Bytes): Pinned<Regex> | null {
  try {
    if (!isUtf8(pattern)) return null;
    return Regex.new(latin1(pattern), "");
  } catch (e) {
    if (!(e instanceof ThrownValidatorSyntaxError)) throw e;
    return null;
  }
}

function formatNumber(number: number): Buf {
  "use inline";
  const out = pinned(new Buf());
  writeJson(out, { kind: JsonKind.Number, value: number });
  return out.moved();
}
