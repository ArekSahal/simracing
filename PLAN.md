# Top-down sim racing for iPhone: plan

Status: draft for review. No code yet. The repo is empty apart from a README, so this plan starts from scratch.

## 1. What we are building

A top-down racing game played on iPhone in landscape, where the car behaves like a sim:
grip comes from a real tire model, weight moves under braking and cornering, fuel burns
and makes the car lighter, tires wear and lose grip, a car behind another gets a tow,
and races can be won or lost in the pits.

Visuals stay simple (flat shapes, clear track edges, skid marks) until the driving feels right.
Start with one car in single player, built so multiplayer can be added without rewriting the physics.

## 2. Recommended tech stack

| Layer | Choice | Why |
|---|---|---|
| Language | **TypeScript** | One language for the game, the tests, and a future multiplayer server. |
| Simulation core | Plain TS package, no dependencies, no DOM | Runs identically in the browser, in Node tests, and on a server. |
| Rendering | **HTML Canvas 2D** first (PixiJS later if needed) | Top-down shapes are cheap to draw; no engine to learn. |
| Input | Pointer/Touch events with multi-touch | Wheel and pedals are pressed at the same time. |
| Audio | Web Audio API | Engine sound tied to RPM is essential for shifting by ear. |
| Build / dev | Vite + Vitest | Fast reload; headless physics tests. |
| Getting it on the phone | Deploy to GitHub Pages (or Vercel) on every push, add to Home Screen as a PWA | Play on the iPhone from a URL. No Mac, Xcode, or App Store account needed to start. |
| App Store later | Wrap with **Capacitor** | Same code, adds native haptics and an App Store build when wanted. |
| Multiplayer later | Node server running the same sim core over WebSockets | Server-authoritative, reuses the physics as-is. |

