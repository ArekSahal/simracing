import './style.css';
import { CAR_PARAMS, SIM_DT, createWorld, stepWorld, type WorldState } from '../sim';
import { EngineAudio } from './audio';
import { TouchControls } from './input/controls';
import { FixedStepper, startRaf } from './loop';
import { Renderer, lerpCar } from './render';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Stop Safari from scrolling, zooming or showing the magnifier while playing.
for (const type of ['touchmove', 'gesturestart', 'dblclick', 'contextmenu']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}

const renderer = new Renderer($<HTMLCanvasElement>('world'));
const audio = new EngineAudio();
const shiftFlash = $('shift-flash');
const controls = new TouchControls($('wheel'), $('gas'), $('brake'), (dir) => {
  shiftFlash.textContent = dir > 0 ? '▲' : '▼';
  shiftFlash.classList.remove('show');
  void shiftFlash.offsetWidth;
  shiftFlash.classList.add('show');
});

let prev: WorldState = createWorld();
let curr: WorldState = prev;

const hud = {
  speed: $('speed'),
  gear: $('gear'),
  rpmFill: $('rpm-fill'),
  lights: $('shift-lights'),
  throttle: $('in-throttle'),
  brake: $('in-brake'),
  steer: $('in-steer'),
  debug: $('debug'),
};

let lastFrame = performance.now();
let fps = 0;

const stepper = new FixedStepper(SIM_DT, {
  tick() {
    prev = curr;
    curr = stepWorld(curr, [controls.takeInput()]);
  },
  render(alpha) {
    const now = performance.now();
    const dt = (now - lastFrame) / 1000;
    lastFrame = now;
    fps = fps * 0.9 + (dt > 0 ? 1 / dt : 0) * 0.1;
    controls.update(dt);

    const car = lerpCar(prev.cars[0], curr.cars[0], alpha);
    renderer.draw(car);
    audio.update(car.rpm, controls.throttle);

    const rpmFrac = car.rpm / CAR_PARAMS.maxRpm;
    hud.speed.textContent = String(Math.round(car.speed * 3.6));
    hud.gear.textContent = String(car.gear);
    hud.rpmFill.style.width = `${rpmFrac * 100}%`;
    hud.lights.dataset.level = String(Math.max(0, Math.min(5, Math.floor((rpmFrac - 0.7) / 0.05) + 1)));
    hud.throttle.style.height = `${controls.throttle * 100}%`;
    hud.brake.style.height = `${controls.brake * 100}%`;
    hud.steer.style.left = `${50 + controls.steer * 50}%`;
    hud.debug.textContent = `${Math.round(fps)} fps · tick ${curr.tick} · ${Math.round(car.rpm)} rpm`;
  },
});

$('start').addEventListener('pointerup', () => {
  audio.start();
  $('start').hidden = true;
  startRaf(stepper);
});
