# Knock-Off Generator (Next.js)

Upload the raw sheet (sales invoices, credit notes, payments, many customers) -> get the knock-off Excel
in the Sheet2 layout. Unadjusted balances can be saved in the app and is used as opening balance next time.

## Run
```
npm install
npm run dev        # http://localhost:3000
# production: npm run build && npm start
npm test           # engine vs Sheet2 of sample/papa_knockoff_files.xlsx + carry-forward test
```
Saved data lives in `./data` (state.json, batches/*.xlsx). Set `DATA_DIR=/path` to use another folder
(use a persistent disk if you deploy; serverless hosts with ephemeral disks will lose it).

## Opening Balance rows (Document Type "Opening Balance", FOR SORTING 0)
- Amount in Debit Amount = party owes (knocked off FIRST, before any other debit);
  amount in Credit Amount = advance/credit balance (applied FIRST, before other credits).
- A party can have one Opening Balance row per start month (e.g. Apr, Jun, Aug). Only the EARLIEST month is used;
  later ones are restatements of balances whose transactions are already in the file.
- If a party has a transaction dated before its earliest Opening Balance row (it existed earlier with a zero opening
  and no row was issued), all its Opening Balance rows are ignored -> opening = zero. (Otherwise the earlier
  transactions would be counted twice.)
- Parties already in the saved data use their saved carry-forward as opening; Opening Balance rows in later uploads are ignored for them.
- Zero opening balances do nothing. Parties without a row start from zero.
- Rows whose amount is in the opposite column from what FOR SORTING implies (e.g. sort 3 with a Debit Amount) are
  treated by their amount and listed in the warnings.
- Verified on sample/mp_test.xlsx: for all 1,031 parties, (earliest OB + all transactions) equals (latest OB + later transactions).

## Clearing data (development)
"Clear all saved data (reset)" button on the page (POST /api/clear) deletes the whole `data/` folder:
carry-forward, saved batches, their Excel files and undo snapshots. Asks for confirmation first.

## Workflow
1. Upload month's .xlsx -> **Generate (preview)**: nothing is saved. Download Excel any time.
2. Happy with it -> **Save unadjusted balances to application**. Remaining unadjusted debits and unadjusted credits are stored per customer.
3. Next month: upload the new file; saved opening balance is merged in automatically and knocked off first-by-overdue-date.
4. **Undo last saved batch** reverts the latest save. Every saved batch's Excel can be re-downloaded.

## Rules (src/lib/knockoff.ts), per Customer Account No.
- Items = saved opening balance + new rows.
- FOR SORTING = 1 -> debit, sorted by Overdue date. FOR SORTING 2,3,4.. -> credit, sorted by number then Overdue date.
  Ties: opening items first, then input order.
- Credits applied to debits in that order; a credit bigger than the debit balance spills to the next debit.
  Credit Amount shown on the first row where a credit is used; Knock off Amt = piece used.
- Debit not fully covered -> extra row with its balance marked "Unadjusted Debit" (column right after Debit Amount).
  Credit left after all debits are adjusted -> row marked "Unadjusted Credit" (column right after Credit Amount). Both are saved as next opening balance.
- Posting Date (debit/credit) = "Date" column of raw data.
- Extra last column "Source": "Opening B/F" (from saved balance) or "Current" (this upload).
- Duplicate protection: lines already processed in a saved batch (same customer, doc no, type, product, sort, amounts)
  are skipped with a warning, and the exact same file can't be saved twice.

Output workbook: "Knock Off" sheet + "Summary" sheet (opening, totals, knocked off, unadjusted debit, unadjusted credit per party).
sample/month2_sample.xlsx is a test second-month upload (1 payment, 1 invoice, 1 repeated line).
sample/mp_test.xlsx is the Apr-Sep file with Opening Balance rows (14k rows, ~1,000 parties).
Note: the page previews the first 500 output rows (use the party filter); the downloaded Excel has all rows.
