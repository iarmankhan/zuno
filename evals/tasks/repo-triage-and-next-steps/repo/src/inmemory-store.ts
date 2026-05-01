export class FlagStore {
  #flags = new Map<string, boolean>();

  replaceAll(flags: ReadonlyArray<{ readonly key: string; readonly enabled: boolean }>): void {
    this.#flags.clear();
    for (const flag of flags) {
      this.#flags.set(flag.key, flag.enabled);
    }
  }

  get(key: string): boolean | undefined {
    return this.#flags.get(key);
  }

  keys(): readonly string[] {
    return [...this.#flags.keys()];
  }
}
