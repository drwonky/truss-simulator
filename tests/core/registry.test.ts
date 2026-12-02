import { describe, expect, it } from 'vitest';
import { Registry } from '@/core/registry';

interface Item { id: string; label: string }

describe('Registry', () => {
  it('registers and gets entries', () => {
    const r = new Registry<Item>('items');
    const a = { id: 'a', label: 'A' };
    expect(r.register(a)).toBe(a);
    expect(r.get('a')).toBe(a);
    expect(r.has('a')).toBe(true);
    expect(r.has('b')).toBe(false);
    expect(r.get('b')).toBeUndefined();
  });

  it('lists in registration order', () => {
    const r = new Registry<Item>();
    r.register({ id: 'b', label: 'B' });
    r.register({ id: 'a', label: 'A' });
    expect(r.list().map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('throws on duplicate id', () => {
    const r = new Registry<Item>('items');
    r.register({ id: 'a', label: 'A' });
    expect(() => r.register({ id: 'a', label: 'again' })).toThrow(/duplicate id "a"/);
  });

  it('unregisters', () => {
    const r = new Registry<Item>();
    r.register({ id: 'a', label: 'A' });
    expect(r.unregister('a')).toBe(true);
    expect(r.unregister('a')).toBe(false);
    expect(r.has('a')).toBe(false);
    r.register({ id: 'a', label: 'A2' });
    expect(r.get('a')?.label).toBe('A2');
  });
});
