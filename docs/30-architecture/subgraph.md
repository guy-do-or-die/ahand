# Subgraph

There is no subgraph in this repository. The earlier one, a Graph subgraph over the earlier `AHandCore`, was removed together with that Core. The app and the SDK read Core over RPC; Core's events are listed on [the Core page](../core.md).

An indexer built on those events is a projection of them, never a source of truth: Core's events and state are the facts.
