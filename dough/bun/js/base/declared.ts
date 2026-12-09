import type { DeclaredSymbol } from "../ast-nodes.ts";
import type { SymbolRef } from "./ref.ts";

export class DeclaredSymbolList implements Value {
  refs: SymbolRef[] = [];
  areTopLevel: boolean[] = [];

  append(entry: DeclaredSymbol): void {
    this.refs.push(entry.ref);
    this.areTopLevel.push(entry.isTopLevel);
  }

  appendList(other: DeclaredSymbolList): void {
    for (let i = 0; i < other.refs.length; i++) {
      this.refs.push(other.refs[i]);
      this.areTopLevel.push(other.areTopLevel[i]);
    }
  }

  clear(): void {
    this.refs.length = 0;
    this.areTopLevel.length = 0;
  }

  copy(): DeclaredSymbolList {
    const all = new DeclaredSymbolList();
    all.appendList(this);
    return all;
  }

  taken(): DeclaredSymbolList {
    const all = this.copy();
    this.clear();
    return all;
  }
}

export function forEachTopLevel(list: DeclaredSymbolList, run: (ref: SymbolRef) => void): void {
  for (let i = 0; i < list.refs.length; i++) if (list.areTopLevel[i]) run(list.refs[i]);
}
