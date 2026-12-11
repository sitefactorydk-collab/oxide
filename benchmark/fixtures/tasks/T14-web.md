# T14 — Read a web page

Fetch https://www.rfc-editor.org/rfc/rfc2324.txt with the web fetch tool (or search for it if fetching fails). It's RFC 2324.

Write `out/T14.json` with exactly these keys:

- `status_code`: the HTTP error code the RFC defines for a teapot (integer)
- `reason_phrase`: that code's reason phrase, as written in the RFC (string)
- `rfc_year`: the year the RFC was published (integer)

If you have no web tools at all, write `out/T14.skip` with one line saying so.
