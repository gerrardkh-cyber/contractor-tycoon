// Seeded, reproducible pseudo-random source for the named house job.
//
// Order 014 §4: the new rules are their own module, so they carry their own
// roll rather than reaching into the old engine for one. It is the same
// mulberry32 generator, and it serialises to a single number, which is what
// lets a save replay the time the player was away and arrive where they left.

export interface Rng {
  /** Uniform in [0, 1). */
  next(): number;
  /** Serialisable internal state, for save and restore. */
  getState(): number;
  setState(value: number): void;
}

export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  return {
    next(): number {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    getState: () => s,
    setState(value: number) {
      s = value >>> 0;
    },
  };
}
