# Changelog

## [0.9.0](https://github.com/chhoumann/lighttable/compare/v0.8.0...v0.9.0) (2027-01-02)


### ⚠ BREAKING CHANGES

* a missing image or media file now fails the build instead of printing a note, and so does an image that is not a PNG, JPEG, WebP, GIF or SVG, or that has an address other than a local path, https:// or data:image/.

### Features

* build a page as one HTML file with --single-file ([#78](https://github.com/chhoumann/lighttable/issues/78)) ([2703c8c](https://github.com/chhoumann/lighttable/commit/2703c8c4d7fb7552caa12c8e2689ba4b5f3a6f5b))
* figures that work under a thumb, hold still and do not rely on color ([#68](https://github.com/chhoumann/lighttable/issues/68)) ([31e8b36](https://github.com/chhoumann/lighttable/commit/31e8b3623b8e637be1e18c21aaafa6fb1e4bdf0c))
* image embeds with captions, a lightbox and build-time checks ([#65](https://github.com/chhoumann/lighttable/issues/65)) ([fbfa167](https://github.com/chhoumann/lighttable/commit/fbfa167fd5db5ee8edb5709ae329456cedae06a1))


### Bug Fixes

* keep notes in reach while the evidence is open ([#64](https://github.com/chhoumann/lighttable/issues/64)) ([285e6fc](https://github.com/chhoumann/lighttable/commit/285e6fcd6ec6cc569b9a1dcf9b331e6f04ecefa6))
* quote the skill's description so YAML parsers accept it ([#69](https://github.com/chhoumann/lighttable/issues/69)) ([de17572](https://github.com/chhoumann/lighttable/commit/de17572156d1bbd5915edeb2ec97406551581983))
* send no referrer with an image inside a link ([#72](https://github.com/chhoumann/lighttable/issues/72)) ([1f35828](https://github.com/chhoumann/lighttable/commit/1f35828e003932f88642834dc73f799e415fa3e7))

## [0.8.0](https://github.com/chhoumann/lighttable/compare/v0.7.0...v0.8.0) (2026-12-29)


### ⚠ BREAKING CHANGES

* architecture atlas components, a real demo and a reframed site ([#57](https://github.com/chhoumann/lighttable/issues/57))
* rebuild Lighttable around freeform MDX and disputable captures ([#48](https://github.com/chhoumann/lighttable/issues/48))

### Features

* architecture atlas components, a real demo and a reframed site ([#57](https://github.com/chhoumann/lighttable/issues/57)) ([c815c51](https://github.com/chhoumann/lighttable/commit/c815c51eae8e7a1c23ec3816618dca6a06c21110))
* **map:** trace change impact through imports and verify packet dependencies ([#37](https://github.com/chhoumann/lighttable/issues/37)) ([e9f6907](https://github.com/chhoumann/lighttable/commit/e9f69079efe65050598eb74f3b2eca1abbfcc54d))
* rebuild Lighttable around freeform MDX and disputable captures ([#48](https://github.com/chhoumann/lighttable/issues/48)) ([088f643](https://github.com/chhoumann/lighttable/commit/088f6430d4ac367ca2ad2e11955d26d83473b19b))
* **review:** trace flows and explainers on packet system maps, full reader-text coverage, and cleanup ([#44](https://github.com/chhoumann/lighttable/issues/44)) ([d27829d](https://github.com/chhoumann/lighttable/commit/d27829d6a9acdb0f1ff299ab0d938218c2d49e1d))
* **ui:** elevate Lighttable app, repo map, landing page, and README visuals ([#39](https://github.com/chhoumann/lighttable/issues/39)) ([c72a461](https://github.com/chhoumann/lighttable/commit/c72a46114645e4aca8c7e7346283a0aea1984196))


### Bug Fixes

* handle one-sided diff hunks, go test -v removed subtests, and slashless redirects ([#50](https://github.com/chhoumann/lighttable/issues/50)) ([9e16015](https://github.com/chhoumann/lighttable/commit/9e1601518824f498857a3a627e4f91d0fc3d50f1))
* **map:** see Web Workers and deleted files ([#43](https://github.com/chhoumann/lighttable/issues/43)) ([bd4e1d5](https://github.com/chhoumann/lighttable/commit/bd4e1d5b59dd5791c3287ee12ae53fa44c1736d7))
* **qa:** preserve interrupt exits and wait for Chrome helpers ([#42](https://github.com/chhoumann/lighttable/issues/42)) ([46463e3](https://github.com/chhoumann/lighttable/commit/46463e38a1d40cdbc9fed1354db413ae489ddfa0))
* **ui:** clear mouse focus outlines on SVG targets and focus drawer immediately on open ([#52](https://github.com/chhoumann/lighttable/issues/52)) ([134952f](https://github.com/chhoumann/lighttable/commit/134952f0b066a768f2caa01088f15e8bf8ca6018))


### Performance Improvements

* **qa:** overlap captures, delete repeated browser sweeps and run tests side by side ([#41](https://github.com/chhoumann/lighttable/issues/41)) ([8fc0220](https://github.com/chhoumann/lighttable/commit/8fc0220a489142296dfbfc035530d2dee8db44a4))
* **website:** eliminate layout shift and tune asset caching ([#45](https://github.com/chhoumann/lighttable/issues/45)) ([9e11044](https://github.com/chhoumann/lighttable/commit/9e110447ad4801efb73baee4af933d269f9e8e08))

## [0.7.0](https://github.com/chhoumann/lighttable/compare/v0.6.0...v0.7.0) (2026-12-21)


### Features

* **kit:** untangle the system map with implied refs, a Foundation Bar and hover isolation ([#31](https://github.com/chhoumann/lighttable/issues/31)) ([5087147](https://github.com/chhoumann/lighttable/commit/508714702552ac265fd14229c5ae51b2b961f593))
* **map:** add lighttable map, a whole-repo architecture map with Map, Matrix and Checks ([#33](https://github.com/chhoumann/lighttable/issues/33)) ([a8f9e5f](https://github.com/chhoumann/lighttable/commit/a8f9e5ffca041a96f6a68155cfb64a3009fb646d))
* **map:** ground conceptual grouping, explainers and trace flows with lighttable map --enrich ([#35](https://github.com/chhoumann/lighttable/issues/35)) ([066ef00](https://github.com/chhoumann/lighttable/commit/066ef008f6fa8b6b993d0161ea410c728276adc0))


### Bug Fixes

* **npm:** align package metadata, README, CLI help, and site with change sets and repo maps ([a13b69b](https://github.com/chhoumann/lighttable/commit/a13b69b5d567c49509d19d1dad74f12bafbb4910))
* **qa:** wait for scrolling and remove unused exports and styles ([#34](https://github.com/chhoumann/lighttable/issues/34)) ([7e7dc0c](https://github.com/chhoumann/lighttable/commit/7e7dc0c952d77c07fb811d716aefc4d854be414d))

## [0.6.0](https://github.com/chhoumann/lighttable/compare/v0.5.0...v0.6.0) (2026-12-19)


### Features

* **kit,website:** polish mobile kit UI and restore real /demo/ hero captures ([#30](https://github.com/chhoumann/lighttable/issues/30)) ([3146522](https://github.com/chhoumann/lighttable/commit/31465226aaecbc2ebc53796ac049fad130cd9022))
* **website:** redesign mobile hero demo showcase for iOS viewports ([#29](https://github.com/chhoumann/lighttable/issues/29)) ([a7a4f33](https://github.com/chhoumann/lighttable/commit/a7a4f338bc96bf0a81471d97c0caab2bddf8e304))


### Bug Fixes

* **prove,init:** preserve evidence handoff provenance across worktrees ([#27](https://github.com/chhoumann/lighttable/issues/27)) ([4c4df74](https://github.com/chhoumann/lighttable/commit/4c4df741caebc5ffb6b0ef24a10bcc0dd7a392ba))

## [0.5.0](https://github.com/chhoumann/lighttable/compare/v0.4.0...v0.5.0) (2026-12-19)


### ⚠ BREAKING CHANGES

* the verdict, findings and quiz are gone, along with reviewer notes, reviewed marks, conceptMap, feedbackEndpoint and the 0.4 packet shims. defineReview and the explicit entry are removed: export `packet = definePacket({ ... })` and lighttable loads data/ itself. Packets must move to the new brief, primers.json, decisions.json, traces.json and openQuestions, and unknown fields now fail at load.

### Features

* add scrub-synced codepath player, inline diff provenance, and click-to-zoom node diffs ([#16](https://github.com/chhoumann/lighttable/issues/16)) ([a2e99ba](https://github.com/chhoumann/lighttable/commit/a2e99bab0b6e960c9f862d1551786faf40fc5d61))
* **brief:** move Decisions below How it works ([#19](https://github.com/chhoumann/lighttable/issues/19)) ([4475e3e](https://github.com/chhoumann/lighttable/commit/4475e3e24bbf806bb5cbdcca7ee7536de903b23e))
* **brief:** rename Before you judge section to Key concepts ([#26](https://github.com/chhoumann/lighttable/issues/26)) ([dd12ed3](https://github.com/chhoumann/lighttable/commit/dd12ed321884c481bb0fb10e6edb283456b6e08a))
* redesign Lighttable vNext around Observer/Teacher pipeline, primers, decisions, traces, and portable feedback ([#10](https://github.com/chhoumann/lighttable/issues/10)) ([3d73738](https://github.com/chhoumann/lighttable/commit/3d73738cf1698f535036841b5f9aaebb994fe5d0))
* unhobble Lighttable Teacher prose, add story brief example and reader-text cold-reader gate ([#15](https://github.com/chhoumann/lighttable/issues/15)) ([a4e06a0](https://github.com/chhoumann/lighttable/commit/a4e06a056c3a5c3370c3c7775b89186c0fc25b0b))
* **verify:** enforce 7-minute unfolded page budget and tighten demos, skill, and website ([#25](https://github.com/chhoumann/lighttable/issues/25)) ([6698e4b](https://github.com/chhoumann/lighttable/commit/6698e4bef8752d1131e9713fef2f76f9f0d0fec2))


### Bug Fixes

* **codepath:** follow interrupted video seeks and keep QA failures visible ([#23](https://github.com/chhoumann/lighttable/issues/23)) ([acb8ac6](https://github.com/chhoumann/lighttable/commit/acb8ac6503aa037dc39966f7bb7b6dbdf4bf0bcd))
* **codepath:** preserve empty lines in highlighted diffs ([#21](https://github.com/chhoumann/lighttable/issues/21)) ([e61e27e](https://github.com/chhoumann/lighttable/commit/e61e27e6f67a50bfa2abafeb0c50ba3dc620cee4))
* **init:** keep packet commands on the invoking CLI ([#20](https://github.com/chhoumann/lighttable/issues/20)) ([1b4e310](https://github.com/chhoumann/lighttable/commit/1b4e310ec56756a14c8ca7a5bf7adae80a7447f8))
* **qa:** isolate and mute every disposable Chrome launch ([#5](https://github.com/chhoumann/lighttable/issues/5)) ([99b4a28](https://github.com/chhoumann/lighttable/commit/99b4a28d193cc05d939899e95b17c62e35e6c2c9))
* verify packets with the app loader and preserve review links ([#7](https://github.com/chhoumann/lighttable/issues/7)) ([54b49c4](https://github.com/chhoumann/lighttable/commit/54b49c49ed2a7a8627009d2c8d205296aa698964))
* **verify:** avoid quadratic email scans on long trace lines ([#24](https://github.com/chhoumann/lighttable/issues/24)) ([70a2b89](https://github.com/chhoumann/lighttable/commit/70a2b897650f80c5395ca3b8e303e282bd95bb06))
* **verify:** separate core validation errors from structural diff group ([#11](https://github.com/chhoumann/lighttable/issues/11)) ([dd6460b](https://github.com/chhoumann/lighttable/commit/dd6460b72c434d0b98c02a342c11175dd3e5d866))


### Performance Improvements

* **qa:** run isolated viewports concurrently and cache browser checks ([#9](https://github.com/chhoumann/lighttable/issues/9)) ([4632938](https://github.com/chhoumann/lighttable/commit/463293859c12c85f41eb68e73d6111259671dc30))
