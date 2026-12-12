// Run from Expense-Tracker-Pro/backend/: node test-partial-settlement.mjs
// Tests REAL computePairwiseNetSettlements, createSettlement, verifySettlement, and submitPaymentProof
// against in-memory fakes (no MongoDB required).
import assert from 'assert';
import { Group, SplitExpense, Expense, User, Notification, Settlement } from './models.js';
import {
  computePairwiseNetSettlements,
  createSettlement,
  verifySettlement,
  submitPaymentProof,
} from './controllers/splitVaultController.js';

const A = '650000000000000000000001'; // Rehman / Abdullah (debtor)
const T = '650000000000000000000002'; // Gulu / Test (creditor)
const G = '650000000000000000000010';

const uA = { _id: A, name: 'Rehman' };
const uT = { _id: T, name: 'Gulu' };

let expenses = [];
let settlements = [];
let personal = [];
let seq = 0;

const doc = (o) => ({ ...o, save: async () => {} });

const matchQuery = (e, q) =>
  q.$or.some(
    (c) =>
      String(e.paidBy) === String(c.paidBy) &&
      e.splits.some((s) => String(s.user) === String(c['splits.user']))
  ) && (!q.groupId || String(e.groupId) === String(q.groupId));

SplitExpense.find = async (q) => expenses.filter((e) => matchQuery(e, q));
SplitExpense.findById = async (id) => expenses.find((e) => e._id === String(id)) || null;
Settlement.findOne = async (q) =>
  settlements.find(
    (s) =>
      String(s.fromUser) === String(q.fromUser) &&
      String(s.toUser) === String(q.toUser) &&
      s.status === q.status &&
      (!q.groupId || String(s.groupId) === String(q.groupId))
  ) || null;
Settlement.create = async (d) => {
  const s = doc({ ...d, _id: `st_${++seq}` });
  settlements.push(s);
  return s;
};
Settlement.findById = async (id) => settlements.find((s) => s._id === String(id)) || null;
Expense.findOne = async (q) =>
  personal.find(
    (p) => String(p.userId) === String(q.userId) && String(p.splitExpenseId) === String(q.splitExpenseId)
  ) || null;
Expense.create = async (d) => {
  personal.push(d);
  return d;
};
Notification.create = async () => ({ _id: 'n1' });
User.findById = (id) => {
  const obj = { _id: id, name: String(id) === A ? 'Rehman' : 'Gulu' };
  return Object.assign(Promise.resolve(obj), {
    select: () => ({ lean: async () => ({ fcmTokens: [], pushNotificationsEnabled: false }) }),
  });
};
Group.findById = async () => ({ _id: G, name: 'Hostel' });

