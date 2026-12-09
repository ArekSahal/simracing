import './style.css';
import {
  AiDriver,
  CAR,
  COMPOUNDS,
  FUEL,
  LAKESIDE,
  PRACTICE,
  SIM_DT,
  SIM_HZ,
  buildTrack,
  createWorld,
  fieldSkills,
  raceDistance,
  raceTime,
  serviceTime,
  standings,
  stepWorld,
  type AiLevel,
  type CarInput,
  type CarSetup,
  type CarState,
  type Compound,
  type PitPlan,
  type Session,
  type WorldState,
} from '../sim';
import { LapRecorder, formatTime } from './laps';
import { EngineAudio } from './audio';
import { TouchControls, requestMotionPermission } from './input/controls';
import { loadSettings, saveSettings, type ControlSettings } from './input/settings';
import { FixedStepper } from './loop';
import { Renderer, lerpCar, type Rival } from './render';
import { BUILD_ID, watchForUpdates } from './update';

watchForUpdates();

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Stop Safari from scrolling, zooming or showing the magnifier while playing.
for (const type of ['touchmove', 'gesturestart', 'dblclick', 'contextmenu']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

let settings = loadSettings();
const track = buildTrack(LAKESIDE);
const laps = new LapRecorder(track, SIM_DT);
const renderer = new Renderer($<HTMLCanvasElement>('world'), track);
const audio = new EngineAudio();
const shiftFlash = $('shift-flash');
const controls = new TouchControls(
  {
    steerZone: $('steer-zone'),
    pedalZone: $('pedal-zone'),
    steerIndicator: $('steer-ind'),
    steerKnob: $('steer-knob'),
    pedalIndicator: $('pedal-ind'),
    pedalKnob: $('pedal-knob'),
    shiftUp: $('shift-up'),
    shiftDown: $('shift-down'),
  },
  settings,
  (dir) => {
    shiftFlash.textContent = dir > 0 ? '▲' : '▼';
    shiftFlash.classList.remove('show');
    void shiftFlash.offsetWidth;
    shiftFlash.classList.add('show');
  },
);

let prev: WorldState = createWorld(track);
let curr: WorldState = prev;
let paused = true;

const hud = {
  speed: $('speed'),
  gear: $('gear'),
  rpmFill: $('rpm-fill'),
  lights: $('shift-lights'),
  throttle: $('in-throttle'),
  brake: $('in-brake'),
  steer: $('in-steer'),
  debug: $('debug'),
  lapNo: $('lap-no'),
  lapTime: $('lap-time'),
  lapDelta: $('lap-delta'),
  lapLast: $('lap-last'),
  lapBest: $('lap-best'),
  sectors: [...document.querySelectorAll<HTMLElement>('#sectors i')],
  tires: [...document.querySelectorAll<HTMLElement>('#tires i')],
  fuel: $('fuel'),
  pitPlan: $('pit-plan'),
  pitBanner: $('pit-banner'),
};

// --- Race setup --------------------------------------------------------------

interface RaceSetup {
  laps: number;
  use: number;
  compound: Compound;
  fuel: number;
  opponents: number;
  level: AiLevel;
}
const SETUP_KEY = 'simracing.setup.v1';
let setup: RaceSetup = { laps: 10, use: 3, compound: 'medium', fuel: 50, opponents: 5, level: 'medium' };
try {
  setup = { ...setup, ...JSON.parse(localStorage.getItem(SETUP_KEY) ?? '{}') };
} catch {
  // defaults
}
/** Typical fuel per lap of this track at 1x, refined from the driver's own laps. */
let fuelPerLap = 2.6;
let fuelAtLapStart = -1;
let lapsSeenForFuel = -1;
let lastPenalty = 0;
let penaltyFlashUntil = 0;
let finishShown = false;

function estimateText(): string {
  const perLap = fuelPerLap * setup.use;
  const laps = Math.floor(setup.fuel / perLap);
  const need = Math.ceil(perLap * (setup.laps + 0.5));
  const stop = need > setup.fuel ? ` A ${setup.laps}-lap race needs about ${need} L: plan a stop.` : ` Enough for a ${setup.laps}-lap race.`;
  return `${setup.fuel} L lasts about ${laps} laps at ${setup.use}x.${stop}`;
}

function renderSetup(): void {
  for (const seg of document.querySelectorAll<HTMLElement>('#start .seg')) {
    const key = seg.dataset.setup as keyof RaceSetup;
    for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) b.classList.toggle('on', b.dataset.value === String(setup[key]));
  }
  $('fuel-estimate').textContent = estimateText();
}
renderSetup();

