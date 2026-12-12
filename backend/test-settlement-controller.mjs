// Put this file in Expense-Tracker-Pro/backend/ and run:  node test-settlement-controller.mjs
// It runs the REAL createSettlement / verifySettlement controllers against an in-memory fake database
// (no MongoDB needed) using the Abdullah (A) / Test (T) scenario: A pays 1000, T pays 1500, equal splits.
import assert from 'assert';
import { Group, SplitExpense, Expense, User, Notification, Settlement } from './models.js';
import { createSettlement, verifySettlement } from './controllers/splitVaultController.js';

const A = '650000000000000000000001', T = '650000000000000000000002', G = '650000000000000000000010';
let expenses, settlements, personal, n;
const doc = (o) => ({ ...o, save: async () => {} });
function reset() {
  n = 0; settlements = []; personal = [];
  expenses = [
    doc({ _id: 'e1', title: 'Dinner', category: 'Food', groupId: G, groupName: 'Hostel', paidBy: A, isFullySettled: false, date: new Date(),
      splits: [{ user: A, name: 'Abdullah', amount: 500, status: 'Verified' }, { user: T, name: 'Test', amount: 500, status: 'Unpaid' }] }),
    doc({ _id: 'e2', title: 'Groceries', category: 'Food', groupId: G, groupName: 'Hostel', paidBy: T, isFullySettled: false, date: new Date(),
      splits: [{ user: T, name: 'Test', amount: 750, status: 'Verified' }, { user: A, name: 'Abdullah', amount: 750, status: 'Unpaid' }] }),
  ];
  // payer shares are recorded at expense creation (existing behavior)
  personal.push({ userId: A, splitExpenseId: 'e1', amount: 500, title: 'Dinner (My Share)' },
                { userId: T, splitExpenseId: 'e2', amount: 750, title: 'Groceries (My Share)' });
}
const match = (e, q) => q.$or.some((c) => String(e.paidBy) === String(c.paidBy) && e.splits.some((s) => String(s.user) === String(c['splits.user']))) && (!q.groupId || String(e.groupId) === String(q.groupId));
SplitExpense.find = async (q) => expenses.filter((e) => match(e, q));
SplitExpense.findById = async (id) => expenses.find((e) => e._id === String(id));
Settlement.findOne = async (q) => settlements.find((s) => String(s.fromUser) === String(q.fromUser) && String(s.toUser) === String(q.toUser) && s.status === q.status && (!q.groupId || String(s.groupId) === String(q.groupId)));
Settlement.create = async (d) => { const s = doc({ ...d, _id: 's' + (++n) }); settlements.push(s); return s; };
Settlement.findById = async (id) => settlements.find((s) => s._id === String(id));
Expense.findOne = async (q) => personal.find((p) => String(p.userId) === String(q.userId) && String(p.splitExpenseId) === String(q.splitExpenseId));
Expense.create = async (d) => { personal.push(d); return d; };
Notification.create = async () => ({});
User.findById = async (id) => ({ _id: id, name: id === A ? 'Abdullah' : 'Test' });
Group.findById = async () => ({ name: 'Hostel' });

const call = async (fn, user, body, params = {}) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; await fn({ user, body, params }, res); return res; };
const uA = { _id: A, name: 'Abdullah' }, uT = { _id: T, name: 'Test' };
const total = (id) => personal.filter((p) => p.userId === id).reduce((s, p) => s + p.amount, 0);
const statuses = () => expenses.flatMap((e) => e.splits.map((s) => `${e._id}:${s.name}:${s.status}`)).join(' ');

reset();
let r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 300, method: 'Easypaisa', transactionId: 'EP1' });
assert.equal(r.code, 409); assert.equal(r.body.currentNet, 250); assert.equal(settlements.length, 0);
r = await call(createSettlement, uT, { toUserId: A, groupId: G, amount: 250, transactionId: 'x' }); assert.equal(r.code, 409);
r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 250 }); assert.equal(r.code, 400);
r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 250, method: 'Easypaisa', transactionId: 'EP1' });
assert.equal(r.code, 201); assert.equal(r.body.settlement.amount, 250); assert.equal(r.body.settlement.coveredExpenses.length, 2);
r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 250, transactionId: 'EP2' }); assert.equal(r.code, 409);
const sid = settlements[0]._id;
r = await call(verifySettlement, uA, { action: 'APPROVE' }, { settlementId: sid }); assert.equal(r.code, 403);
r = await call(verifySettlement, uT, { foo: 1 }, { settlementId: sid }); assert.equal(r.code, 400);
r = await call(verifySettlement, uT, { approve: true }, { settlementId: sid }); assert.equal(r.code, 200);
assert.ok(expenses.every((e) => e.splits.every((s) => s.status === 'Verified') && e.isFullySettled), statuses());
assert.equal(total(A), 1250); assert.equal(total(T), 1250); assert.equal(personal.length, 4);
r = await call(verifySettlement, uT, { action: 'APPROVE' }, { settlementId: sid }); assert.equal(personal.length, 4);
reset(); await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 250, transactionId: 'EP9' });
r = await call(verifySettlement, uT, { action: 'REJECT', reason: 'not received' }, { settlementId: settlements[0]._id });
assert.equal(r.body.status, 'Rejected'); assert.equal(personal.length, 2);
console.log('PASS: net 250, approve clears all four splits, A=1250, T=1250, idempotent, reject reverts');

// Known bug check: a Rejected settlement must NOT be approvable afterwards (should be 409).
r = await call(verifySettlement, uT, { action: 'APPROVE' }, { settlementId: settlements[0]._id });
if (r.code === 409) console.log('PASS: approving a rejected settlement is blocked');
else { console.log(`FAIL (known bug): approving a REJECTED settlement returned HTTP ${r.code} and marked splits Verified`); process.exitCode = 1; }
