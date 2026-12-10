Apply these rules only if Part B of docs/master-prompt.md lists `money` under Optional rules.

# Money and GST

- Store money as integer paise. Never use floats for money.
- All tax, discount, service charge, and round-off math lives in one shared money utility with heavy unit tests.
