import './style.css';
import { CAR, LAKESIDE, SIM_DT, buildTrack, createWorld, stepWorld, type WorldState } from '../sim';
import { LapRecorder, formatTime } from './laps';
import { EngineAudio } from './audio';
import { TouchControls, requestMotionPermission } from './input/controls';
import { loadSettings, saveSettings, type ControlSettings } from './input/settings';
import { FixedStepper } from './loop';
import { Renderer, lerpCar } from './render';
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
};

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
    curr = stepWorld(curr, [controls.takeInput()], track);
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
    renderer.draw(car, {
      camera: settings.camera,
      telemetry: settings.telemetry,
      ghost: settings.ghost ? laps.ghostAt(lapSeconds) : null,
      paddles: settings.shifting === 'paddles',
    });

    hud.lapNo.textContent = t.lapStartTick < 0 ? 'OUT LAP' : `LAP ${t.laps + 1}${t.invalid ? ' · INVALID' : ''}`;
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

$('start').addEventListener('click', async () => {
  audio.start();
  if (settings.steering === 'tilt') await requestMotionPermission();
  $('start').hidden = true;
  controls.recenterTilt();
  paused = false;
  setTimeout(() => $('hint').classList.add('gone'), 6000);
});
