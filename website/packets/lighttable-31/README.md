# lighttable-31

A review of lighttable's own change [#31](https://github.com/chhoumann/lighttable/pull/31), `690dfa828..508714702`, shown on the website at `/review/`.

Its screens draw one graph, the nine concepts of `examples/map/lighttable-enrich.json` and the 25 imports between them, in the map as it looks today: once with folding off and implied lines on, which is every line the base commit drew, and once as the map opens. Each has a `.dark.png` twin that the review shows in its dark theme, and the whole graph a `.narrow.png` one, as the map lists it on a phone, for a narrow column. The same graph is the probe behind the `lines-head` run.

```sh
git clone https://github.com/chhoumann/lighttable /tmp/lighttable
node dist/cli.js verify --dir website/packets --review lighttable-31 --target-repo /tmp/lighttable
```
