// Chance that can be repeated. Every step, input and command gets numbers of its own from the
// seed, so what one of them uses doesn't move the others: a changed line of code changes what
// it touches, not every roll after it.

const mix = (h: number, n: number) => {
  h = Math.imul(h ^ (n | 0), 0x9e3779b1);
  return h ^ (h >>> 15);
};

/** Numbers from 0 to 1 (sfc32), always the same ones for the same three keys. */
export function numbersFor(seed: number, kind: number, step: number, index = 0): () => number {
  let a = mix(mix(0x2f6e2b1, seed), kind);
  let b = mix(mix(a, step), index);
  let c = mix(b, seed ^ step);
  let d = 1;
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}