$('start').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  const seg = b?.closest<HTMLElement>('.seg');
  if (!b || !seg) return;
  const key = seg.dataset.setup as keyof RaceSetup;
  const raw = b.dataset.value ?? '';
  setup = { ...setup, [key]: key === 'compound' || key === 'level' ? raw : Number(raw) } as RaceSetup;
  try {
    localStorage.setItem(SETUP_KEY, JSON.stringify(setup));
  } catch {
    // ignore
  }
  renderSetup();
});

// --- Opponents -------------------------------------------------------------------

/** Body colors and names of the AI cars, in car order. */
const RIVALS = [
  { name: 'Blue', color: '#3d8bff' },
  { name: 'Green', color: '#3cc46a' },
  { name: 'Yellow', color: '#f2cf2b' },
  { name: 'Purple', color: '#a05cf0' },
  { name: 'Cyan', color: '#2fd4d4' },
  { name: 'Orange', color: '#ff8a2a' },
  { name: 'Pink', color: '#ff5fa8' },
];
const PLAYER_COLOR = '#e8e8e8';
const carName = (i: number) => (i === 0 ? 'You' : RIVALS[i - 1].name);
const carColor = (i: number) => (i === 0 ? PLAYER_COLOR : RIVALS[i - 1].color);

let drivers: AiDriver[] = [];

/**
 * AI strategies: enough fuel for the race if the tank holds it, else for a
 * bit over half (one stop). Compounds vary so the field runs different plans.
 */
function opponentSetups(session: Session, count: number): CarSetup[] {
  const perLap = 2.7 * session.fuelUse;
  const whole = perLap * (session.laps + 1);
  const fuel = Math.ceil(whole <= FUEL.tankLiters ? whole : perLap * (session.laps / 2 + 1.5));
  const compounds: Compound[] = ['medium', 'hard', 'soft'];
  return Array.from({ length: count }, (_, i) => ({ fuel: Math.min(FUEL.tankLiters, fuel), compound: compounds[i % 3] }));
}

/** Seconds of lights before the start: one red light a second, then lights out. */
const START_DELAY = 5.5;

async function startSession(session: Session): Promise<void> {
  audio.start();
  if (settings.steering === 'tilt') await requestMotionPermission();
  const count = session.mode === 'race' ? setup.opponents : 0;
  if (session.mode === 'race' && count > 0) session = { ...session, startTick: Math.round(START_DELAY * SIM_HZ) };
  curr = prev = createWorld(track, session, { fuel: setup.fuel, compound: setup.compound }, opponentSetups(session, count));
  const skills = fieldSkills(setup.level, count);
  drivers = skills.map((skill, k) => new AiDriver(track, k + 1, skill));
  fuelAtLapStart = -1;
  lapsSeenForFuel = -1;
  lastPenalty = 0;
  finishShown = false;
  $('start').hidden = true;
  $('finish').hidden = true;
  controls.recenterTilt();
  paused = false;
  setTimeout(() => $('hint').classList.add('gone'), 6000);
}

$('start-practice').addEventListener('click', () => startSession({ ...PRACTICE, wear: setup.use, fuelUse: setup.use }));
$('start-race').addEventListener('click', () =>
  startSession({ mode: 'race', laps: setup.laps, wear: setup.use, fuelUse: setup.use }),
);

