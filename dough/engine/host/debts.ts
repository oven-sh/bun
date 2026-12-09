"use dough";
// What has been made for all programs leaves some things undone until a program asks for it.
import { EMPTY } from "dough";
import * as E from "../index.ts";
import type { JS } from "../index.ts";

export const credit = { isGiven: E.isForAll };

class Debt {
  isPaid = false;

  constructor(readonly todo: JS) {}

  /** It stays if that fails, as a module does not count as loaded then. */
  pay(): void {
    this.isPaid = true;
    E.attempt(
      () => void E.call0(this.todo, undefined),
      thrown => {
        this.isPaid = false;
        throw thrown;
      },
    );
  }
}

export class Account {
  debts: Debt[] = [];

  pay(): void {
    if (credit.isGiven) return charge(this.debts.slice());
    for (const each of this.debts.slice()) if (!each.isPaid) each.pay();
    this.debts.length = 0;
  }
}

/** Of what is being made */
export const open: Account[] = [];

function charge(all: Debt[]): void {
  for (const account of open) for (const each of all) if (!account.debts.includes(each)) account.debts.push(each);
}

export function owe(todo: JS): undefined {
  charge([new Debt(todo)]);
}

/** A property that is made when it is first read */
export class Borrowed {
  private value: JS | Empty = EMPTY;
  private account: Account | null = null;

  /** Whether `value` can take the place of the getter */
  isSettled(): boolean {
    return !credit.isGiven || this.account?.debts.length === 0;
  }

  get(make: () => JS): JS {
    const { value } = this;
    if (value !== EMPTY) return this.account?.pay(), value;
    if (!credit.isGiven) return make();
    open.push((this.account = new Account()));
    try {
      const made = make();
      this.value = made;
      return made;
    } finally {
      open.pop();
    }
  }
}
