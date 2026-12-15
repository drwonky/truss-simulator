/**
 * The 2D / 3D switch of the canvas area, and the handle the rest of the app talks to. This file is
 * small and loaded with the app; the Three.js code (view3d.ts) and the scene builders are imported
 * the first time 3D is shown.
 *
 *   const view3d = createView3D(area, { pause2D, resume2D });
 *   view3d.update(feed);                               // after every recompute
 *   view3d.select(memberId);                           // member selected in a table
 *   view3d.setBuildingExtras({ footings, bracing, connectors, reactions });
 *   view3d.setSeismicResponse({ periodS, driftIn: { transverse, longitudinal } } | null);
 */
import type { DesignFeed } from './adapter';
import { DEFAULT_ROOF_COVERING, type RoofCoveringInput } from './roofCovering';
import type { BuildingExtras } from './sceneModel';
import type { SeismicResponse } from './shake';
import type { View3D } from './view3d';
import './view3d.css';

export type { DesignFeed } from './adapter';
export type { BuildingExtras, SceneInput } from './sceneModel';
export type { RoofCoveringInput } from './roofCovering';
export type { SeismicResponse, ShakeDirection } from './shake';

export type ViewMode = '2d' | '3d';

export interface ViewModeHooks {
  /** 3D is shown: stop the 2D canvas (pause its loop) and hide it. */
  pause2D(): void;
  /** Back to 2D: show the canvas and resume its loop. */
  resume2D(): void;
}

export interface View3DHandle {
  readonly mode: ViewMode;
  setMode(mode: ViewMode): Promise<void>;
  /** The design after a recompute; the 3D scene is rebuilt (throttled) while 3D is shown, else when it next is. */
  update(feed: DesignFeed): void;
  /** Highlight a truss member by id (null clears). */
  select(id: string | null): void;
  /** Foundation, bracing and connectors from the building design (null: the placeholders). */
  setBuildingExtras(extras: BuildingExtras | null): void;
  /** The roof covering drawn over the trusses (a loaded design); the toolbar shows it. */
  setRoofCovering(c: RoofCoveringInput): void;
  /** Called when the user picks another covering or colour in the 3D toolbar. */
  onRoofCoveringChange(cb: (c: RoofCoveringInput) => void): void;
  /** Seismic response for the shake animation (null: no seismic loads, the Shake button is disabled). */
  setSeismicResponse(resp: SeismicResponse | null): void;
  /** The scene model of the current design and building extras as plain data (works without WebGL; a test hook). Null before the first design. */
  sceneModel(): Promise<import('./sceneModel').SceneModel | null>;
  /** Draw calls and triangles of a frame with the layers as they are now, and which layers are on (a test and tuning hook); null while 3D is not shown. */
  renderStats(): { layers: Record<string, boolean>; calls: number; triangles: number } | null;
  destroy(): void;
}

const STORAGE_KEY = 'truss-simulator.viewMode';
const THROTTLE_MS = 150;
const NO_WEBGL = 'The 3D view needs WebGL, which this browser or device does not provide. Staying in 2D.';

function readMode(): ViewMode {
  try {
    return localStorage.getItem(STORAGE_KEY) === '3d' ? '3d' : '2d';
  } catch {
    return '2d';
  }
}

function saveMode(mode: ViewMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    /* private mode: the choice just is not remembered */
  }
}

/** Whether a WebGL context can be created at all (checked before the Three.js code is loaded). */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