// --- Pit plan ------------------------------------------------------------------

let pitPlan: PitPlan = { fuel: 0, tires: null };

function planText(p: PitPlan): string {
  const parts = [p.fuel > 0 ? (p.fuel >= FUEL.tankLiters ? 'fill up' : `+${p.fuel} L`) : '', p.tires ? `${p.tires} tires` : ''];
  const text = parts.filter(Boolean).join(', ');
  return text ? `Pit: ${text}` : 'Pit: no service';
}

function renderPitMenu(): void {
  for (const seg of document.querySelectorAll<HTMLElement>('#pit-menu .seg')) {
    const key = seg.dataset.pit as keyof PitPlan;
    for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) {
      b.classList.toggle('on', b.dataset.value === String(pitPlan[key] ?? ''));
    }
  }
  $('pit-estimate').textContent = `Stop time about ${serviceTime(curr.cars[0], pitPlan).toFixed(1)} s plus the pit lane.`;
}

$('pit-btn').addEventListener('click', () => {
  paused = true;
  renderPitMenu();
  $('pit-menu').hidden = false;
});
$('pit-menu').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  const seg = b?.closest<HTMLElement>('.seg');
  if (!b || !seg) return;
  const raw = b.dataset.value ?? '';
  pitPlan = seg.dataset.pit === 'fuel' ? { ...pitPlan, fuel: Number(raw) } : { ...pitPlan, tires: (raw || null) as Compound | null };
  renderPitMenu();
});
$('pit-done').addEventListener('click', () => {
  controls.setPitPlan(pitPlan);
  $('pit-menu').hidden = true;
  paused = false;
});

// --- Finish ----------------------------------------------------------------------

function showFinish(car: CarState): void {
  const t = car.timing;
  if (curr.cars.length === 1) {
    const time = raceTime(car);
    $('finish-body').innerHTML = [
      `Race time <b>${formatTime(time)}</b>${t.penalty ? ` (incl. ${t.penalty} s penalty)` : ''}`,
      `Best lap ${formatTime(t.bestLap)}`,
      `Pit stops ${car.pit.stops}`,
    ].join('<br>');
  } else renderResults();
  $('finish').hidden = false;
}

/** Results table; cars still running show where they are. Refreshed while the finish screen is up. */
function renderResults(): void {
  const order = standings(curr, track);
  const winner = curr.cars[order[0]];
  const rows = order.map((i, p) => {
    const c = curr.cars[i];
    let result: string;
    if (c.finished && p === 0) result = formatTime(raceTime(c));
    else if (c.finished && c.timing.finishLaps < winner.timing.finishLaps) {
      const down = winner.timing.finishLaps - c.timing.finishLaps;
      result = `+${down} lap${down > 1 ? 's' : ''}`;
    } else if (c.finished) result = `+${(raceTime(c) - raceTime(winner)).toFixed(1)} s`;
    else result = c.fuel <= 0 ? 'Out of fuel' : 'Running';
    const pen = c.timing.penalty ? ` (+${c.timing.penalty} s)` : '';
    return `<tr class="${i === 0 ? 'me' : ''}"><td>${p + 1}</td><td><span class="swatch" style="background:${carColor(i)}"></span>${carName(i)}</td><td>${result}${pen}</td><td>${formatTime(c.timing.bestLap)}</td><td>${c.pit.stops} stop${c.pit.stops === 1 ? '' : 's'}</td></tr>`;
  });
  $('finish-body').innerHTML = `<table>${rows.join('')}</table>`;
}

$('finish-again').addEventListener('click', () => startSession(curr.session));
$('finish-menu').addEventListener('click', () => {
  $('finish').hidden = true;
  $('start').hidden = false;
  paused = true;
});

