/** Generic registry of self-describing entries keyed by `id`. */
export class Registry<T extends { id: string }> {
  private readonly items = new Map<string, T>();

  constructor(readonly name = 'registry') {}

  register(item: T): T {
    if (this.items.has(item.id)) {
      throw new Error(`${this.name}: duplicate id "${item.id}"`);
    }
    this.items.set(item.id, item);
    return item;
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  list(): T[] {
    return [...this.items.values()];
  }

  unregister(id: string): boolean {
    return this.items.delete(id);
  }
}
