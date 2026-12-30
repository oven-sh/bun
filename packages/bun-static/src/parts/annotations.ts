// Reads the annotations of a sealed program, from its directives and its signatures. See "Annotations" in DESIGN.md.

import { ACCESSOR, TAG, UNIQUE, type ShapedImage } from "../open/image";
import { lastUpTo } from "../origins";
import { RUNTIME } from "../runtime";
import { PRIVATE, type Node } from "../scope";
import { BrokenRule } from "../signatures";
import { findInCode } from "../skim";

/** A type has the bits of MAY in facts.ts, and above them the number of the struct that all its objects are. */
export const TYPES: Record<string, number> = {
  any: 0xfef,
  function: 0x800,
  object: 0x400,
  bigint: 0x200,
  symbol: 0x100,
  string: 0x80,
  number: 0x60,
  int: 0x20,
  boolean: 0xc,
  true: 8,
  false: 4,
  null: 2,
  undefined: 1,
};
export const MAX_FIELDS = 90;
/** Flags of shapes. */
const [DECLARED, DECOY] = [512, 1024];
/** The words of a shape without keys that no cache takes. */
export const decoyShape = () => [DECOY | UNIQUE, ...Array(8).fill(0)];

export interface Typed {
  name: string;
  /** In a build that observes, the number of a row instead. */
  type: number;
  /** For messages. */
  rule: string;
}
export interface Field extends Typed {
  /** That of a private one is hidden. So are those that an owned one consists of, which all have its name. */
  key: string;
  isReadOnly: boolean;
  /** Then it has no size, and its offset is in a cell that is made for the first value other than undefined. */
  isRare?: boolean;
  offset: number;
  size: number;
}
/** A struct whose fields are among those of another. See records/declared.ts. */
export interface Owned extends Typed {
  owner: Struct;
  /** Of their keys. */
  prefix: string;
}
export interface Struct {
  name: string;
  number: number;
  /** What a profile knows it by, or its row. */
  id: number;
  /** Otherwise literals make it. */
  isClass: boolean;
  /** See packing.ts. */
  isGuessed?: boolean;
  rule: string;
  fields: Field[];
  /** The keys that an ordinary object would have. */
  names: string[];
  owned: Owned[];
  /** Its objects share one Body, so the fields start at 8 instead of 20. */
  isBodiless?: boolean;
  /** What points at the cell of its rare fields. */
  rare?: Field;
  size: number;
}
export interface Rule extends Typed {
  kind: "struct" | "class" | "let" | "borrowed";
  /** Its position among all. */
  index: number;
  /** What is borrowed. */
  sort?: string;
  /** As in the signatures. */
  place?: string;
  /** It only applies inside of functions of this name. */
  within?: string;
}
export interface Annotations {
  /** By number, from 1 on. */
  structs: Struct[];
  rules: Rule[];
  /** Where each bundled file starts, with its path, its rules and the owned fields that it has the use of. */
  starts: number[];
  files: { path: string; rules?: Rule[]; owned?: Map<string, Owned> }[];
  /** By the position of a directive. */
  directives: Map<number, Rule[]>;
  /** The names of the classes, less their last digits. */
  constructors: Set<string>;
  /** Of a build that observes. */
  rows: number;
}

export let annotations: Annotations | undefined;
export let structsById = new Map<number | undefined, Struct>();
export let structsByKey = new Map<string, Struct[]>();
export let declaredKeys = new Set<string>();
export function useAnnotations(given?: Annotations) {
  annotations = given;
  declaredKeys = new Set(given?.structs.slice(1).flatMap(struct => struct.fields.map(f => f.key)));
  structsById = new Map(given?.rows ? [] : given?.structs.slice(1).map(struct => [struct.id, struct]));
  structsByKey = new Map();
  for (const struct of structsById.values())
    for (const { key } of struct.fields) structsByKey.getOrInsert(key, []).push(struct);
}
export const headerOf = ({ number, isBodiless }: Struct) =>
  TAG.object | (isBodiless ? RUNTIME.IS_BODILESS : 0) | ((number + RUNTIME.STRUCT_BIAS) << RUNTIME.STRUCT_SHIFT);