const TIRE_COLD = '#5aa9ff';
const TIRE_OK = '#4fd67a';
const TIRE_WARM = '#f2b33d';
const TIRE_HOT = '#ff5a4a';
function tireColor(compound: Compound, temp: number): string {
  const opt = COMPOUNDS[compound].optimalTemp;
  if (temp < opt - 25) return TIRE_COLD;
  if (temp < opt + 15) return TIRE_OK;
  if (temp < opt + 30) return TIRE_WARM;
  return TIRE_HOT;
}

function updateCarPanel(car: CarState, session: Session): void {
  car.wheels.forEach((w, i) => {
    const el = hud.tires[i];
    el.style.background = tireColor(car.compound, w.temp);
    el.textContent = `${Math.round((1 - w.wear) * 100)}`;
  });
  // Learn fuel use per lap from completed laps.
  const t = car.timing;
  if (t.laps !== lapsSeenForFuel) {
    if (lapsSeenForFuel >= 0 && fuelAtLapStart > car.fuel && car.pit.stops === 0) {
      fuelPerLap = (fuelAtLapStart - car.fuel) / Math.max(0.1, session.fuelUse);
    }
    fuelAtLapStart = car.fuel;
    lapsSeenForFuel = t.laps;
  }
  const lapsLeft = car.fuel / (fuelPerLap * session.fuelUse);
  hud.fuel.textContent = `${car.compound[0].toUpperCase()} · ${car.fuel.toFixed(1)} L · ${lapsLeft.toFixed(1)} laps`;
  const remaining = session.mode === 'race' ? session.laps - t.laps : Infinity;
  hud.fuel.classList.toggle('low', lapsLeft < Math.min(1.5, remaining));
  hud.pitPlan.textContent = planText(car.pit.plan);

  // Banner: pit stop, limiter, penalty, empty tank.
  if (t.penalty > lastPenalty) {
    lastPenalty = t.penalty;
    penaltyFlashUntil = performance.now() + 3000;
  }
  let banner = '';
  let warn = false;
  if (car.pit.service > 0) banner = `PIT STOP ${car.pit.service.toFixed(1)} s`;
  else if (performance.now() < penaltyFlashUntil) {
    banner = '+5 s PIT LANE SPEEDING';
    warn = true;
  } else if (car.pit.inLane) banner = 'PIT LIMITER 60';
  else if (car.fuel <= 0) {
    banner = 'OUT OF FUEL';
    warn = true;
  }
  hud.pitBanner.hidden = !banner;
  hud.pitBanner.textContent = banner;
  hud.pitBanner.classList.toggle('warn', warn);
}

const raceHud = {
  pos: $('race-pos'),
  posNo: $('pos-no'),
  gaps: $('pos-gaps'),
  tow: $('tow'),
  lights: $('lights'),
  lamps: [...document.querySelectorAll<HTMLElement>('#lights i')],
};
let lastResults = 0;

/** Position, gaps to the cars either side, the tow indicator and the start lights. */
function updateRaceHud(world: WorldState): void {
  const me = world.cars[0];
  const multi = world.cars.length > 1;
  raceHud.pos.hidden = !multi;
  raceHud.tow.hidden = !(me.draft > 0.08 && me.speed > 15);
  if (multi) {
    const order = standings(world, track);
    const p = order.indexOf(0);
    raceHud.posNo.textContent = `P${p + 1}/${order.length}`;
    // Gap in seconds from the distance between the cars at the current pace.
    const gap = (i: number) => {
      const d = Math.abs(raceDistance(world.cars[i], track) - raceDistance(me, track));
      return d / Math.max(20, (Math.abs(me.speed) + Math.abs(world.cars[i].speed)) / 2);
    };
    const lines: string[] = [];
    if (p > 0) lines.push(`▲ ${carName(order[p - 1])} ${gap(order[p - 1]).toFixed(1)}`);
    if (p < order.length - 1) lines.push(`▼ ${carName(order[p + 1])} ${gap(order[p + 1]).toFixed(1)}`);
    raceHud.gaps.textContent = lines.join('\n');
  }
  // Start lights: one red a second, all out at the start tick; green flashes briefly.
  const start = world.session.startTick ?? 0;
  const t = world.tick / SIM_HZ;
  const out = start / SIM_HZ;
  const showLights = start > 0 && t < out + 1;
  raceHud.lights.hidden = !showLights;
  if (showLights) {
    const lit = t >= out ? 0 : Math.min(5, Math.floor(t - (out - 5.5)));
    raceHud.lamps.forEach((l, i) => l.classList.toggle('on', i < lit));
    raceHud.lights.classList.toggle('go', t >= out);
  }
  // Keep the results table current while other cars finish.
  if (finishShown && multi && performance.now() - lastResults > 500) {
    lastResults = performance.now();
    renderResults();
  }
}