export function createView3D(area: HTMLElement, hooks: ViewModeHooks): View3DHandle {
  let roof: RoofCoveringInput = { ...DEFAULT_ROOF_COVERING };
  let roofListener: (c: RoofCoveringInput) => void = () => undefined;
  let mode: ViewMode = '2d';
  let view: View3D | null = null;
  let feed: DesignFeed | null = null;
  let extras: BuildingExtras | null = null;
  let response: SeismicResponse | null = null;
  let selected: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy: Promise<void> | null = null;
  let toScene: ((f: DesignFeed) => import('./sceneModel').SceneInput) | null = null;

  const host = document.createElement('div');
  host.className = 'v3-host';
  host.hidden = true;
  const sw = document.createElement('div');
  sw.className = 'v3-switch';
  sw.setAttribute('role', 'group');
  sw.setAttribute('aria-label', 'View mode');
  const buttons = (['2d', '3d'] as const).map((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'v3-mode';
    b.textContent = m === '2d' ? '2D' : '3D';
    b.dataset.mode = m;
    b.addEventListener('click', () => void setMode(m));
    sw.append(b);
    return b;
  });
  const note = document.createElement('p');
  note.className = 'v3-note';
  note.setAttribute('role', 'status');
  note.hidden = true;
  area.append(host, sw, note);

  const sync = (): void => {
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    area.classList.toggle('mode-3d', mode === '3d');
  };
  const say = (text: string | null): void => {
    note.textContent = text ?? '';
    note.hidden = text === null;
  };
  sync();

  const push = (): void => {
    timer = undefined;
    if (mode === '3d' && view && feed && toScene) view.setInput(toScene(feed));
  };

  async function enter3D(): Promise<void> {
    if (!webglAvailable()) {
      say(NO_WEBGL);
      saveMode('2d');
      return;
    }
    say(null);
    host.hidden = false;
    let mod: typeof import('./view3d');
    let adapter: typeof import('./adapter');
    try {
      [mod, adapter] = await Promise.all([import('./view3d'), import('./adapter')]);
      if (!view) {
        view = new mod.View3D(host, (c) => {
          roof = c;
          roofListener(c);
        });
        view.setRoofCovering(roof);
        view.setBuildingExtras(extras);
        view.setSeismicResponse(response);
        view.setSelected(selected);
      }
    } catch (e) {
      host.hidden = true;
      say(e instanceof Error && e.name === 'WebGLUnavailableError' ? NO_WEBGL : 'The 3D view could not start. Staying in 2D.');
      saveMode('2d');
      return;
    }
    toScene = adapter.sceneInputFromDesign;
    mode = '3d';
    saveMode('3d');
    hooks.pause2D();
    sync();
    if (feed) view.setInput(toScene(feed));
    view.setActive(true);
  }

  function leave3D(): void {
    mode = '2d';
    saveMode('2d');
    view?.setActive(false);
    host.hidden = true;
    sync();
    hooks.resume2D();
  }

  function setMode(next: ViewMode): Promise<void> {
    // Serialize: a second click while the first import is still loading waits for it.
    busy = (busy ?? Promise.resolve()).then(async () => {
      if (next === mode) return;
      if (next === '3d') await enter3D();
      else leave3D();
    });
    return busy;
  }

  if (readMode() === '3d') void setMode('3d');

  return {
    get mode() {
      return mode;
    },
    setMode,
    update(f) {
      feed = f;
      if (mode === '3d' && timer === undefined) timer = setTimeout(push, THROTTLE_MS);
    },
    select(id) {
      selected = id;
      view?.setSelected(id);
    },
    setBuildingExtras(x) {
      extras = x;
      view?.setBuildingExtras(x);
    },
    setRoofCovering(c) {
      roof = { ...c };
      view?.setRoofCovering(roof);
    },
    onRoofCoveringChange(cb) {
      roofListener = cb;
    },
    setSeismicResponse(r) {
      response = r;
      view?.setSeismicResponse(r);
    },
    renderStats() {
      return mode === '3d' && view ? view.renderStats() : null;
    },
    async sceneModel() {
      if (!feed) return null;
      const [adapter, scene] = await Promise.all([import('./adapter'), import('./sceneModel')]);
      return scene.buildSceneModel({ ...adapter.sceneInputFromDesign(feed), ...(extras ? { extras } : {}), roofCovering: roof });
    },
    destroy() {
      clearTimeout(timer);
      view?.dispose();
      view = null;
      host.remove();
      sw.remove();
      note.remove();
    },
  };
}
