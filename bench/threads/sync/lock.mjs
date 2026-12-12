import { measure, next, row, seed, tasks, turns, work } from "./common.mjs";

class Account {
  lock = new Lock();
  balance = 0;
}

const accounts = Array.from({ length: row === "bank" ? 4096 : tasks }, () => new Account());
const total = sum => accounts.reduce((sum, account, i) => sum + account.balance * (i + 1), sum);

function count(account) {
  for (let i = 0; i < turns; i++) {
    account.lock.hold(() => {
      account.balance++;
    });
  }
  return 0;
}

function countAndWork(task) {
  const account = accounts[0];
  let x = seed(task);
  for (let i = 0; i < turns; i++) {
    account.lock.hold(() => {
      account.balance++;
    });
    x = work(x, 100);
  }
  return x & 1;
}

function transfer(task) {
  let x = seed(task);
  for (let i = 0; i < turns; i++) {
    x = next(x);
    const a = x & 4095;
    const b = (x >>> 12) & 4095;
    if (a === b) continue;
    const from = accounts[Math.min(a, b)];
    const to = accounts[Math.max(a, b)];
    from.lock.hold(() => {
      to.lock.hold(() => {
        from.balance--;
        to.balance++;
      });
    });
  }
  return 0;
}

if (row === "own") measure(tasks, task => count((accounts[task] = new Account())), total);
if (row === "hot") measure(tasks, () => count(accounts[0]), total);
if (row === "work") measure(tasks, countAndWork, total);
if (row === "bank") measure(tasks, transfer, total);
