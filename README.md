# simracing

Top-down sim racing game for iPhone, built as a TypeScript web app. See [PLAN.md](PLAN.md) for the full plan.

## Play

Merges to `main` deploy to GitHub Pages: https://areksahal.github.io/simracing/
On iPhone, open it in Safari, turn the phone sideways, and use Share > Add to Home Screen for full screen.

Controls: turn the wheel on the left. Press higher on a pedal to press harder.
Flick the gas to shift up, flick the brake to shift down.

## Develop

```
npm install
npm run dev     # serves on your network too, so you can open it on your phone
npm test        # headless sim and input tests
npm run build   # typecheck + production build into dist/
```

`src/sim` is the physics and race rules. It must stay free of DOM and timers (enforced by `tsconfig.sim.json`)
so the same code can run in tests and on a future multiplayer server. `src/client` is rendering, touch input and audio.