const call = async (fn, user, body = {}, params = {}) => {
  const res = {
    code: 200,
    body: null,
    status(c) {
      this.code = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
  await fn({ user, body, params }, res);
  return res;
};

const totalFor = (uid) =>
  personal.filter((p) => String(p.userId) === String(uid)).reduce((s, p) => s + p.amount, 0);

// === Scenario 1: Forward debt 2000 (1200 oldest + 800 newer): pay 1000 -> approve -> pay 1000 -> approve ===
seq = 0;
settlements = [];
personal = [];
expenses = [
  doc({
    _id: 'e_old',
    title: 'Ration',
    category: 'Groceries',
    groupId: G,
    groupName: 'Hostel',
    paidBy: T,
    paidByName: 'Gulu',
    date: new Date('2026-12-01'),
    isFullySettled: false,
    splits: [
      { user: T, name: 'Gulu', amount: 1200, paidAmount: 1200, status: 'Verified' },
      { user: A, name: 'Rehman', amount: 1200, paidAmount: 0, status: 'Unpaid' },
    ],
  }),
  doc({
    _id: 'e_new',
    title: 'Electricity',
    category: 'Utilities',
    groupId: G,
    groupName: 'Hostel',
    paidBy: T,
    paidByName: 'Gulu',
    date: new Date('2026-12-05'),
    isFullySettled: false,
    splits: [
      { user: T, name: 'Gulu', amount: 800, paidAmount: 800, status: 'Verified' },
      { user: A, name: 'Rehman', amount: 800, paidAmount: 0, status: 'Unpaid' },
    ],
  }),
];

let r = await call(createSettlement, uA, {
  toUserId: T,
  groupId: G,
  amount: 1000,
  method: 'Easypaisa',
  transactionId: 'TID1000',
});
assert.equal(r.code, 201);
assert.equal(r.body.settlement.isPartial, true);
assert.equal(r.body.settlement.remainingAfter, 1000);
assert.equal(r.body.settlement.coveredExpenses.length, 1);
assert.equal(r.body.settlement.coveredExpenses[0].expenseId, 'e_old');
assert.equal(r.body.settlement.coveredExpenses[0].allocatedAmount, 1000);
assert.equal(expenses[0].splits[1].status, 'UnderReview');
assert.equal(expenses[1].splits[1].status, 'Unpaid'); // newer expense untouched

// Second pending settlement while first is UnderReview -> 409
r = await call(createSettlement, uA, {
  toUserId: T,
  groupId: G,
  amount: 500,
  method: 'Easypaisa',
  transactionId: 'TIDDUP',
});
assert.equal(r.code, 409);

// Creditor approves first 1000
r = await call(verifySettlement, uT, { action: 'APPROVE' }, { settlementId: settlements[0]._id });
assert.equal(r.code, 200);
assert.equal(r.body.remainingAfter, 1000);
assert.equal(expenses[0].splits[1].paidAmount, 1000);
assert.equal(expenses[0].splits[1].status, 'PartiallyPaid');
assert.equal(expenses[0].isFullySettled, false);
assert.equal(personal.length, 0); // no personal share created for PartiallyPaid split

// Per-split proof blocked once paidAmount > 0 -> 409
r = await call(
  submitPaymentProof,
  uA,
  { method: 'Easypaisa', transactionId: 'SINGLE1' },
  { expenseId: 'e_old', splitUserId: A }
);
assert.equal(r.code, 409);
assert.equal(r.body.error, 'Use Settle Balance for partial payments.');

// Check computePairwiseNetSettlements reflects paidSoFar, originalAmount, remaining
let nets = computePairwiseNetSettlements(expenses, [], settlements);
assert.equal(nets.length, 1);
assert.equal(nets[0].amount, 1000);
assert.equal(nets[0].originalAmount, 2000);
assert.equal(nets[0].paidSoFar, 1000);
assert.equal(nets[0].breakdown[0].remaining, 200);
assert.equal(nets[0].breakdown[1].remaining, 800);

// Pay remaining 1000 -> approve -> both Verified, net 0, personal shares created once
r = await call(createSettlement, uA, {
  toUserId: T,
  groupId: G,
  amount: 1000,
  method: 'JazzCash',
  transactionId: 'TID2000',
});
assert.equal(r.code, 201);
assert.equal(r.body.settlement.isPartial, false);
assert.equal(r.body.settlement.remainingAfter, 0);

r = await call(verifySettlement, uT, { action: 'APPROVE' }, { settlementId: settlements[1]._id });
assert.equal(r.code, 200);
assert.equal(r.body.remainingAfter, 0);
assert.equal(expenses[0].splits[1].status, 'Verified');
assert.equal(expenses[1].splits[1].status, 'Verified');
assert.ok(expenses.every((e) => e.isFullySettled));
assert.equal(personal.length, 2);
assert.equal(totalFor(A), 2000);

// Re-approving is idempotent (no duplicate personal entries)
r = await call(verifySettlement, uT, { action: 'APPROVE' }, { settlementId: settlements[1]._id });
assert.equal(r.code, 200);
assert.equal(personal.length, 2);

nets = computePairwiseNetSettlements(expenses, [], settlements);
assert.equal(nets.length, 0);

// === Scenario 2: Validation (2500 on net 2000 -> 409, 0 -> 400, 0.50 paisa ok) ===
seq = 0;
settlements = [];
personal = [];
expenses = [
  doc({
    _id: 'e_v1',
    title: 'Rent',
    category: 'Housing',
    groupId: G,
    groupName: 'Hostel',
    paidBy: T,
    date: new Date('2026-12-01'),
    isFullySettled: false,
    splits: [
      { user: T, name: 'Gulu', amount: 2000, paidAmount: 2000, status: 'Verified' },
      { user: A, name: 'Rehman', amount: 2000, paidAmount: 0, status: 'Unpaid' },
    ],
  }),
];

r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 2500, transactionId: 'OVER' });
assert.equal(r.code, 409);
assert.equal(r.body.currentNet, 2000);