**Why not native Swift/SpriteKit?** It would give the best haptics and performance, but it needs
a Mac with Xcode for every build, can't share code with a server, and SpriteKit's physics engine
is not suited to tire simulation anyway (we'd write our own either way).

**Why not Unity/Godot?** Their built-in physics are rigid-body engines, not tire models, and are
not deterministic across devices. We would bypass them and still pay for a heavy toolchain and iOS export pipeline.

Trade-off to accept: iOS Safari has no vibration API, so haptics wait until the Capacitor wrap (phase 6).

## 3. Architecture

```
/src
  /sim        pure physics + race rules (no DOM, no time, no randomness except seeded)
  /client     rendering, touch controls, audio, HUD, menus
  /server     (later) authoritative multiplayer server
/tracks       (later) track data (JSON)
/cars         (later) car setups (JSON)
```

A single package for now; `tsconfig.sim.json` type-checks `src/sim` without DOM types so it stays portable.
It can be split into workspaces when the server arrives.

Rules that keep multiplayer and replays possible from day one:

1. **Fixed timestep.** The sim advances in fixed ticks (240 Hz: tire forces are stiff and need small steps).
   The renderer draws at the display rate and interpolates between the last two states.
2. **Inputs in, state out.** `step(state, inputsPerCar, dt) -> state`. Each tick takes only a small input
   struct per car: `{ steer, throttle, brake, shiftUp, shiftDown, pitLimiter }`. Nothing reads the clock or the screen.
3. **State is plain data.** Everything that changes (positions, velocities, wheel speeds, gear, fuel,
   tire wear/temperature, lap timing) lives in serializable objects. This gives save/restore, replays,
   and network snapshots for free.
4. **Seeded randomness only**, so a race replays the same from a recorded input log.
5. **Multiple cars from the start in the data model** (an array of cars), even while only one is driven.

For multiplayer this supports the standard model: server runs the sim authoritatively, clients predict
their own car and reconcile with server snapshots, other cars are interpolated. Bit-exact determinism across
devices is not required for that model, which avoids the hardest problem (floating-point differences between JS engines).

## 4. Physics model

A 2D rigid body (x, y, heading, velocity, yaw rate) with four wheels. Built up in layers so it can be
tested at each step.

### 4.1 Chassis and load transfer
- Mass, yaw inertia, center-of-gravity height, wheelbase, track width, weight distribution.
- Static load per wheel plus longitudinal (braking/accelerating) and lateral (cornering) load transfer
  computed from the previous tick's accelerations, with light damping to avoid oscillation.
- Load matters because tire grip grows less than linearly with load: this is what makes trail braking,
  oversteer on lift-off, and understeer when overdriving emerge naturally.

### 4.2 Tires
- **Slip:** slip ratio (longitudinal) from wheel spin vs ground speed; slip angle (lateral) from the
  direction the wheel points vs where it is moving. Each wheel has its own spin state.
- **Force curve:** simplified Pacejka "Magic Formula" (B, C, D, E coefficients) for both directions,
  peak force `D = mu * load` with load sensitivity.
- **Combined slip:** a friction ellipse so a tire that is braking hard has less cornering grip.
- **Low-speed handling:** blend to a simple damped model under ~2 m/s so the car can stop and sit still without jitter.

### 4.3 Tire temperature and wear
- Heat from sliding energy (force x slip speed), cooling toward ambient with speed.
- Grip multiplier peaks in an optimal temperature window, lower when cold or overheated.
- Wear accumulates with sliding energy; grip falls gradually with wear and drops sharply near the end of life.
- Compounds (soft/medium/hard) are just different peak grip, wear rate and temperature window.

### 4.4 Engine and drivetrain
- Torque curve vs RPM, rev limiter, engine braking, idle.
- Gearbox with ratios and final drive; shift time (e.g. 60 to 100 ms of no drive torque).
- Rear-wheel drive with a simple limited-slip differential.
- Auto-clutch for pull-away and anti-stall (keeps phone controls playable).
- Brakes: max torque and front/rear bias; optional ABS and traction control as assists.

### 4.5 Aero, fuel and slipstream
- Drag and downforce proportional to speed squared, downforce split front/rear.
- **Fuel:** burn rate from throttle and RPM; fuel mass adds to car mass (a full tank is slower).
- **Slipstream:** each car leaves a wake cone behind it. A following car inside the cone gets reduced
  drag (stronger when closer and more directly behind) and a small loss of front downforce,
  which reproduces "fast on the straight, washes out in the corner". It needs a second car to matter (see decisions).

### 4.6 Track surface
- Track defined by a center-line spline plus width, with surface zones: asphalt, kerbs, grass, gravel.
- Each surface scales grip and adds rolling resistance; gravel bleeds speed hard.
- Walls/barriers as simple collision edges with energy loss.

### 4.7 Validation
Headless tests in Vitest pin the car's behavior so tuning changes don't silently break it:
0 to 100 km/h time, top speed per gear, braking distance from 200 km/h, steady-state lateral g on a skidpad,
fuel per lap, and tire life in laps. A debug overlay on screen shows per-wheel load, slip, temperature and wear.

## 5. Controls (landscape)

Revised after playing phase 0: the rotating wheel and swipe shifting were replaced. Schemes are switchable in a settings menu and saved on the phone.

- **Left half: thumb slider steering.** Put the thumb down anywhere; sliding sideways steers, with finer control near center. Releasing returns the steering to center.
- **Optional: tilt steering.** Roll the phone like a wheel. Adjustable angle for full lock, reversible direction, and a "set as straight" calibration.
- **Right half: one-thumb pedal.** Put the thumb down anywhere; slide up for gas, down for brake. Analog, so partial throttle and trail braking work.
- **Shifting:** automatic by default (a driver aid that runs inside the sim so it is deterministic). Manual: while the right thumb holds the pedal, a quick sideways flick shifts (right = up, left = down); only flicks away from where the thumb landed count, so returning the thumb doesn't shift back. Paddle buttons remain as an option.
- **Camera:** locked to the car (car always points up the screen) by default; fixed north-up view as an option.
- Feedback: engine sound and shift lights so shifting can be done by eye and ear.
- Pit lane: the limiter engages automatically at the pit entry line (manual button as an option).

## 6. Race systems

- Lap timing with sectors, best lap, and a ghost of the best lap.
- Race session: number of laps, starting fuel, tire compound, tire wear multiplier (1x realistic, 2-3x for short races).
- **Pit stops:** pit lane path with speed limit, a pit box. Before the race (or from a pit menu on the way in)
  choose fuel to add and tires to change. Stop time = fixed base time plus refuel time per liter plus tire change time.
- HUD: speed, gear, RPM/shift lights, fuel laps remaining, four tire wear/temperature indicators, lap and position.

## 7. Roadmap

Each phase ends with something playable on the iPhone.

| Phase | Goal | Milestone |
|---|---|---|
| **0. Foundations** (done: placeholder car, see README) | Vite/TS monorepo, sim/client split, fixed-timestep loop, auto-deploy to a URL, touch controls on an empty canvas. | Open the URL on iPhone, see the wheel and pedals respond to multi-touch. |
| **1. A car that drives** (done) | Chassis, tire model, engine, gearbox, brakes, swipe shifting, engine sound, debug overlay, first physics tests. | Drive on an open test pad; oversteer, understeer and wheelspin feel right. |
| **2. Track and laps** (done) | Track format and one fictional circuit, surfaces and kerbs, walls, lap/sector timing, best-lap ghost, replays from input logs. | Set lap times and race your own ghost. |
| **3. Race strategy** (done) | Fuel burn and mass, tire temperature and wear, compounds, pit lane, pit stop menu, race setup screen. | A 20-lap race where fuel and tires force a real strategy choice. |
| **4. Opponents and slipstream** (done) | Wake/slipstream model, simple AI that follows a racing line, car-to-car collisions. | Draft past an AI car on the straight. |
| **5. Multiplayer** | Node server running the sim, WebSocket protocol, client prediction and reconciliation, lobby/join by code. | Two phones race on the same track. |
| **6. Polish and App Store** | Capacitor wrap, haptics, visual pass, more tracks and cars, settings, App Store build. | TestFlight build on the phone. |

## 8. Risks

- **Touch controls vs sim depth.** Sim physics on a touchscreen can be frustrating. Mitigation: assists
  (ABS, TC, steering help) on by default, tuned early in phase 1, and the analog pedals.
- **Tire model tuning takes time.** Mitigation: debug overlay and headless tests from day one; start from published
  generic Pacejka values for a GT-style car.
- **Safari quirks** (audio unlock on first touch, gestures scrolling or zooming the page). Mitigation: handle in phase 0
  with a tap-to-start screen and disabled page gestures.
- **Multiplayer latency** over mobile networks. Mitigation: the prediction/reconciliation design above, and the sim never depends on wall-clock time.

## 9. Decisions needed

Defaults taken for phase 1 (change any time): GT-style rear-drive car (`src/sim/params.ts`), driving aids on by default with an "Off (sim)" setting, and a made-up track for phase 2.


1. ~~Web/TypeScript or native Swift~~ **Decided (2026-12-09): web/TypeScript.**
2. **What kind of car** first: GT-style rear-drive car (recommended, forgiving and realistic), open-wheel formula car, or a road car.
3. **Slipstream in single player** needs another car: add simple AI opponents in phase 4 (recommended), or leave slipstream until multiplayer.
4. **Track:** a fictional circuit (recommended, no licensing issues) or a layout inspired by a real one.
5. **Default realism:** assists on by default with a "sim" toggle (recommended), or full sim with no assists.
