// Roboto semibold advances in em, including tracking-tight (-0.025em).
// This is the initial estimate until the browser can measure its actual font.
const advances: Readonly<Partial<Record<string, number>>> = {
  A: 0.642, B: 0.610, C: 0.629, D: 0.626, E: 0.539, F: 0.525, G: 0.657,
  H: 0.683, I: 0.263, J: 0.532, K: 0.609, L: 0.516, M: 0.850, N: 0.683,
  O: 0.664, P: 0.617, Q: 0.664, R: 0.610, S: 0.585, T: 0.590, U: 0.632,
  V: 0.624, W: 0.853, X: 0.608, Y: 0.590, Z: 0.580,
  a: 0.512, b: 0.537, c: 0.496, d: 0.538, e: 0.513, f: 0.330, g: 0.544,
  h: 0.533, i: 0.235, j: 0.230, k: 0.503, l: 0.235, m: 0.844, n: 0.534,
  o: 0.541, p: 0.537, q: 0.540, r: 0.335, s: 0.489, t: 0.311, u: 0.533,
  v: 0.476, w: 0.713, x: 0.481, y: 0.472, z: 0.481,
};

export function estimateLongestWordEm(title: string): number {
  let longest = 0;
  for (const word of title.normalize("NFD").replace(/\p{M}/gu, "").split(/[ \t\r\n\f]+/)) {
    let width = 0;
    for (const char of word) width += advances[char] ?? 1.25;
    longest = Math.max(longest, width);
  }
  // Allow for kerning differences and keep the CSS divisor positive for empty titles.
  return Math.max(1, Math.ceil(longest * 1020) / 1000);
}
