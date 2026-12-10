/* REW map: shared by server (collision, hit detection) and client (collision, rendering).
   Layout is generated deterministically and is 180-degree rotationally symmetric,
   so BLUE (low x/z corner) and RED (high x/z corner) have identical routes and cover. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.REWMap = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const N = 21, CELL = 3, WALL_H = 3, PR = 0.32, WORLD = N * CELL;

  function rng(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const BLUE_ROOMS = [[1, 1], [3, 1], [1, 3], [3, 3], [5, 1], [1, 5]];
  const BLUE_OPEN = [[2, 1], [1, 2], [3, 2], [2, 3], [4, 1], [1, 4]];

  function generate(seed) {
    const r = rng(seed);
    const g = Array.from({ length: N }, () => new Array(N).fill(0));
    for (let i = 0; i < N; i++) { g[0][i] = g[N - 1][i] = g[i][0] = g[i][N - 1] = 1; }
    for (let y = 2; y < N - 1; y += 2) for (let x = 2; x < N - 1; x += 2) g[y][x] = 1; // pillars
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
      if ((x % 2) !== (y % 2) && r() < 0.3) { g[y][x] = 1; g[N - 1 - y][N - 1 - x] = 1; }
    }
    for (const [x, y] of BLUE_OPEN) { g[y][x] = 0; g[N - 1 - y][N - 1 - x] = 0; }
    // connectivity: every open cell must be reachable from the blue spawn; red must be reachable too
    const seen = Array.from({ length: N }, () => new Array(N).fill(false));
    const st = [[1, 1]]; seen[1][1] = true;
    while (st.length) {
      const [x, y] = st.pop();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < N && ny < N && !g[ny][nx] && !seen[ny][nx]) { seen[ny][nx] = true; st.push([nx, ny]); }
      }
    }
    let rooms = 0, reached = 0;
    for (let y = 1; y < N; y += 2) for (let x = 1; x < N; x += 2) { rooms++; if (seen[y][x]) reached++; }
    if (!seen[N - 2][N - 2] || reached < rooms) return generate(seed + 1);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!g[y][x] && !seen[y][x]) g[y][x] = 1;
    return g;
  }

  const grid = generate(20260101);
  const toWorld = ([x, y]) => [(x + 0.5) * CELL, (y + 0.5) * CELL];
  const spawns = {
    blue: BLUE_ROOMS.map(toWorld),
    red: BLUE_ROOMS.map(([x, y]) => toWorld([N - 1 - x, N - 1 - y]))
  };

  const isWall = (cx, cz) => cx < 0 || cz < 0 || cx >= N || cz >= N || grid[cz][cx] === 1;

  function blocked(x, z, r) {
    const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL);
    const z0 = Math.floor((z - r) / CELL), z1 = Math.floor((z + r) / CELL);
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) if (isWall(i, j)) return true;
    return false;
  }

  function move(x, z, dx, dz, r) {
    if (!blocked(x + dx, z, r)) x += dx;
    if (!blocked(x, z + dz, r)) z += dz;
    return [x, z];
  }

  // Distance along a ray to the first wall/floor (or max). o, d are [x,y,z]; d is normalised.
  function rayWall(o, d, max) {
    for (let t = 0; t < max; t += 0.05) {
      const y = o[1] + d[1] * t;
      if (y < 0) return t;
      if (y > WALL_H) { if (d[1] >= 0) return max; continue; }
      if (isWall(Math.floor((o[0] + d[0] * t) / CELL), Math.floor((o[2] + d[2] * t) / CELL))) return t;
    }
    return max;
  }

  return { N, CELL, WALL_H, PR, WORLD, grid, spawns, isWall, blocked, move, rayWall };
});
