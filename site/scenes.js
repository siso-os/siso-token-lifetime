// Token Lifetime's five pictures, for the page maker in packages/labs-frame. Every figure here is made up by `day` below.
import { mergeLedger, sumTokens } from './merge.mjs';

const EMBER = '#ff6a1a', GOLD = '#ffc24b', ROSE = '#ff2d55';
const MACHINES = [['laptop', EMBER], ['desktop', GOLD], ['build server', ROSE]];
const MONTHS = [['Jan', 31], ['Feb', 28], ['Mar', 31], ['Apr', 30], ['May', 31], ['Jun', 30], ['Jul', 31], ['Aug', 31], ['Sep', 30], ['Oct', 31], ['Nov', 30], ['Dec', 31]];
const noise = (n) => { const v = Math.sin(n * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
const words = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(n >= 1e10 ? 1 : 2)}B` : `${Math.round(n / 1e6)}M`);

// One sample day for the three machines: quiet weekends, a slow climb through the year, some very busy days.
function day(i) {
  const grow = 0.16 + 0.84 * (i / 364) ** 1.5, rest = i % 7 > 4 ? 0.42 : 1, rush = noise(i * 3) > 0.86 ? 1.55 : 1;
  return [0.95, 0.72, 0.6].map((share, m) => Math.round(share * grow * rest * rush * (0.4 + noise(i * 5 + m)) * 1e9));
}

// Quiet days are ember, busy ones run to gold and then white.
const HEAT = [[0, '#c2300c'], [0.3, EMBER], [0.62, GOLD], [1, '#fff3d6']];
function heat(v) {
  const i = Math.max(1, HEAT.findIndex(([at]) => v <= at)), [a, from] = HEAT[i - 1], [b, to] = HEAT[i] ?? HEAT.at(-1), k = Math.min(1, (v - a) / (b - a));
  return `#${[1, 3, 5].map((c) => Math.round(parseInt(from.slice(c, c + 2), 16) * (1 - k) + parseInt(to.slice(c, c + 2), 16) * k).toString(16).padStart(2, '0')).join('')}`;
}

export const front = {
  size: [17, 4.6, 17],
  camera: (aspect) => (aspect < 1.05 ? { yaw: 0.7, pitch: 0.5, zoom: 1.2, y: 0.04 } : { yaw: 0.72, pitch: 0.36, zoom: 1.14, x: 0.19, y: -0.16 }),
  start(s) {
    const say = s.say(), days = [];
    MONTHS.forEach(([name, length], month) => {
      const z = 7.9 - month * 1.44;
      if (month % 3 === 0 || month === 11) s.label(name, { x: -9, y: 0, z: z + 0.3, cls: 'is-dim' });
      for (let d = 0; d < length; d++) {
        const i = days.length, sum = day(i).reduce((a, b) => a + b), v = Math.min(1, sum / 3.1e9);
        days.push({ b: s.box({ x: (d - 15) * 0.54, z, w: 0.4, h: 0.03, d: 0.4, color: heat(v), fade: 0.5, about: i }), h: 0.12 + (sum / 1e9) * 1.35, glow: 0.45 + v * 0.75, on: false, date: `${d + 1} ${name}`, sum });
      }
    });
    let total = 0;
    for (const d of days) { total += d.sum; d.total = total; }
    const tag = s.label('', { cls: 'is-lit' }).show(false);
    let now = 0, reach = 0, playing = true, over = null;
    const go = (to) => {
      now = Math.max(1, Math.min(365, Math.round(to)));
      days.forEach((d, i) => { if (d.on !== i < now) { d.on = i < now; d.b.to(d.on ? { h: d.h, glow: d.glow, fade: 1 } : { h: 0.03, glow: 0, fade: 0.5 }, { speed: 7 }); if (d.on && !s.calm) d.b.set({ glow: 1.6 }).to({ h: d.h, glow: d.glow, fade: 1 }, { speed: 6 }); } });
      const d = days[now - 1];
      say(`${words(d.total)} tokens`, now === 365 ? 'after one year' : `by ${d.date}`);
      bar.set(now);
    };
    const key = s.calm ? null : s.button('Pause', () => { if (playing) stop(); else { playing = true; if (now === 365) reach = 1; key.textContent = 'Pause'; } });
    const stop = () => { playing = false; if (key) key.textContent = 'Play the year'; };
    const bar = s.slider('Day of the sample year', { min: 1, max: 365, value: 1, words: (n) => `${days[n - 1].date}, ${words(days[n - 1].total)} tokens` }, (n) => { stop(); reach = n; go(n); });
    if (s.calm) { stop(); go(365); } else go(1);
    const light = (d, on) => d.b.to({ glow: d.on ? (on ? 1.7 : d.glow) : 0 }, { speed: on ? 24 : 4 });
    let last = null;
    return {
      frame(time, dt) {
        if (playing) { reach = Math.min(365, reach + dt * 46); if (Math.round(reach) !== now) go(reach); if (reach >= 365) stop(); return; }
        // A gleam walks along the finished year.
        const d = now === 365 && dt ? days[Math.floor((time * 60) % 700)] : null;
        if (d === last) return;
        if (last && last !== over) light(last, false);
        if (d) light(d, true);
        last = d;
      },
      hover(b) {
        if (over) light(over, false);
        over = b && days[b.about].on ? days[b.about] : null;
        if (over) { light(over, true); tag.text(`${over.date}: ${words(over.sum)}`).move({ x: over.b.at('x'), y: over.h, z: over.b.at('z') }); }
        tag.show(!!over);
      },
    };
  },
};

