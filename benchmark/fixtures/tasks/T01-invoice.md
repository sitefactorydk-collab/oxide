# T01 — Extract invoice fields

Read `data/invoice.txt`. Write `out/T01.json` with exactly these keys:

- `invoice_number` (string)
- `total` (number, the amount to pay including VAT)
- `currency` (string, ISO code such as "USD")
- `due_date` (string, `YYYY-MM-DD`; work it out from the issue date and the payment terms)

Example of the shape (not the answer): `{"invoice_number": "X-1", "total": 10.5, "currency": "USD", "due_date": "2020-01-31"}`
