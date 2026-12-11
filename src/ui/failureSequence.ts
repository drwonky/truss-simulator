/**
 * The failure sequence of the progressive analysis, in plain words: which joint lets go or which
 * member breaks, in order, at what share of the full load, and whether the truss then stands or
 * collapses. Joints are named by panel point number, members by their display name (C2-3, W1-7).
 */
import type { ProgressiveAnalysis, ProgressiveEvent, ProgressiveResults } from '@/design/progressive';
import type { TrussModel } from '@/model/types';
import { memberName } from '@/model/numbering';
import { isSteelSection } from '@/steel/catalog';
import { el } from './dom';

const pct = (v: number): string => `${Math.max(1, Math.round(v * 100))}%`;

/** One line for one event, e.g. "Joint 6 lets go of C5-6 + C6-7 at 38% load (bolts crush the wood: 2,642 lb vs 1,014 lb)". */
export function describeEvent(e: ProgressiveEvent, truss: TrussModel | null): string {
  const names = e.members.map((m) => memberName(truss, m)).join(' + ');
  const load = `${pct(e.atLoadFactor)} load`;
  if (e.kind === 'joint') {
    const point = truss?.nodes.find((n) => n.id === e.node)?.point ?? e.node ?? '?';
    return e.cause === 'weld' ? `Joint ${point}: the weld of ${names} fails at ${load} (${e.reason})` : `Joint ${point} lets go of ${names} at ${load} (${e.reason})`;
  }
  const steel = e.members.some((m) => isSteelSection(truss?.members.find((x) => x.id === m)?.section ?? ''));
  if (steel) {
    const how = e.cause === 'bending' ? 'yields in bending (plastic hinge)' : e.cause === 'tension' ? 'yields in tension' : 'buckles';
    return `${names} ${how} at ${load} (${e.reason.replace(/^[a-z]+: /, '')})`;
  }
  const how = e.cause === 'bending' ? 'breaks in bending' : e.cause === 'tension' ? 'snaps in tension' : 'crushes in compression';
  return `${names} ${how} at ${load} (${e.reason.replace(/^[a-z]+: /, '')})`;
}

/** The closing line: what is left. */
export function describeOutcome(a: ProgressiveAnalysis): string {
  if (a.status === 'stable') return 'The truss stays up, damaged: what is left carries the full load.';
  if (a.collapse === 'sag') return 'The truss collapses: what is left sags past half the span.';
  if (a.collapse === 'cascade') return 'The truss collapses: the failures keep spreading.';
  return 'The truss collapses: what is left is a mechanism and cannot stand.';
}

export interface FailureSequence {
  update(progressive: ProgressiveResults | null, truss: TrussModel | null): void;
  destroy(): void;
}

export function createFailureSequence(container: HTMLElement): FailureSequence {
  const root = el('div', { class: 'ui-failures', 'aria-label': 'Failure sequence' });
  container.append(root);
  return {
    update(progressive, truss) {
      root.replaceChildren();
      const seq = progressive?.envelope;
      if (!seq || seq.events.length === 0) {
        root.hidden = true;
        return;
      }
      root.hidden = false;
      root.append(el('h3', {}, 'Failure sequence'));
      root.append(
        el('p', { class: 'ui-failures-note' }, `As the load grows to its full value (combination ${seq.combo}), this is what gives way, in order:`),
      );
      const list = el('ol', { class: 'ui-failures-list' });
      for (const e of seq.events) list.append(el('li', { class: e.kind }, describeEvent(e, truss)));
      root.append(list);
      root.append(el('p', { class: seq.status === 'collapse' ? 'ui-failures-outcome collapse' : 'ui-failures-outcome' }, `→ ${describeOutcome(seq)}`));
    },
    destroy() {
      root.remove();
    },
  };
}
