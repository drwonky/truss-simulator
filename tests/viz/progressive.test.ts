import { beforeAll, describe, expect, it } from 'vitest';
import { runPipelineCentreLine as runPipeline } from '../centreLine';
import { defaultLoadInputs } from '@/loads';
import { buildVizFrame, registerVizModes, type VizSettings } from '@/viz';

const settings = (over: Partial<VizSettings> = {}): VizSettings => ({
  mode: 'tensionCompression',
  view: 'envelope',
  exaggeration: 'auto',
  showDeflected: false,
  showUndeformedGhost: false,
  showLoads: true,
  showReactions: true,
  showForceLabels: false,
  loadFactor: 0.2,
  selected: null,
  ...over,
});

beforeAll(() => registerVizModes());

describe('VizFrame.failures (progressive analysis)', () => {
  const bolted = runPipeline({
    templateId: 'fink',
    params: {},
    loads: defaultLoadInputs(),
    connection: 'bolted',
    bolt: { diameter: 0.5, perPiece: 1, plateThickness: 0.25 },
  });
  if (!bolted.ok || !bolted.joints) throw new Error('pipeline failed');

  it('carries the sequence of the envelope view; `failure` stays the first event when it is a joint', () => {
    const f = buildVizFrame(bolted.run, bolted.truss, settings(), bolted.joints, bolted.progressive);
    expect(f.failures!.events).toEqual(bolted.progressive.envelope.events);
    expect(f.failures!.status).toBe('collapse');
    const first = f.failures!.events[0]!;
    expect(first.kind).toBe('joint');
    expect(f.failure).toEqual({ node: first.node, members: first.members, atLoadFactor: first.atLoadFactor });
    // the same as the old single-joint answer
    const old = buildVizFrame(bolted.run, bolted.truss, settings(), bolted.joints);
    expect(old.failures).toBeUndefined();
    expect(f.failure!.node).toBe(old.failure!.node);
    expect(f.failure!.atLoadFactor).toBeCloseTo(old.failure!.atLoadFactor, 9);
  });

  it('follows the shown combination: a view of one combination shows that combination\'s sequence', () => {
    for (const id of Object.keys(bolted.progressive.byCombo)) {
      const f = buildVizFrame(bolted.run, bolted.truss, settings({ view: id }), bolted.joints, bolted.progressive);
      expect(f.failures?.events ?? [], id).toEqual(bolted.progressive.byCombo[id]!.events);
    }
    expect(Object.keys(bolted.progressive.byCombo).length).toBeGreaterThan(1);
  });

  it('is independent of the load ramp (the scene decides when to start)', () => {
    const a = buildVizFrame(bolted.run, bolted.truss, settings({ loadFactor: 0.1 }), bolted.joints, bolted.progressive);
    const b = buildVizFrame(bolted.run, bolted.truss, settings({ loadFactor: 1 }), bolted.joints, bolted.progressive);
    expect(a.failures).toEqual(b.failures);
  });

  it('a member failing first (plates, heavy snow) gives failures but no joint `failure`', () => {
    const loads = defaultLoadInputs().map((l) => (l.type === 'snow' ? { ...l, psf: 200 } : l));
    const out = runPipeline({ templateId: 'fink', params: {}, loads });
    if (!out.ok) throw new Error(out.error);
    const f = buildVizFrame(out.run, out.truss, settings(), undefined, out.progressive);
    expect(f.failures!.events[0]!.kind).toBe('member');
    expect(f.failure).toBeUndefined();
  });

  it('a truss that holds has neither', () => {
    const out = runPipeline({ templateId: 'fink', params: {}, loads: defaultLoadInputs() });
    if (!out.ok) throw new Error(out.error);
    const f = buildVizFrame(out.run, out.truss, settings(), undefined, out.progressive);
    expect(f.failures).toBeUndefined();
    expect(f.failure).toBeUndefined();
  });
});
