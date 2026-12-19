// A literal between an instance of an heir and the heir's prototype hides a method that is assigned to the base. Other instances of both classes keep the guard of the method.
// STATISTIC: AssignedMemberChecks >= 2
// COUNTER: ClassGuardBitsInvalidated = 0
class Base { cost; constructor(cost) { this.cost = cost; } }
class Job extends Base { rank = 1; }
Base.prototype.weigh = function () { return this.cost; };
function Urgent() {}
function total(job) { let sum = 0; for (let i = 0; i < 10; i++) sum += job.weigh(); return sum; }
const special = new Job(1);
Object.setPrototypeOf(special, { __proto__: Job.prototype, constructor: Urgent, weigh() { return 100; } });
console.log(total(special), total(new Job(2)), total(new Base(3)));
