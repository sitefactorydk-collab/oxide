# T12 — Log analysis

`data/server.log` is long (1,200 lines). Don't try to read it all at once if you don't have to.

Look only at lines with level `ERROR` (the second field). Write `out/T12.json` with exactly these keys:

- `e42_error_count`: how many `ERROR` lines have `code=E42` (integer)
- `first_e42_error`: the timestamp (first field, as written) of the earliest such line
- `last_e42_error`: the timestamp of the latest such line

Note: some `WARN` lines also mention `code=E42`. They don't count.