/** Sector box color: purple = best ever, green = better than the best lap's sector, yellow = slower. */
function sectorClass(time: number, best: number): string {
  if (time < 0) return '';
  if (best < 0 || time <= best + 1e-9) return 'purple';
  return time < best + 0.15 ? 'green' : 'yellow';
}

let lastFrame = performance.now();
let fps = 0;

const stepper = new FixedStepper(SIM_DT, {
  tick() {
    prev = curr;
    const inputs: CarInput[] = [controls.takeInput()];
    for (const d of drivers) inputs.push(d.input(curr, SIM_DT));
    curr = stepWorld(curr, inputs, track);
    laps.onTick(curr.cars[0], curr.tick);
  },
  render(alpha) {
    const now = performance.now();
    const dt = (now - lastFrame) / 1000;
    lastFrame = now;
    fps = fps * 0.9 + (dt > 0 ? 1 / dt : 0) * 0.1;
    controls.update(dt);

    const car = lerpCar(prev.cars[0], curr.cars[0], alpha);
    const t = curr.cars[0].timing;
    const lapSeconds = t.lapStartTick >= 0 ? (curr.tick - t.lapStartTick) * SIM_DT : -1;
    const rivals: Rival[] = [];
    for (let i = 1; i < curr.cars.length; i++) rivals.push({ car: lerpCar(prev.cars[i], curr.cars[i], alpha), color: carColor(i) });
    renderer.draw(car, {
      camera: settings.camera,
      rivals,
      racingLine: settings.racingLine,
      telemetry: settings.telemetry,
      ghost: settings.ghost ? laps.ghostAt(lapSeconds) : null,
      paddles: settings.shifting === 'paddles',
    });

    const session = curr.session;
    const lapLabel = session.mode === 'race' ? `LAP ${Math.min(t.laps + 1, session.laps)}/${session.laps}` : `LAP ${t.laps + 1}`;
    hud.lapNo.textContent = t.lapStartTick < 0 ? (session.mode === 'race' ? 'FORMATION' : 'OUT LAP') : `${lapLabel}${t.invalid ? ' · INVALID' : ''}`;
    updateCarPanel(curr.cars[0], session);
    updateRaceHud(curr);
    if (curr.cars[0].finished && !finishShown) {
      finishShown = true;
      showFinish(curr.cars[0]);
    }
    hud.lapNo.classList.toggle('invalid', t.invalid);
    hud.lapTime.textContent = formatTime(lapSeconds);
    const delta = t.invalid ? null : laps.delta(t.s, lapSeconds);
    hud.lapDelta.textContent = delta === null ? '' : `${delta >= 0 ? '+' : '−'}${Math.abs(delta).toFixed(2)}`;
    hud.lapDelta.className = delta === null ? '' : delta < 0 ? 'faster' : 'slower';
    hud.lapLast.textContent = t.lastLap < 0 ? '' : `Last ${formatTime(t.lastLap)}${t.lastLapValid ? '' : ' ✗'}`;
    hud.lapBest.textContent = t.bestLap < 0 ? '' : `Best ${formatTime(t.bestLap)}`;
    hud.sectors.forEach((el, i) => {
      // Sectors done this lap; otherwise show the last lap's.
      const doneNow = i < t.sectorTimes.length;
      const time = doneNow ? t.sectorTimes[i] : t.lapStartTick >= 0 && t.sector === i ? -1 : (t.lastSectors[i] ?? -1);
      el.className = sectorClass(time, t.bestSectors[i]);
      el.classList.toggle('current', t.lapStartTick >= 0 && t.sector === i);
    });
    audio.update(car.rpm, paused ? 0 : controls.throttle, car.limiter);

    const rpmFrac = car.rpm / CAR.maxRpm;
    hud.speed.textContent = String(Math.round(car.speed * 3.6));
    hud.gear.textContent = String(car.gear) + (settings.shifting === 'auto' ? 'A' : '');
    hud.rpmFill.style.width = `${rpmFrac * 100}%`;
    hud.lights.dataset.level = String(Math.max(0, Math.min(5, Math.floor((rpmFrac - 0.7) / 0.05) + 1)));
    hud.throttle.style.height = `${controls.throttle * 100}%`;
    hud.brake.style.height = `${controls.brake * 100}%`;
    hud.steer.style.left = `${50 + controls.steer * 50}%`;
    hud.debug.textContent = `${Math.round(fps)} fps · ${Math.round(car.rpm)} rpm · build ${BUILD_ID}`;
  },
});

