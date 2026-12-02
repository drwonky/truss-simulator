import Phaser from 'phaser';
import { MainScene } from '@/render/MainScene';

const TABS = [
  'Template',
  'Geometry',
  'Webs',
  'Supports',
  'Material & Connections',
  'Loads',
  'Results',
  'Checks',
] as const;

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} missing`);
  return e;
}

function setupTabs(): void {
  const strip = el('tab-strip');
  const content = el('tab-content');
  const buttons: HTMLButtonElement[] = [];
  const select = (i: number): void => {
    buttons.forEach((b, j) => b.setAttribute('aria-selected', String(i === j)));
    const name = TABS[i];
    content.innerHTML = '';
    const h = document.createElement('h2');
    h.textContent = name ?? '';
    const p = document.createElement('p');
    p.textContent = `${name} controls will appear here.`;
    content.append(h, p);
  };
  TABS.forEach((name, i) => {
    const b = document.createElement('button');
    b.className = 'tab';
    b.type = 'button';
    b.role = 'tab';
    b.textContent = name;
    b.addEventListener('click', () => select(i));
    strip.append(b);
    buttons.push(b);
  });
  select(0);
}

function setupSplitBar(onResize: () => void): void {
  const bar = el('split-bar');
  const area = el('canvas-area');
  const app = el('app');
  let dragging = false;

  const setHeight = (clientY: number): void => {
    const rect = app.getBoundingClientRect();
    const min = 80;
    const max = rect.height - 160;
    const h = Math.max(min, Math.min(max, clientY - rect.top));
    area.style.flex = `0 0 ${h}px`;
    onResize();
  };
  bar.addEventListener('pointerdown', (e) => {
    dragging = true;
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('dragging');
    e.preventDefault();
  });
  bar.addEventListener('pointermove', (e) => { if (dragging) setHeight(e.clientY); });
  const end = (e: PointerEvent): void => {
    dragging = false;
    bar.classList.remove('dragging');
    if (bar.hasPointerCapture(e.pointerId)) bar.releasePointerCapture(e.pointerId);
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
  bar.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowUp' ? -20 : e.key === 'ArrowDown' ? 20 : 0;
    if (step) {
      setHeight(area.getBoundingClientRect().bottom - app.getBoundingClientRect().top + step);
      e.preventDefault();
    }
  });
}

function start(): void {
  const host = el('game');
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: host,
    backgroundColor: '#f6f1e4',
    scale: { mode: Phaser.Scale.RESIZE, width: host.clientWidth || 800, height: host.clientHeight || 400 },
    input: { activePointers: 3, touch: { capture: true } },
    scene: [MainScene],
  });
  const refresh = (): void => {
    game.scale.resize(host.clientWidth, host.clientHeight);
  };
  setupTabs();
  setupSplitBar(refresh);
  window.addEventListener('resize', refresh);
  new ResizeObserver(refresh).observe(host);
}

start();
