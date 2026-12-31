---
id: packages
entry: dev
title: Which code do the parts share?
after: dev-contracts
table: packages
---

Four packages hold what more than one part needs. Only the SDK knows the link and checks a route as
Core does; everything that opens a hand uses it. This table is read from each `package.json`.
