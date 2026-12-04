# Contracts between backend and frontend

Created after the case reveal by the backend and frontend owners together:

- `openapi.yaml`: the endpoints, request and response shapes.
- `examples/success.json` and `examples/error.json`: real-looking responses the frontend builds against before the
  backend endpoint exists.

A change to the contract is a `DECISION` on its issue, agreed by both owners, then one PR that changes the contract,
the examples and both sides together.
