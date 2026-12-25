/** SHA-256, for naming saved files by their content. (`crypto.subtle` isn't there in every
 * frame.) */

const K = new Uint32Array(64);
const START = new Uint32Array(8);
{
  // The first 32 bits of the fractional parts of the square and cube roots of the primes.
  const part = (x: number) => ((x - Math.floor(x)) * 0x1_0000_0000) >>> 0;
  let n = 0;
  for (let p = 2; n < 64; p++) {
    let prime = true;
    for (let d = 2; d * d <= p; d++) if (p % d === 0) prime = false;
    if (!prime) continue;
    if (n < 8) START[n] = part(Math.sqrt(p));
    K[n++] = part(Math.cbrt(p));
  }
}

export function sha256(data: Uint8Array): string {
  const h = Uint32Array.from(START);
  const size = Math.ceil((data.length + 9) / 64) * 64;
  // Only the end needs padding; the rest is read where it is.
  const whole = Math.floor(data.length / 64) * 64;
  const tail = new Uint8Array(size - whole);
  tail.set(data.subarray(whole));
  tail[data.length - whole] = 0x80;
  const bits = new DataView(tail.buffer);
  bits.setUint32(tail.length - 8, Math.floor(data.length / 0x2000_0000));
  bits.setUint32(tail.length - 4, (data.length << 3) >>> 0);

  const w = new Uint32Array(64);
  const block = (from: Uint8Array, at: number) => {
    for (let i = 0; i < 16; i++) {
      const o = at + i * 4;
      w[i] =
        ((from[o] as number) << 24) |
        ((from[o + 1] as number) << 16) |
        ((from[o + 2] as number) << 8) |
        (from[o + 3] as number);
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15] as number;
      const y = w[i - 2] as number;
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      w[i] = ((w[i - 16] as number) + s0 + (w[i - 7] as number) + s1) | 0;
    }
    let [a, b, c, d, e, f, g, last] = h as unknown as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (last + s1 + ((e & f) ^ (~e & g)) + (K[i] as number) + (w[i] as number)) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      last = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, last].forEach((v, i) => {
      h[i] = (h[i] as number) + v;
    });
  };
  for (let at = 0; at < whole; at += 64) block(data, at);
  for (let at = 0; at < tail.length; at += 64) block(tail, at);
  return [...h].map((v) => v.toString(16).padStart(8, "0")).join("");
}