export const typeOfHeader = (header: number) => header - (RUNTIME.STRUCT_BIAS << RUNTIME.STRUCT_SHIFT);
const startOf = ({ isBodiless }: Struct) => (isBodiless ? 8 : 20);
/** What is in the object itself. */
export const placesOf = ({ rare, fields }: Struct) => (rare ? [rare, ...fields.filter(f => !f.isRare)] : fields);
export const structIn = (type: number): Struct | undefined => annotations?.structs[type >> RUNTIME.STRUCT_SHIFT];
export const typeOfStruct = ({ number }: Struct) => TYPES.object | (number << RUNTIME.STRUCT_SHIFT);
export const fileAt = (position: number) => annotations!.files[lastUpTo(annotations!.starts, position)];
export const filesIn = (start: number, end: number) =>
  annotations?.files.slice(lastUpTo(annotations.starts, start), lastUpTo(annotations.starts, end - 1) + 1) ?? [];
export const fieldAt = (struct: Struct | undefined, key: unknown) => struct?.fields.find(f => f.key === key);
export const usableField = (struct: Struct | undefined, key: unknown, writes: boolean) =>
  struct?.fields.find(f => f.key === key && !(writes && f.isReadOnly));
export const isWithin = (type: number, other: number) =>
  !(type & ~other & 0xffff) && (!(type & TYPES.object) || !structIn(other) || structIn(type) === structIn(other));
/** A bundler numbers names. */
export const stemOf = (name: string) => name.replace(/\d+$/, "");
/** Then it has to know how it is called. */
export const mayBeDeclared = ({ id }: Node) => !!id && !!annotations?.constructors.has(stemOf(id.name));
/** In a message. "showPositions" makes a file, a line and a column of it. */
export const positionAt = (at: number) => `\0${at}\0`;
export const showPositions = (text: string, shown: (at: number) => string) =>
  text.replace(/\0(\d+)\0/g, (_, at) => shown(+at));
/** The number spells the name, and no ordinary class has one that starts with 0. The runtime tells a brand by the space. */
export const hiddenKey = ({ name }: Struct, field: string) =>
  `${PRIVATE}0${BigInt(`0x${Buffer.from(name).toHex()}`)}_${field === "#" ? " instance" : field}`;

/** Whole values, then halves, ints and bytes. The collector counts on this order. */
export const classOfType = (type: number) => (type === TYPES.int ? 2 : type & TYPES.number ? 0 : type < 16 ? 3 : 1);
export function layOut(struct: Struct, observes: boolean) {
  const classOf = (f: Field) => (observes ? 0 : classOfType(f.type));
  for (const [n, f] of struct.fields.filter(f => f.isRare).entries())
    [f.offset, struct.rare] = [8 + 8 * n, { ...f, type: TYPES.object, isRare: false }];
  struct.size = startOf(struct);
  for (const f of placesOf(struct).toSorted((a, b) => classOf(a) - classOf(b)))
    struct.size = (f.offset = struct.size) + (f.size = [8, 4, 4, 1][classOf(f)]);
  struct.size = Math.max((struct.size + 3) & -4, 16);
}

