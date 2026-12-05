# lighttable

Write a visual, proof-backed review of a pull request. A review is a folder of `index.tsx` and `data/*.json` pinned to one base..head range. lighttable serves it, builds it into a static site, verifies it against the repo under review with read-only git, and screenshot-checks every page in Chrome. The folder needs no Vite config, `index.html` or CSS setup.

## Install

```sh
npm install --save-dev lighttable
```

Node 22 or newer. `lighttable qa` also needs Google Chrome; set `CHROME_PATH` if it is not in the usual place.

## Quick start

```sh
npx lighttable init acme-api-pr42 --repo acme/api --pr 42 --base <sha> --head <sha>
# fill .lighttable/acme-api-pr42/data/*.json
npx lighttable verify --target-repo ../api
npx lighttable dev
npx lighttable build --review acme-api-pr42 --out review
```

Keep `.lighttable/` in the reviewed repo's `.gitignore`.

## Commands

| Command | Does |
| --- | --- |
| `init <slug>` | Scaffolds a packet. |
| `dev` | Serves the reviews with hot reload. |
| `build` | Builds the hub, or with `--review` one review alone. |
| `preview` | Serves a build. |
| `verify` | Checks packets, and with `--target-repo` matches them against git. |
| `qa` | Screenshots and checks every page in light and dark, desktop and mobile. |
| `skill` | Prints or copies the bundled agent skill. |

`lighttable <command> --help` lists each command's flags. The agent skill is in [skills/lighttable](skills/lighttable/SKILL.md); install it with `npx skills add chhoumann/lighttable --skill lighttable`.

## License

MIT
