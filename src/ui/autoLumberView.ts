import type { AutoLumberResult } from '@/app/autoLumber';
import { AUTO_ROLES, AUTO_ROLE_NAME } from '@/app/autoLumber';
import { el } from './dom';

/** What the automatic lumber selection chose and why each role stopped there (Template tab and Checks tab). */
export function renderAutoLumber(r: AutoLumberResult | null | undefined, title = 'Chosen automatically'): HTMLElement | null {
  if (!r) return null;
  const box = el('div', { class: `ui-auto${r.ok && !r.error ? '' : ' fails'}`, 'data-testid': 'auto-lumber' });
  if (r.error) {
    box.append(el('p', { class: 'ui-auto-summary' }, r.error));
    return box;
  }
  box.append(el('p', { class: 'ui-auto-summary' }, r.ok ? r.summary : r.summary));
  if (r.ok) {
    const list = el('ul', { class: 'ui-auto-roles', 'aria-label': title });
    for (const role of AUTO_ROLES) {
      const x = r.roles[role];
      list.append(el('li', {}, `${AUTO_ROLE_NAME[role]}: ${x.label}, CSI ${x.csi.toFixed(2)}; ${x.why}.`));
    }
    box.append(list);
  }
  for (const n of r.notes) if (r.ok || n !== r.summary) box.append(el('p', { class: 'ui-auto-note' }, n));
  return box;
}
