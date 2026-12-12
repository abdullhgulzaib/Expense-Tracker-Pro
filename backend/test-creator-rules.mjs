// Run from Expense-Tracker-Pro/backend/: node test-creator-rules.mjs
// Tests REAL deleteSplitExpense, delExpense, and updateExpense controllers with in-memory fakes.
import assert from 'assert';
import { SplitExpense, Expense, Notification } from './models.js';
import { deleteSplitExpense } from './controllers/splitVaultController.js';
import { delExpense, updateExpense, createExpense } from './controllers/expenseController.js';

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

// 4. createExpense strips client temp id / syncStatus so Mongoose never throws BSON CastError
let createdPayload = null;
Expense.create = async (doc) => {
  createdPayload = doc;
  return { _id: '650000000000000000000099', ...doc };
};
r = await call(createExpense, uCreator, {}, {
  id: 'exp_1797113195596',
  title: 'test',
  amount: 200,
  category: 'Food',
  date: '2026-12-13T00:00:00.000Z',
  paymentMethod: 'Cash',
  syncStatus: 'pending',
});
assert.equal(r.code, 201);
assert.equal(createdPayload.id, undefined);
assert.equal(createdPayload._id, undefined);
assert.equal(createdPayload.syncStatus, undefined);

// 5. Invalid/temp ObjectId on delExpense returns 404 (not 500 CastError)
r = await call(delExpense, uCreator, { id: 'exp_1797113195596' });
assert.equal(r.code, 404);

// 6. Personal expenses (including group-share entries) can be updated and deleted by their owner -> 200
const P_SHARE = '650000000000000000000011';
const P_PLAIN = '650000000000000000000012';
personalStore = [
  { _id: P_SHARE, userId: CREATOR, title: 'Dinner (My Share)', amount: 500, splitExpenseId: 'sp1' },
  { _id: P_PLAIN, userId: CREATOR, title: 'Tea', amount: 80, splitExpenseId: null },
];
r = await call(updateExpense, uCreator, { id: P_SHARE }, { id: P_SHARE, amount: 450 });
assert.equal(r.code, 200);
assert.equal(r.body.amount, 450);

r = await call(delExpense, uCreator, { id: P_SHARE });
assert.equal(r.code, 200);
assert.equal(personalStore.length, 1);

r = await call(delExpense, uCreator, { id: P_PLAIN });
assert.equal(r.code, 200);
assert.equal(personalStore.length, 0);

console.log('PASS: all creator-only and personal-expense controller tests passed');
