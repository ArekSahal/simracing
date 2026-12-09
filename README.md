# simracing

Top-down sim racing game for iPhone, built as a TypeScript web app. See [PLAN.md](PLAN.md) for the full plan.

## Play

Merges to `main` deploy to GitHub Pages: https://areksahal.github.io/simracing/
On iPhone, open it in Safari, then Share > Add to Home Screen, and launch it from the new icon: it then runs fullscreen with no browser bars. Turn the phone sideways.

Controls (change them with ⚙ in game; choices are saved on the phone):
- Steering: put your left thumb down anywhere on the left half and slide sideways. Or switch to tilt steering.
- Gas and brake: put your right thumb down anywhere on the right half, slide up for gas, down for brake.
- Shifting: automatic by default. Manual: while pressing the pedal, flick the right thumb right to shift up, left to shift down (or use paddle buttons).
- Driving aids (ABS, traction control, steering help) are on by default; turn them off in ⚙ for full sim.
- Tire telemetry (⚙): per-wheel load, slip and grip use. Tires on the car turn amber at the limit and red when sliding.
- Track: Lakeside Ring (made up, 2.6 km). Lap and sector timing (purple = best, green = close, yellow = slower), track limits void the lap, best-lap ghost with live delta, minimap. ⚙ > Reset car to track if you get stuck.
- Races: pick length, tire & fuel use (1x real, 2x, 3x), starting tires (soft/medium/hard) and fuel. Fuel weight slows the car; tires need heat (blue = cold, green = in the window, orange/red = hot) and lose grip as they wear (numbers = % left).
- Opponents: race up to 7 AI cars (Easy, Medium or Hard). Start lights, then the grid goes; you start at the back. The AI follows a racing line, overtakes on the straights, gives room when you're alongside, and plans its own pit stops. P-position and gaps to the cars ahead and behind are top left; the finish screen shows the results.
- Slipstream: close behind another car you lose up to 40% of your drag (TOW shows on screen), but the dirty air also costs downforce in corners. Cars collide.
- Pit stops: tap PIT to plan fuel and tires, take the pit lane on the right before the line, the limiter holds 60 km/h, stop in your yellow box (yours is the first one when racing alone; with opponents, one box per car in grid order, so yours is the last one). Speeding in the lane costs 5 s.
- Camera: follows the car so it always points up the screen, or a fixed north-up view.

## Develop

```
npm install
npm run dev     # serves on your network too, so you can open it on your phone
npm test        # headless sim and input tests
npm run build   # typecheck + production build into dist/
```

`src/sim` is the physics and race rules (car parameters in `src/sim/params.ts`, tire model in `src/sim/tire.ts`, car step in `src/sim/car.ts`). It must stay free of DOM and timers (enforced by `tsconfig.sim.json`)
so the same code can run in tests and on a future multiplayer server. `src/client` is rendering, touch input and audio.
