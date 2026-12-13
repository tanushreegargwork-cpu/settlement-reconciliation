# Settlement reconciliation

Two files in, one table out: what the marketplace paid, what it should have paid, and which lines fail which check.

A seller on a marketplace gets two exports every month: the order sheet, which is the seller's own record of what was sold, and the payment report, which is the marketplace's record of what was paid and what was deducted. Reconciling them by hand means matching invoice numbers, adding up charges, and checking that the number that landed in the bank is the number that should have.

This does that pass and shows the failures, line by line.

## What it replaced

- Before: a spreadsheet, a VLOOKUP, and a person working out by hand which of a thousand lines did not tie.
- After: drop both files, get the count of lines that fail and exactly which check each one failed.
- On a real month's files: 10,908 order lines across four tabs against 9,516 payment rows, and 195 lines that failed 253 checks between them (selling price 89, return refund 47, invoice number 64, settlement 41, TCS 11, TDS 1). Plus 133 items that were paid but had no order line to match against.

## The checks

1. **Invoice number** on the order sheet must match the payment report. When an invoice number appears more than once, the SKU resolves it. That is not an error; one invoice can carry several pieces.
2. **Selling price** must match between the two files.
3. **Every charge** on that invoice and SKU comes from the payment report, and goes back into the order sheet with 18% tax added.
4. **TCS and TDS** must match the payment report.
5. **Selling price plus the offer amount minus the charges** must equal the bank settlement. This is the check that took the longest to get right: selling price minus charges alone does not land on the settlement, because the offer amount has to come back in. With the offer in, it ties to the paisa.
6. **Returns** go through the same matching and the same checks, but the charges are shown and not subtracted, because a return settles as a refund rather than a payment. A return line therefore reads as a large negative in a difference column. That is what a refund looks like, not a failure.
7. **The claim row** carries the protection fund from the payment report.
8. **An extra column** carries the total offer amount minus the seller's share.

Money is compared with a one-paisa tolerance, so rounding never shows up as a failure.

## Reading the output

- `paid`: matched and every check passed.
- `return`: matched, checks passed, refund line.
- `fail`: matched, and the checks in the last column did not pass.
- `unsettled`: the order line has no payment line at all.
- `paid, no order line`: money in the payment report with nothing to match it against.

If a large block comes back `unsettled`, check the two files cover the same period before chasing anything. The first version of this reported 7,886 unsettled lines on files that were fine: the order sheet ran August to November and the payment report covered one settlement run paid between 5 and 30 October. Once the periods were lined up, most of those lines were simply not due yet.

## Run it

Open `index.html` in a browser. No build, no server, no dependencies. `reconcile.js` holds the logic and runs in node too, which is how the sample files are tested:

```
node -e 'const R=require("./reconcile.js"),fs=require("fs");
const r=R.reconcile(R.parseCSV(fs.readFileSync("sample/order-sheet.csv","utf8")),
                    R.parseCSV(fs.readFileSync("sample/payment-report.csv","utf8")));
console.log(r.summary)'
```

Sample files in `sample/` are made up: a clean sale, a sale with an offer, one that fails the settlement check, a duplicate invoice resolved by SKU, a return, an unsettled line and a payment with no order line.

## What is not in this repo

No real order data. No real SKUs, prices, seller ids or settlement amounts: the sample files are invented to exercise each status. Charge columns are read from any payment column whose name starts with `charge`, so a report with different charge heads works without a code change.

## Credit

Built with AI assistants at the owner's direction. The rules came from the person who does the reconciliation: which columns match, that the SKU resolves a duplicate invoice, that the offer amount has to come back in, and that a return must not have its charges subtracted.
