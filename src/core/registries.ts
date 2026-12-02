import { Registry } from './registry';

type Entry = { id: string };

export const templateRegistry = new Registry<Entry>('templates');
export const lumberRegistry = new Registry<Entry>('lumber');
export const plateRegistry = new Registry<Entry>('plates');
export const snowRegionRegistry = new Registry<Entry>('snowRegions');
export const loadTypeRegistry = new Registry<Entry>('loadTypes');
export const loadProviderRegistry = new Registry<Entry>('loadProviders');
export const connectionRegistry = new Registry<Entry>('connections');
export const checkRegistry = new Registry<Entry>('checks');
export const comboSetRegistry = new Registry<Entry>('comboSets');
export const vizModeRegistry = new Registry<Entry>('vizModes');
export const elementRegistry = new Registry<Entry>('elements');
