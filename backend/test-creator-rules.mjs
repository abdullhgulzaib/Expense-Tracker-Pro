// Run from Expense-Tracker-Pro/backend/: node test-creator-rules.mjs
// Tests REAL deleteSplitExpense, delExpense, and updateExpense controllers with in-memory fakes.
import assert from 'assert';
import { SplitExpense, Expense, Notification } from './models.js';
import { deleteSplitExpense } from './controllers/splitVaultController.js';
import { delExpense, updateExpense } from './controllers/expenseController.js';

const CREATOR = '650000000000000000000001';
const OTHER = '650000000000000000000002';

let splitStore = [];
let personalStore = [];

const queryOf = (val) => ({ lean: async () => val });

SplitExpense.findById = async (id) => splitStore.find((e) => e._id === String(id)) || null;
SplitExpense.findByIdAndDelete = async (id) => {
  const idx = splitStore.findIndex((e) => e._id === String(id));
  if (idx === -1) return null;
  return splitStore.splice(idx, 1)[0];
};
Expense.deleteMany = async () => ({ deletedCount: 0 });
Expense.findOne = (q) =>
  queryOf(
    personalStore.find(
      (e) => String(e._id) === String(q._id) && String(e.userId) === String(q.userId)
    ) || null
  );
Expense.findOneAndUpdate = (q, patch) => {
  const item = personalStore.find(
    (e) => String(e._id) === String(q._id) && String(e.userId) === String(q.userId)
  );
  if (item) Object.assign(item, patch);
  return queryOf(item || null);
};
Expense.findOneAndDelete = (q) => {
  const idx = personalStore.findIndex(
    (e) => String(e._id) === String(q._id) && String(e.userId) === String(q.userId)
  );
  const removed = idx === -1 ? null : personalStore.splice(idx, 1)[0];
  return queryOf(removed);
};
Notification.create = async () => ({ _id: 'n1' });

const call = async (fn, user, params = {}, body = {}) => {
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
  await fn({ user, params, body }, res);
  return res;
};

const uCreator = { _id: CREATOR, name: 'Gulu' };
const uOther = { _id: OTHER, name: 'Rehman' };

// 1. Non-creator delete -> 403
splitStore = [
  {
    _id: 'sp1',
    title: 'Dinner',
    totalAmount: 1000,
    paidBy: CREATOR,
    splits: [
      { user: CREATOR, amount: 500, status: 'Verified' },
      { user: OTHER, amount: 500, status: 'Unpaid' },
    ],
  },
];
let r = await call(deleteSplitExpense, uOther, { id: 'sp1' });
assert.equal(r.code, 403);
assert.equal(splitStore.length, 1);

// 2. Creator delete when a non-payer share is Verified / UnderReview / PartiallyPaid / paidAmount > 0 -> 409
for (const sharePatch of [
  { status: 'Verified' },
  { status: 'UnderReview' },
  { status: 'PartiallyPaid', paidAmount: 200 },
  { status: 'Unpaid', paidAmount: 50 },
]) {
  splitStore = [
    {
      _id: 'sp2',
      title: 'Electricity',
      totalAmount: 1000,
      paidBy: CREATOR,
      splits: [
        { user: CREATOR, amount: 500, status: 'Verified' },
        { user: OTHER, amount: 500, ...sharePatch },
      ],
    },
  ];
  r = await call(deleteSplitExpense, uCreator, { id: 'sp2' });
  assert.equal(r.code, 409, `Expected 409 for ${JSON.stringify(sharePatch)}, got ${r.code}`);
  assert.equal(r.body.error, 'This expense already has payments and cannot be deleted.');
  assert.equal(splitStore.length, 1);
}

// 3. Creator delete when all non-payer shares are Unpaid -> 200
splitStore = [
  {
    _id: 'sp3',
    title: 'Snacks',
    totalAmount: 600,
    paidBy: CREATOR,
    splits: [
      { user: CREATOR, amount: 300, status: 'Verified' },
      { user: OTHER, amount: 300, status: 'Unpaid', paidAmount: 0 },
    ],
  },
];
r = await call(deleteSplitExpense, uCreator, { id: 'sp3' });
assert.equal(r.code, 200);
assert.equal(splitStore.length, 0);

// 4. Personal expense with splitExpenseId: delete and update -> 403
personalStore = [
  { _id: 'p_locked', userId: CREATOR, title: 'Dinner (My Share)', amount: 500, splitExpenseId: 'sp1' },
  { _id: 'p_plain', userId: CREATOR, title: 'Tea', amount: 80, splitExpenseId: null },
];
r = await call(delExpense, uCreator, { id: 'p_locked' });
assert.equal(r.code, 403);
assert.equal(r.body.error, 'This entry belongs to a group expense and is managed in SplitVault.');
assert.equal(personalStore.length, 2);

r = await call(updateExpense, uCreator, { id: 'p_locked' }, { amount: 999 });
assert.equal(r.code, 403);
assert.equal(r.body.error, 'This entry belongs to a group expense and is managed in SplitVault.');
assert.equal(personalStore[0].amount, 500);

// 5. Ordinary personal expense without splitExpenseId: update and delete still work -> 200
r = await call(updateExpense, uCreator, { id: 'p_plain' }, { amount: 90 });
assert.equal(r.code, 200);
assert.equal(r.body.amount, 90);

r = await call(delExpense, uCreator, { id: 'p_plain' });
assert.equal(r.code, 200);
assert.equal(personalStore.length, 1);

console.log('PASS: all creator-only and locked-entry controller tests passed');