// Paused: keep drawing (and reading controls) but freeze the sim.
let last = performance.now();
requestAnimationFrame(function frame(now) {
  stepper.advance(paused ? 0 : (now - last) / 1000);
  last = now;
  requestAnimationFrame(frame);
});

// --- Home-screen install hint ---------------------------------------------

/** True when launched from a home-screen icon (fullscreen, no Safari bars). */
function isInstalled(): boolean {
  return (
    (navigator as { standalone?: boolean }).standalone === true ||
    matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches
  );
}

const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
$('install-hint').hidden = !(isIOS && !isInstalled());

// --- Settings menu ---------------------------------------------------------

const settingsEl = $('settings');

function renderSettings(): void {
  for (const seg of settingsEl.querySelectorAll<HTMLElement>('.seg')) {
    const key = seg.dataset.key as keyof ControlSettings;
    for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) {
      b.classList.toggle('on', b.dataset.value === String(settings[key]));
    }
  }
  $('tilt-warning').hidden = !(settings.steering === 'tilt' && !controls.tiltAvailable);
}

function setSetting(key: keyof ControlSettings, raw: string): void {
  const value = key === 'tiltRange' ? Number(raw) : raw === 'true' ? true : raw === 'false' ? false : raw;
  settings = { ...settings, [key]: value } as ControlSettings;
  saveSettings(settings);
  controls.applySettings(settings);
  renderSettings();
}

settingsEl.addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest('button');
  const seg = b?.closest<HTMLElement>('.seg');
  if (!b || !seg) return;
  if (seg.dataset.key === 'steering' && b.dataset.value === 'tilt') {
    await requestMotionPermission();
    setTimeout(renderSettings, 500);
  }
  setSetting(seg.dataset.key as keyof ControlSettings, b.dataset.value ?? '');
});

$('reset-car').addEventListener('click', () => {
  controls.requestReset();
  settingsEl.hidden = true;
  paused = false;
});

$('clear-ghost').addEventListener('click', () => {
  laps.clearGhost();
  renderSettings();
});

$('quit').addEventListener('click', () => {
  settingsEl.hidden = true;
  $('start').hidden = false;
  paused = true;
});

$('recenter').addEventListener('click', () => {
  controls.recenterTilt();
  renderSettings();
});

$('menu-btn').addEventListener('click', () => {
  paused = true;
  renderSettings();
  settingsEl.hidden = false;
});

$('resume').addEventListener('click', () => {
  settingsEl.hidden = true;
  controls.recenterTilt();
  paused = false;
});


