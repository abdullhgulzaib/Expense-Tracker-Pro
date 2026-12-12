# Expense Tracker Pro — Backend API

## Setup

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment** — Copy `.env.example` to `.env` and fill in:
   ```bash
   cp .env.example .env
   ```
   - `MONGO_URI` — MongoDB Atlas connection string
   - `PORT` — Backend port (default: 5000)
   - `CLIENT_URL` — Frontend URL (for CORS)

3. **Run**
   ```bash
   npm run dev      # Development (with nodemon)
   npm start        # Production
   ```

---

## API Routes

### Health Check
- `GET /health` — Backend status

### Expense CRUD (6 routes)
- `POST /expenses` — Create expense
- `GET /expenses` — List all (sorted by date, newest first)
- `GET /expenses/search?search=<query>` — Search by title or category (case-insensitive)
- `GET /expenses/:id` — Get single expense
- `PUT /expenses/:id` — Update expense
- `DELETE /expenses/:id` — Delete expense

### Analytics (3 routes)
- `GET /analytics/summary` — Total, highest, average, count
- `GET /analytics/by-category` — Sum + count per category
- `GET /analytics/monthly-trend` — Last 6 months grouped by month

---

## Expense Schema

```json
{
  "_id": "ObjectId",
  "title": "String (required)",
  "amount": "Number (required, min: 0)",
  "category": "String (enum: Food, Shopping, Travel, Bills, Health, Education, ...)",
  "date": "Date (required)",
  "paymentMethod": "String (enum: Card, Cash, Bank Transfer, Auto-debit, ...)",
  "notes": "String (optional)",
  "status": "String (enum: Completed, Pending)",
  "userId": "ObjectId (nullable, for Phase 2 auth)",
  "createdAt": "Date",
  "updatedAt": "Date"
}
```

---

## SplitVault & Partial Settlement Schema

### Split Expense Share Sub-Document (`SplitExpenseSchema.splits[]`)
- `amount` (`Number`): Original share owed by the participant.
- `paidAmount` (`Number`, default `0`): Cumulative verified amount paid toward this share. Remaining share = `amount - paidAmount`.
- `status` (`String`): Enum `'Unpaid' | 'PartiallyPaid' | 'UnderReview' | 'Verified' | 'Settled' | 'Paid'`.

### Settlement Document (`SettlementSchema`)
- `fromUser`, `toUser`, `groupId`, `amount`, `status` (`'UnderReview' | 'Verified' | 'Rejected'`).
- `isPartial` (`Boolean`, default `false`): True when the submitted payment is less than the debtor's current net balance.
- `remainingAfter` (`Number`, default `0`): Net balance left between the pair after the settlement (recomputed on approval).
- `coveredExpenses[]`: Each allocated entry records `expenseId`, `splitUserId`, `direction` (`'forward' | 'reverse'`), `title`, `amount`, `allocatedAmount` (`Number`), and `previousStatus` (`String`) so rejections restore prior split state without losing `paidAmount`.

### Pairwise Net Summary (`GET /api/splitvault/summary`)
Each item in `netSettlements` uses remaining amounts (`amount - paidAmount`) for non-Verified splits and exposes:
- `amount`: Current remaining net balance owed.
- `originalAmount`: Sum of original amounts across open forward splits.
- `paidSoFar`: Sum of `paidAmount` across open forward splits.
- `pendingSettlementAmount`: Amount currently awaiting creditor verification (if any).
- `breakdown[]`: Includes `amount`, `paidAmount`, and `remaining` per open split.

---

## SplitVault Validation & Error Behaviour

| Endpoint | Status | Condition / Message |
|---|---|---|
| `POST /api/splitvault/expenses` | `400` | Fewer than 1 non-payer participant (`"At least one other member must owe a share."`). |
| `POST /api/splitvault/expenses` | `400` | Any non-payer participant has amount `<= 0` (names the participant). |
| `POST /api/splitvault/expenses` | `400` | Sum of shares differs from `totalAmount` by more than `Rs 0.02` in integer paisa (`"Shares must add up to the total."`). Note: for `splitType === 'Custom'` with missing or `0` `totalAmount`, the server automatically computes `totalAmount` as the integer-paisa sum of participant amounts. |
| `DELETE /api/splitvault/expenses/:id` | `403` | Caller is not `paidBy` (creator-only deletion). |
| `DELETE /api/splitvault/expenses/:id` | `409` | Any non-payer share has status `Verified`, `UnderReview`, or `PartiallyPaid`, or `paidAmount > 0` (`"This expense already has payments and cannot be deleted."`). |
| `PUT` / `DELETE /api/expenses/:id` | `403` | Personal expense has a `splitExpenseId` (`"This entry belongs to a group expense and is managed in SplitVault."`). |
| `POST /api/splitvault/expenses/:id/splits/:userId/proof` | `409` | Split already has `paidAmount > 0` or status `PartiallyPaid` (`"Use Settle Balance for partial payments."`). |
| `POST /api/splitvault/settlements` | `400` | Submitted amount is not a valid number or `<= 0`. |
| `POST /api/splitvault/settlements` | `409` | Submitted amount exceeds the current net balance (`{ error: "Balance changed", currentNet }`), or a pending settlement already exists for the pair in scope. |
| `POST /api/splitvault/settlements/:id/verify` | `403` | Caller is not the settlement creditor (`toUser`). |
| `POST /api/splitvault/settlements/:id/verify` | `409` | Attempting to approve an already `Rejected` settlement. |

Approval notes:
- Partial payments allocate across the debtor's open forward splits oldest-first; each allocated split updates to `Verified` when remaining `<= 0.004`, otherwise `PartiallyPaid`.
- When the pair's recomputed net reaches `0` (within `0.005`), remaining open forward and reverse splits between the pair are marked `Verified`.
- Personal `(My Share)` expense entries are created idempotently (keyed on `userId + splitExpenseId`) only when a split transitions to `Verified`, never for `PartiallyPaid` shares or cash transfer totals.
- Rejecting a settlement restores each allocated forward split to `previousStatus` without altering `paidAmount`.

---

## Error Handling

- All endpoints return `{ error: "message" }` on failure (HTTP 500)
- Each controller function has its own try/catch
- No centralized error middleware — matches Postman-tested patterns

---

## Architecture

- **ES Modules** — `import`/`export`, no `require()`
- **Schema/Model split** — `schema.js` (definitions) + `models.js` (compilation)
- **Inline routes** — All routes declared in `server.js`, no `routes/` folder
- **Mongoose ODM** — MongoDB Atlas with aggregation pipelines for analytics

---

## Deployment (Render)

1. Connect GitHub repo to Render
2. Set **Root Directory** to `backend`
3. Build command: `npm install`
4. Start command: `node server.js`
5. Set env vars: `MONGO_URI`, `PORT`, `CLIENT_URL` (Vercel URL)

---

## Testing

Run syntax verification and all controller unit tests (in-memory fakes, no live database required):

```bash
cd backend
node --check server.js
node --check schema.js
node --check controllers/splitVaultController.js
node --check controllers/expenseController.js
node test-settlement-controller.mjs
node test-partial-settlement.mjs
node test-split-validation.mjs
node test-creator-rules.mjs
```