export const one = {
  size: [8, 3.4, 5],
  camera: { yaw: 0.3, pitch: 0.42, zoom: 1.08, y: 0.1 },
  start(s) {
    const ledger = s.box({ x: 0, z: 1.4, w: 2.1, h: 0.9, d: 2.1, color: GOLD, glow: 0.35 });
    s.label('Your ledger', { x: 0, y: 0, z: 3.1, cls: 'is-lit' });
    const from = MACHINES.map(([name, color], i) => {
      const at = { x: (i - 1) * 3.1, z: -1.7 }, h = [0.7, 1.3, 2.1][i];
      s.label(name[0].toUpperCase() + name.slice(1), { on: s.box({ ...at, w: 1.35, h, d: 1.35, color, glow: 0.4 }), y: 0.35, cls: 'is-dim' });
      return { ...at, h, color };
    });
    const bits = Array.from({ length: 15 }, (_, i) => ({ b: s.box({ w: 0.26, h: 0.26, d: 0.26, color: from[i % 3].color, glow: 1.1, fade: 0 }), at: i / 15, m: from[i % 3] }));
    return {
      frame(time) {
        for (const { b, at, m } of bits) {
          const t = (time * 0.24 + at) % 1, k = t * t * (3 - 2 * t);
          b.set({ x: m.x * (1 - k), z: m.z + (1.4 - m.z) * k, y: m.h + (1 - m.h) * k + Math.sin(k * Math.PI) * 1.5, fade: s.calm ? 1 : Math.min(1, t * 8, (1 - t) * 10) });
        }
        ledger.set({ h: 0.9 + 0.8 * (1 - Math.exp(-time / 14)), glow: 0.42 + 0.14 * Math.sin(time * 9.05) });
      },
    };
  },
};

export const two = {
  size: [10, 2.9, 3],
  camera: { yaw: 0.42, pitch: 0.42, zoom: 1.22 },
  start(s) {
    s.label('Your ledger', { x: -1.6, y: 2.5, z: -1.2, cls: 'is-lit' });
    s.label('The machine', { x: 0.4, y: 0, z: 3.3, cls: 'is-dim' });
    const cols = Array.from({ length: 16 }, (_, i) => ({ h: 0.6 + noise(i + 3) * 1.5, back: s.box({ z: -1.1, w: 0.5, d: 0.5, color: GOLD, glow: 0.85 }), front: s.box({ z: 1.1, w: 0.5, d: 0.5, color: EMBER, glow: 0.5 }) }));
    return {
      frame(time) {
        cols.forEach(({ h, back, front: f }, i) => {
          const x = 5.6 - ((time * 0.55 + i * 0.7) % 11.2), edge = Math.min(1, (5.6 - x) * 1.6, (x + 5.6) * 1.6);
          back.set({ x, h: h * Math.min(1, edge + 0.05), fade: edge });
          const gone = x < 0.6;
          f.set({ x, h: h * Math.min(1, edge + 0.05), fade: gone ? edge * 0.5 * Math.max(0.35, 1 - (0.6 - x) * 0.3) : edge, ghost: gone ? 1 : 0, glow: 0.75 + Math.max(0, 1 - Math.abs(x - 0.8) * 3) });
        });
      },
    };
  },
};

