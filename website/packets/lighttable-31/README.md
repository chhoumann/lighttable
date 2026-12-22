# lighttable-31

A review of lighttable's own change [#31](https://github.com/chhoumann/lighttable/pull/31), `690dfa828..508714702`, shown on the website at `/review/`.

Its two screens draw one graph, the nine concepts of `examples/map/lighttable-enrich.json` and the 25 imports between them, on builds of the base and head commits. The same graph is the probe behind the `lines-head` run.

```sh
git clone https://github.com/chhoumann/lighttable /tmp/lighttable
node dist/cli.js verify --dir website/packets --review lighttable-31 --target-repo /tmp/lighttable
```