r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 0, transactionId: 'ZERO' });
assert.equal(r.code, 400);

r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 0.5, transactionId: 'HALF' });
assert.equal(r.code, 201);
assert.equal(r.body.settlement.amount, 0.5);
assert.equal(r.body.settlement.remainingAfter, 1999.5);

// === Scenario 3: Reject restores previousStatus (PartiallyPaid / Unpaid) and creates nothing ===
r = await call(verifySettlement, uT, { action: 'REJECT', reason: 'Wrong TID' }, { settlementId: settlements[0]._id });
assert.equal(r.code, 200);
assert.equal(r.body.status, 'Rejected');
assert.equal(expenses[0].splits[1].status, 'Unpaid');
assert.equal(expenses[0].splits[1].paidAmount, 0);
assert.equal(personal.length, 0);

// Approving a rejected settlement -> 409
r = await call(verifySettlement, uT, { action: 'APPROVE' }, { settlementId: settlements[0]._id });
assert.equal(r.code, 409);

// === Scenario 4: A pays 1000 (A=500), T pays 1500 (T=750) -> net 250; pay 100 -> net 150; pay 150 -> net 0 ===
seq = 0;
settlements = [];
personal = [
  { userId: A, splitExpenseId: 's4_e1', amount: 500, title: 'Dinner (My Share)' },
  { userId: T, splitExpenseId: 's4_e2', amount: 750, title: 'Groceries (My Share)' },
];
expenses = [
  doc({
    _id: 's4_e1',
    title: 'Dinner',
    category: 'Food',
    groupId: G,
    groupName: 'Hostel',
    paidBy: A,
    date: new Date('2026-12-01'),
    isFullySettled: false,
    splits: [
      { user: A, name: 'Rehman', amount: 500, paidAmount: 500, status: 'Verified' },
      { user: T, name: 'Gulu', amount: 500, paidAmount: 0, status: 'Unpaid' },
    ],
  }),
  doc({
    _id: 's4_e2',
    title: 'Groceries',
    category: 'Food',
    groupId: G,
    groupName: 'Hostel',
    paidBy: T,
    date: new Date('2026-12-02'),
    isFullySettled: false,
    splits: [
      { user: T, name: 'Gulu', amount: 750, paidAmount: 750, status: 'Verified' },
      { user: A, name: 'Rehman', amount: 750, paidAmount: 0, status: 'Unpaid' },
    ],
  }),
];

r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 100, transactionId: 'P100' });
assert.equal(r.code, 201);
assert.equal(r.body.settlement.remainingAfter, 150);
r = await call(verifySettlement, uT, { action: 'APPROVE' }, { settlementId: settlements[0]._id });
assert.equal(r.code, 200);
assert.equal(r.body.remainingAfter, 150);
assert.equal(expenses[1].splits[1].status, 'PartiallyPaid');
assert.equal(expenses[1].splits[1].paidAmount, 100);
assert.equal(personal.length, 2); // still only original payer shares

r = await call(createSettlement, uA, { toUserId: T, groupId: G, amount: 150, transactionId: 'P150' });
assert.equal(r.code, 201);
assert.equal(r.body.settlement.isPartial, false);
assert.equal(r.body.settlement.remainingAfter, 0);
r = await call(verifySettlement, uT, { action: 'APPROVE' }, { settlementId: settlements[1]._id });
assert.equal(r.code, 200);
assert.equal(r.body.remainingAfter, 0);
assert.ok(expenses.every((e) => e.splits.every((s) => s.status === 'Verified') && e.isFullySettled));
assert.equal(totalFor(A), 1250);
assert.equal(totalFor(T), 1250);
assert.equal(personal.length, 4);

console.log('PASS: all partial settlement backend scenarios passed');