export const three = {
  size: [7.4, 3.9, 2.4],
  camera: { yaw: 0.42, pitch: 0.34, zoom: 1.05 },
  start(s) {
    const start = [1.5, 2.1, 1.3, 2.3, 1.8], cols = start.map((h, i) => s.box({ x: (i - 2) * 1.5, w: 0.95, h, d: 0.95, color: GOLD, glow: 0.4 }));
    const offer = s.box({ w: 1.25, h: 1, d: 1.25, color: ROSE, ghost: 1, fade: 0 }), tag = s.label('');
    let was = -1;
    const show = (step) => {
      const i = Math.floor(step / 2) % 5, up = step % 2 === 1, x = (i - 2) * 1.5, h = start[i];
      if (step === 0) cols.forEach((c, k) => c.to({ h: start[k], glow: 0.4 }, { speed: 3 }));
      offer.set({ x, h: up ? h + 1.1 : h * 0.55, color: up ? '#fff3d6' : ROSE, fade: 0 }).to({ fade: 1 }, { speed: 9 });
      cols[i].to(up ? { h: h + 1.1, glow: 0.95 } : { glow: 0.75 }, { delay: 0.55, speed: up ? 4 : 9 });
      if (i) cols[i - 1].to({ glow: 0.5 }, { speed: 3 });
      tag.text(up ? 'Bigger: kept' : 'Smaller: refused').move({ x, y: h + 1.25, z: 0 }).el.className = up ? 'is-lit' : '';
    };
    if (s.calm) show(1);
    return { frame(time) { if (s.calm) return; const step = Math.floor(time / 1.9) % 10; if (step !== was) { was = step; show(step); } } };
  },
};

export const play = {
  size: [17, 4.4, 6],
  camera: (aspect) => (aspect < 1.2 ? { yaw: 0.92, pitch: 0.46, zoom: 1.22, y: 0.08 } : { yaw: 0.3, pitch: 0.4, zoom: 1.1, y: 0.16 }),
  start(s) {
    const MOST = 24, FIRST = 18, say = s.say();
    const name = (i) => `2026-01-${String(i + 1).padStart(2, '0')}`;
    const row = (i, tokens) => ({ day: name(i), machine: 'sample', provider: 'sample', account: 'sample', source: 'sample', model: 'sample', tokens });
    const spot = (i, z, color) => s.box({ x: (i - (MOST - 1) / 2) * 0.68, z, w: 0.48, h: 0.04, d: 0.48, color, fade: 0.35, about: i });
    const keep = Array.from({ length: MOST }, (_, i) => spot(i, -1.4, GOLD)), have = Array.from({ length: MOST }, (_, i) => spot(i, 1.4, EMBER));
    s.label('Your ledger', { x: -5.6, y: 2.9, z: -1.4, cls: 'is-lit' });
    s.label('What the machine remembers', { x: 0, y: 0, z: 3.4, cls: 'is-dim' });
    let machine, ledger, next;
    const tall = (rows, i) => (rows.find((r) => r.day === name(i))?.tokens ?? 0) / 4.2e8;
    // The sync the tool does: ask the machine for the days it still has, and merge the answer into the ledger.
    const sync = (note) => {
      const { rows, keptHigher } = mergeLedger(ledger, machine);
      ledger = rows;
      for (let i = 0; i < MOST; i++) {
        const k = tall(ledger, i), m = tall(machine, i);
        if (note === 'gone' && k > m) keep[i].set({ glow: 1.7 });
        keep[i].to({ h: k || 0.04, glow: k ? 0.85 : 0, fade: k ? 1 : 0.35 }, { delay: 0.15 + i * 0.015, speed: 6 });
        have[i].to({ h: m || (k ? k : 0.04), glow: m ? 0.75 : 0, fade: m ? 1 : k ? 0.55 : 0.35, ghost: !m && k ? 1 : 0 }, { delay: i * 0.02, speed: 6 });
      }
      say(`${words(sumTokens(ledger))} kept`, `The machine shows ${words(sumTokens(machine))}.${keptHigher ? ` ${keptHigher} smaller answers refused.` : ''}`, true);
      more.disabled = next >= MOST;
      wipe.disabled = note === 'gone';
    };
    const reset = () => { next = FIRST; ledger = []; machine = Array.from({ length: FIRST }, (_, i) => row(i, Math.round((0.35 + noise(i + 40)) * 9e8))); sync(); };
    const wipe = s.button('Delete old history', () => {
      // Most old days are gone. A few lost only some of their sessions, so they come back smaller.
      machine = machine.filter((r) => +r.day.slice(-2) > next - 4 || +r.day.slice(-2) % 3 === 0).map((r) => (+r.day.slice(-2) > next - 4 ? r : row(+r.day.slice(-2) - 1, Math.round(r.tokens * 0.3))));
      sync('gone');
    }, { main: true });
    const more = s.button('Work another day', () => { machine = [...machine, row(next, Math.round((0.6 + noise(next + 40)) * 9e8))]; next += 1; sync(); });
    s.button('Start again', reset);
    reset();
  },
};
