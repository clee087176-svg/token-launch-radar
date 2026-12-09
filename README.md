# Token Launch Radar

A static, offline dashboard that ranks protocols whose DefiLlama snapshot
record carries no token by implied launch value.

## Model

The model is calibrated from the snapshot itself:

1. Protocols that already record a token provide market-cap / TVL ratios.
2. Each category's median ratio is shrunk toward the global median when the
   category sample is thin.
3. The category multiple is adjusted for seven-day TVL momentum, time tracked
   with no recorded token, and chain breadth.
4. The board contains every watchlist protocol plus early-radar protocols,
   ranked by the same function. Live-token protocols are shown separately as
   calibration benchmarks and never mixed into the pre-token board.
5. Every row carries an uncertainty band, a confidence score, the model
   components, and a concrete farm plan with capital, gas and time estimates.

“Records no token” describes the snapshot record. It is not proof that no
token exists, and implied value is a model claim, not a forecast or promise.

## Run

Node 22 or newer, standard library only:

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

The program writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and
`dossier.json` to the output directory. Open `out/dashboard/index.html` in a
browser; it needs no network.

## Layout

- `main.ts` — entrypoint and output writer
- `lib/model.ts` — snapshot parsing, calibration, ranking and farm plans
- `dashboard/` — static HTML, CSS and JavaScript
- `screenshots/` — board, detail and filtered views
- `vendor/makefun-board.ts` — make.fun dossier library, copied unchanged