const DIRECTIVE = /(["'])use ((?:struct|class|let|borrowed) [^"'\\\n]+)\1/g;
const STATEMENT = /^[ \t]*((?:struct|class) +[^\s{]+\s*{[^}]*}|\S.*)/gm;
const FIELD = /^(private +)?(rare +)?(readonly +|(owned +))?(.*)/;
const BORROWED = /^([\w$]+)\s*:\s*(function|array|object|map|set|string)$/;
const listIn = (text: string) => text.split(/[,\n]/).flatMap(item => item.trim() || []);

/** "start" is that of the program, behind the system library. */
export function readAnnotations(
  source: string,
  start: number,
  signatures: string,
  observes: boolean,
  without: string[] = [],
) {
  const uses = (name: string) => !observes && !without.includes(name);
  const statements: { text: string; at?: number; place?: string }[] = [];
  if (["struct", "class", "let", "borrowed"].some(word => source.includes(`use ${word} `, start)))
    for (const { 2: text, index: at } of findInCode(source, DIRECTIVE))
      if (at >= start && /[{;]\s*$/.test(source.slice(Math.max(at - 200, 0), at))) statements.push({ text, at });
  let place = "";
  for (const [, text] of signatures.replace(/(^|\s)#( +[^}\s].*| *$)/gm, "").matchAll(STATEMENT))
    if (text.startsWith("in ")) place = text.slice(3).trim();
    else if (/^(struct|class|let|borrowed) /.test(text)) statements.push({ text: text.trim(), place });
  if (!statements.length && !observes) return;

  const all: Annotations = {
    structs: [undefined!],
    rules: [],
    starts: [0, start],
    files: [{ path: "" }, { path: "" }],
    directives: new Map(),
    constructors: new Set(),
    rows: +observes,
  };
  for (const { 1: path, index } of source.matchAll(/^\/\/ (\S+\.\w+)$/gm))
    if (index >= start) (all.starts.push(index), all.files.push({ path }));
  const byName = Map.groupBy(all.files, ({ path }) => path.split("/").at(-1));
  const structs = new Map<string, Struct>();
  function refuse(text: string, why: string): never {
    throw new BrokenRule(`${text.replace(/\s*{[^]*/, "")}: ${why}`);
  }
  function typed(item: string, context: string): Typed {
    const [, name, words = "any"] = /^([#\w$]+)\s*(?::(.*))?$/.exec(item) ?? refuse(context, `cannot read "${item}"`);
    let type = 0;
    for (const word of words.split("|").map(word => word.trim())) {
      const more = Object.hasOwn(TYPES, word)
        ? TYPES[word]
        : typeOfStruct(structs.get(word) ?? refuse(context, `there is no type "${word}"`));
      if (type & more & TYPES.object) refuse(context, `"${item}" has more than one type of object`);
      type |= more;
    }
    return { name, type: observes ? all.rows++ : type, rule: item };
  }

  const bodies = statements.flatMap(({ text }) => {
    const [, kind, name, body] = /^(struct|class) +([\w$@]+)\s*{([^}]*)}$/.exec(text) ?? [];
    if (!kind) return [];
    if (structs.has(name) || Object.hasOwn(TYPES, name)) refuse(text, "that name is taken");
    if (all.structs.length === RUNTIME.MAX_DECLARED) refuse(text, "there are too many structs");
    const [number, id] = [all.structs.length, observes ? all.rows++ : Bun.hash.crc32(name)];
    const struct: Struct = {
      name,
      number,
      id,
      isClass: kind === "class",
      rule: `${kind} ${name}`,
      fields: [],
      names: [],
      owned: [],
      isBodiless: kind === "struct" && uses("decoys"),
      size: 0,
    };
    return (structs.set(name, struct), all.structs.push(struct), { struct, body });
  });
  const owners = new Set(bodies.flatMap(({ struct, body }) => (/\bowned +[^\s:,]/.test(body) ? struct : [])));
  for (const { struct, body } of bodies.sort((a, b) => +owners.has(a.struct) - +owners.has(b.struct))) {
    for (const item of listIn(body)) {
      const [, isPrivate, rare, isReadOnly, isOwned, rest] = FIELD.exec(item)!;
      const { name, type } = typed(rest, struct.rule);
      const isHidden = name[0] === "#" || (isPrivate && !observes);
      if (isHidden && !struct.isClass) refuse(struct.rule, "only a class has private fields");
      if (!isFieldName(name) || struct.fields.some(f => f.name === name)) refuse(struct.rule, `cannot have "${name}"`);
      const [key, rule] = [isHidden ? hiddenKey(struct, name) : name, `${struct.name} { ${item} }`];
      const isRare = !!rare && uses("rare");
      if (isRare && !(type & TYPES.undefined)) refuse(struct.rule, `"${item}" has to allow undefined`);
      struct.names.push(name);
      if (isOwned && uses("embedding")) {
        const [inner, prefix] = [all.structs[type >> RUNTIME.STRUCT_SHIFT], hiddenKey(struct, name + ".")];
        if (isHidden || !inner || inner.isClass || owners.has(inner) || type !== typeOfStruct(inner))
          refuse(struct.rule, `"${item}" has to be public, and just a struct that owns nothing`);
        struct.owned.push({ name, type, rule, owner: struct, prefix });
        struct.fields.push(...inner.fields.map(f => ({ ...f, name, key: prefix + f.name })));
      } else
        struct.fields.push({
          name,
          type,
          rule,
          key,
          isReadOnly: !!isReadOnly && !observes,
          isRare,
          offset: 0,
          size: 0,
        });
    }
    if (!struct.fields.length || struct.fields.length > MAX_FIELDS)
      refuse(struct.rule, `needs 1 to ${MAX_FIELDS} fields`);
    layOut(struct, observes);
  }
  for (const { text, at, place } of statements) {
    const [, kind, rest] = /^(\w+) +([^{]*)/.exec(text) as string[] as [string, Rule["kind"], string];
    const [path, within] = place?.split(/\s+/) ?? [all.files[lastUpTo(all.starts, at!)].path];
    const rules = listIn(rest).map((item): Rule => {
      const common = { kind, index: all.rules.length, place, within };
      if (kind === "let") all.rules.push({ ...typed(item, text), ...common });
      else if (kind === "borrowed") {
        const [, name, sort] = BORROWED.exec(item) ?? refuse(text, `cannot read "${item}"`);
        all.rules.push({ name, type: 0, rule: item, sort, ...common });
      } else {
        const struct = structs.get(item);
        if (struct?.isClass !== (kind === "class")) refuse(text, "its fields are not declared");
        all.rules.push({ name: item.split("@")[0], type: typeOfStruct(struct!), rule: item, ...common });
      }
      return all.rules.at(-1)!;
    });
    if (kind === "class") for (const { name } of rules) all.constructors.add(stemOf(name));
    if (at !== undefined) all.directives.set(at, rules);
    const owned = /^(struct|class)/.test(kind) ? rules.flatMap(({ rule }) => structs.get(rule)!.owned) : [];
    const isMeant = (other: string) => other === path || (at === undefined && other.endsWith(`/${path}`));
    const named = () => byName.get(path.split("/").at(-1))?.filter(file => isMeant(file.path)) ?? [];
    for (const file of !path || path === "*" ? all.files.slice(1) : named()) {
      if (at === undefined) (file.rules ??= []).push(...rules);
      for (const it of owned)
        if ((file.owned ??= new Map()).getOrInsert(it.name, it) !== it)
          refuse(text, `another struct of that file owns a field "${it.name}"`);
    }
  }
  return all;
}
/** The runtime reads some keys by their place in an object, and others are elements. */
export const isFieldName = (name: string) =>
  /^(#|[a-zA-Z_$])[\w$]*$/.test(name) && !/^(__proto__$|__slot_|NaN|Infinity)/.test(name);

/** A `Declaration` of declared.h. */
export function placeDeclaration(image: ShapedImage, struct: Struct, prelude: (path: string) => number) {
  const { fields, size, id, isBodiless } = struct;
  const count = (test: (f: Field) => boolean) => placesOf(struct).filter(test).length;
  const [values, halves] = [count(f => f.size === 8), count(f => f.size === 4 && f.type !== TYPES.int)];
  const shape = image.shape(
    struct.names.map(name => [name[0] === "#" ? hiddenKey(struct, name) : name, ACCESSOR]),
    DECLARED,
  );
  const refusals = () => image.array(struct.names.flatMap(() => [prelude("REFUSALS[0]"), 0]));
  // Its header is in place of the name of the decoy. See "with_same_keys".
  const model = () => [TAG.object + 2 ** 31, shape, prelude("Object.prototype"), refusals(), 0];
  const decoy = isBodiless && image.array([DECOY | UNIQUE, ...Array(7).fill(0), ...model()]);
  const listed = fields.filter(f => f.name[0] !== "#");
  const plain = listed.every(f => f.key === f.name)
    ? image.shape(
        listed.map(f => [f.name, 0]),
        0,
        true,
      )
    : 0;
  return image.array([
    ...[decoy || shape, plain, image.address(struct.rule), headerOf(struct), id],
    size | (fields.length << 16) | (values << 24),
    halves | (startOf(struct) << 8) | (fields.filter(f => f.isRare).length << 16) | (+!!struct.isGuessed << 24),
    ...fields.flatMap(f => [
      ...[image.dynamicKey(f.key), headerOf(struct), f.type, image.address(f.rule)],
      f.offset | (f.size << 16) | (+f.isReadOnly << 24),
    ]),
  ]);
}

/** Private names go by the struct, so two classes of one would have each other's. */
export function checkBranded(classes: [position: number, struct: number][]) {
  const first = new Map<number, number>();
  for (const [at, number] of classes)
    if (first.getOrInsert(number, at) !== at)
      throw new BrokenRule(
        `${positionAt(at)}: ${annotations!.structs[number].rule}: it has private members, and also matches ${positionAt(first.get(number)!)}`,
      );
}
/** A rule of the signatures that applies to nothing is out of date. */
export function checkApplied(applied: Set<number>) {
  const idle = annotations?.rules.filter(
    r => !applied.has(r.index) && (r.place !== undefined || applied.has(~r.index)),
  );
  const lines = idle?.map(r => `${r.kind} ${r.rule}: this matches nothing${r.place ? ` in ${r.place}` : ""}`);
  if (lines?.length) throw new BrokenRule(lines.join("\n"));
}
