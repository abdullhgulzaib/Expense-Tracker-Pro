// Run from Expense-Tracker-Pro/backend/: node test-split-validation.mjs
// Tests the REAL createSplitExpense controller against in-memory fakes (no MongoDB required).
import assert from 'assert';
import { Group, SplitExpense, Expense, User, Notification } from './models.js';
import { createSplitExpense } from './controllers/splitVaultController.js';

const PAYER = '650000000000000000000001';
const ABDULLAH = '650000000000000000000002';
const RANA = '650000000000000000000003';
const REHMAN = '650000000000000000000004';
const G = '650000000000000000000010';

let createdExpenses = [];
let personalExpenses = [];
let seq = 0;

function reset() {
  createdExpenses = [];
  personalExpenses = [];
  seq = 0;
}

Group.findById = async () => ({ _id: G, name: 'Kharcha Pani' });
SplitExpense.create = async (d) => {
  const saved = { ...d, _id: `split_${++seq}` };
  createdExpenses.push(saved);
  return saved;
};
Expense.create = async (d) => {
  personalExpenses.push(d);
  return d;
};
Notification.create = async () => ({ _id: 'notif_1' });
User.findById = () => ({
  select: () => ({
    lean: async () => ({ fcmTokens: [], pushNotificationsEnabled: false }),
  }),
});

const call = async (body) => {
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
  await createSplitExpense({ user: { _id: PAYER, name: 'Gulu' }, body }, res);
  return res;
};

// 1. Single debtor in Custom with auto total (no totalAmount)
reset();
let r = await call({
  title: 'Chai',
  splitType: 'Custom',
  groupId: G,
  participants: [{ userId: ABDULLAH, name: 'Abdullah', amount: 70 }],
});
assert.equal(r.code, 201);
assert.equal(r.body.totalAmount, 70);
assert.equal(r.body.splits.length, 1);
assert.equal(personalExpenses.length, 0); // payer has no share

// 2. Two debtors in Custom with auto total (totalAmount = 0)
reset();
r = await call({
  title: 'Biryani',
  totalAmount: 0,
  splitType: 'Custom',
  groupId: G,
  participants: [
    { userId: RANA, name: 'Rana', amount: 190 },
    { userId: REHMAN, name: 'Rehman', amount: 150 },
  ],
});
assert.equal(r.code, 201);
assert.equal(r.body.totalAmount, 340);
assert.equal(r.body.splits.length, 2);

// 3. Paisa precision in Custom (33.33 + 66.67 = 100.00)
reset();
r = await call({
  title: 'Snacks',
  totalAmount: 100,
  splitType: 'Custom',
  groupId: G,
  participants: [
    { userId: RANA, name: 'Rana', amount: 33.33 },
    { userId: REHMAN, name: 'Rehman', amount: 66.67 },
  ],
});
assert.equal(r.code, 201);
assert.equal(r.body.totalAmount, 100);

// 4. Mismatched sum -> 400
reset();
r = await call({
  title: 'Dinner',
  totalAmount: 500,
  splitType: 'Custom',
  groupId: G,
  participants: [
    { userId: RANA, name: 'Rana', amount: 190 },
    { userId: REHMAN, name: 'Rehman', amount: 150 },
  ],
});
assert.equal(r.code, 400);
assert.equal(r.body.error, 'Shares must add up to the total.');
assert.equal(createdExpenses.length, 0);

// 5. Zero amount on a non-payer participant -> 400 naming the participant
reset();
r = await call({
  title: 'Milk',
  splitType: 'Custom',
  groupId: G,
  participants: [
    { userId: RANA, name: 'Rana', amount: 100 },
    { userId: REHMAN, name: 'Rehman', amount: 0 },
  ],
});
assert.equal(r.code, 400);
assert.ok(r.body.error.includes('Rehman'), `Expected Rehman in error, got: ${r.body.error}`);
assert.equal(createdExpenses.length, 0);

// 6. Payer-only -> 400
reset();
r = await call({
  title: 'Solo Lunch',
  totalAmount: 200,
  splitType: 'Equal',
  groupId: G,
  participants: [{ userId: PAYER, name: 'Gulu (You)', isCurrentUser: true, amount: 200 }],
});
assert.equal(r.code, 400);
assert.equal(r.body.error, 'At least one other member must owe a share.');
assert.equal(createdExpenses.length, 0);

console.log('PASS: all 6 split validation scenarios passed');
