import {nmse, pilot, j0} from './phy_channel.js';
import {zc, orbit} from './phy_orbit.js';
import {bistatic, beam} from './phy_sensing.js';

export {nmse, pilot, j0, zc, orbit, bistatic, beam};
const solvers = {nmse, pilot, zc, orbit, bistatic, beam};

export function simulate(id, p) {
  return solvers[id](p);
}

export function parameters(lab, preset) {
  const p = Object.fromEntries(lab.controls.map(c => [c.key, c.value]));
  if (lab.seed != null) p.seed = lab.seed;
  return Object.assign(p, lab.presets.find(t => t.id === preset)?.values);
}
