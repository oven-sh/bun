"use dough";

function eachName(text: string, visit: (key: number, start: int, end: int) => void): void {
  let start = 0;
  let one = 0;
  let other = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = i < text.length ? text.charCodeAt(i) : 0;
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95) {
      one = (Math.imul(one, 31) + c) | 0;
      other = Math.imul(other ^ c, 16777619);
      continue;
    }
    if (i > start) visit((one >>> 0) * 1048576 + (other >>> 12), start, i);
    start = i + 1;
    one = other = 0;
  }
}

export function namesIn(text: string): number[] {
  const all = new Set<number>();
  eachName(text, key => void all.add(key));
  return [...all];
}

/** Of `str12`, or -1 */
function numberIn(text: string, start: int, end: int): int {
  if (end - start < 4 || end - start > 10 || !text.startsWith("str", start)) return -1;
  let n: int = 0;
  for (let i = start + 3; i < end; i++) {
    const digit = text.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return -1;
    n = (n * 10 + digit) | 0;
  }
  return n;
}

class Definition {
  constructor(
    readonly key: number,
    readonly text: string,
    readonly section: int,
    readonly place: int,
    /** Of the same name */
    public next: Definition | null,
  ) {}
}

/** Of what is defined in C, what some text needs. To take one name for another is to get too much. */
export class Excerpt {
  private readonly byName = new Map<number, Definition>();
  private readonly sizes: int[] = [0, 0, 0, 0, 0, 0];
  /** Used, and not taken */
  private lately: Definition[] = [];

  /** How many there are. */
  size(section: int): int {
    return this.sizes[section];
  }

  /** Texts are most of all, and are spelled when they are asked for. By number: one more than the place, and what comes before the name */
  private readonly placesOfTexts: i32[] = [];
  private readonly headsOfTexts: string[] = [];
  private readonly heads = new Map<string, string>();
  private sectionOfTexts: int = 0;

  addText(section: int, name: string, head: string): void {
    const n = numberIn(name, 0, name.length);
    while (this.placesOfTexts.length <= n) this.placesOfTexts.push(0), this.headsOfTexts.push("");
    this.placesOfTexts[n] = ++this.sizes[(this.sectionOfTexts = section)] | 0;
    this.headsOfTexts[n] = this.heads.get(head) ?? this.heads.set(head, head).get(head)!;
  }

  add(section: int, name: string, text: string): void {
    const key = namesIn(name)[0];
    this.byName.set(key, new Definition(key, text, section, this.sizes[section]++, this.byName.get(key) ?? null));
  }

  private look(text: string): void {
    eachName(text, (key, start, end) => {
      const n = numberIn(text, start, end);
      if (n >= 0 && n < this.placesOfTexts.length && this.placesOfTexts[n] > 0) {
        this.lately.push(new Definition(key, this.headsOfTexts[n] + "str" + n + ";", this.sectionOfTexts, this.placesOfTexts[n] - 1, null));
        return void (this.placesOfTexts[n] = 0);
      }
      const first = this.byName.get(key);
      if (first === undefined) return;
      this.byName.delete(key);
      for (let d: Definition | null = first; d !== null; d = d.next) this.lately.push(d);
    });
  }

  use(text: string): void {
    let next = this.lately.length;
    this.look(text);
    while (next < this.lately.length) this.look(this.lately[next++].text);
  }

  /** Where they have been in the list of their section */
  places(section: int): Set<int> {
    return new Set<int>(this.lately.filter(d => d.section === section).map(d => d.place));
  }

  used(section: int): string {
    return this.lately.filter(d => d.section === section).sort((a, b) => a.place - b.place).map(d => d.text).join("\n");
  }

  /** The next text begins anew. */
  release(): void {
    for (const d of this.lately.splice(0)) {
      d.next = this.byName.get(d.key) ?? null;
      this.byName.set(d.key, d);
    }
  }

  /** The same, for the last time. */
  take(section: int): string {
    const text = this.used(section);
    this.lately = this.lately.filter(d => d.section !== section);
    return text;
  }
}
