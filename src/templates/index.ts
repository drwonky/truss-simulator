import { templateRegistry } from '@/core/registries';
import { aFrame } from './aFrame';
import { attic } from './attic';
import { dualPitch } from './dualPitch';
import { fan } from './fan';
import { fink } from './fink';
import { gambrel } from './gambrel';
import { howe, pratt } from './panelTruss';
import { kingPost } from './kingPost';
import { mono } from './mono';
import { queenPost } from './queenPost';
import { scissor } from './scissor';
import type { Template } from './types';

export * from './types';
export * from './schema';
export { defineTemplate, commonParams, withCentreLineConvention } from './common';
export { kingPost, queenPost, fink, howe, pratt, fan, scissor, mono, dualPitch, gambrel, attic, aFrame };

/** Every built-in template, in catalog order. */
export const builtInTemplates: readonly Template[] = [kingPost, queenPost, fink, howe, pratt, fan, scissor, mono, dualPitch, gambrel, attic, aFrame];

export function getTemplate(id: string): Template | undefined {
  return builtInTemplates.find((t) => t.id === id);
}

/** Register the built-in templates in templateRegistry. Safe to call more than once. */
export function registerTemplates(): void {
  for (const t of builtInTemplates) {
    if (!templateRegistry.has(t.id)) templateRegistry.register(t);
  }
}
