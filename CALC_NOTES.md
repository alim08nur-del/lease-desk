# Lease Desk: calculation notes

Lessee accounting under IFRS 16 at commencement, plus the schedule that follows. Pure functions live in `calc/`; the page and the action registry only call them.

## Conventions

- Rate per period `r`: nominal = annual / m; effective = (1 + annual)^(1/m) - 1, where m = payments per year (1, 2, 4 or 12). Default is nominal.
- Arrears: payments at the end of periods 1..n. Advance: payments at the start of each period, so at t = 0..n-1.
- Money is rounded to 2 decimals (cents). The schedule works in integer cents, so rows always add up to the totals.

## Formulas

- Lease liability = present value of payments not yet paid at commencement:
  - arrears: sum over k = 1..n of P / (1 + r)^k
  - advance: sum over k = 1..n-1 of P / (1 + r)^k (the t = 0 payment is paid at commencement)
  - plus residual value guarantee RG / (1 + r)^n
- Right-of-use asset = liability + payments at or before commencement (first advance payment, prepaid) + initial direct costs - incentives received.
- Interest for a period = opening liability x r. Principal = payment - interest. Closing = opening + interest - payment.
- Each closing balance is rounded from the exact (unrounded) balance, worked backwards from 0 at the end, so interest stays within a cent of opening x r and rounding never compounds, even over 600 periods at 100%. Payments and the residual guarantee are taken in whole cents; a payment below 0.005 is rejected.
- Depreciation: straight line, asset / depreciation periods (default = number of payments), on a cumulative basis (row k = round(asset x k / D) - round(asset x (k - 1) / D)), so every row is within a cent of the others.
- Expense for a period = interest + depreciation.
- Rounding: the last liability row absorbs rounding (principal = opening balance), and the last depreciation row takes whatever is left of the asset, so both close at exactly 0.00.
- Schedule rows for advance leases: row k carries the payment made at the end of period k (which is the start of period k+1). The last row carries only the residual guarantee, if any.
- Zero rate is supported: no division by the rate anywhere.

## VAT

`calcVat` adds VAT to a net amount (`add`) or extracts it from a gross amount (`extract`, VAT = gross x rate / (1 + rate)). The rate is always an input. `vatOnSchedule` shows VAT on each payment as an information column only: recoverable VAT is not a lease payment and is not part of the lease liability.

## Worked examples (also in tests)

| Case | Inputs | Result |
|---|---|---|
| (a) | 10,000 a year, 5 payments, 5%, arrears | liability = 10,000 x (1 - 1.05^-5) / 0.05 = 43,294.77; interest 6,705.23 |
| (b) | same, advance | liability = PV of 4 payments = 35,459.51; asset = 35,459.51 + 10,000 = 45,459.51 |
| (c) | 1,000 monthly, 36 payments, 6% | nominal r = 0.5%: 32,871.02; effective r = 0.486755%: 32,948.96 |
| (d) | 500 monthly, 12 payments, 0% | liability 6,000 (arrears), 5,500 (advance) |
| (e) | 10,000 a year, 3 payments, 8%, RG 5,000, IDC 1,000, prepaid 500, incentives 2,000 | liability 25,770.97 + 3,969.16 = 29,740.13; asset 29,240.13 |

## Checks

`validateInputs` returns errors (missing or non-numeric values, payment <= 0, periods not a whole number 1..600, rate outside 0..100, payments per year not 1/2/4/12, bad timing or convention, negative extras, depreciation periods not a whole number 1..600, incentives that would make the asset negative) and warnings (0% rate, rate above 40%, term of 12 months or less, depreciation periods different from the term, small payments where the low-value exemption may apply).

## Known limits

- No lease modifications, reassessment or remeasurement.
- No variable payments, indexation or extension and purchase options beyond what you enter.
- One currency only; no foreign exchange translation.
- No lessor accounting, no impairment, no tax effects.
- This is a calculation aid, not accounting advice.
