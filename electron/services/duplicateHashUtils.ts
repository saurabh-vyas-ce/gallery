/**
 * Computes a 64-bit horizontal difference hash (dHash) from a 9x8 grayscale pixel buffer.
 * Returns a 16-character lowercase hex string.
 */
export function computeDHashFromGray9x8(pixels: Uint8Array | Buffer): string {
  if (pixels.length < 72) {
    throw new Error(`Expected at least 72 grayscale bytes (9x8), got ${pixels.length}`);
  }

  let hi = 0;
  let lo = 0;

  for (let y = 0; y < 8; y++) {
    const rowOffset = y * 9;
    for (let x = 0; x < 8; x++) {
      const bit = pixels[rowOffset + x] > pixels[rowOffset + x + 1] ? 1 : 0;
      const bitIndex = y * 8 + x;
      if (bitIndex < 32) {
        hi = ((hi << 1) | bit) >>> 0;
      } else {
        lo = ((lo << 1) | bit) >>> 0;
      }
    }
  }

  return `${hi.toString(16).padStart(8, '0')}${lo.toString(16).padStart(8, '0')}`;
}

function popcount32(x: number): number {
  let n = x >>> 0;
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return ((((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24) & 0xff;
}

/**
 * Returns the Hamming distance (0..64) between two 16-char 64-bit hex hashes.
 */
export function hammingDistanceHex64(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64;
  const hiA = parseInt(a.slice(0, 8), 16) >>> 0;
  const hiB = parseInt(b.slice(0, 8), 16) >>> 0;
  const loA = parseInt(a.slice(8, 16), 16) >>> 0;
  const loB = parseInt(b.slice(8, 16), 16) >>> 0;
  return popcount32(hiA ^ hiB) + popcount32(loA ^ loB);
}

export interface DHashClusterInput {
  id: number;
  dhash: string;
  fileHash?: string;
}

export interface DHashCluster<T extends DHashClusterInput> {
  items: T[];
  maxDistance: number;
}

/**
 * Clusters visually similar items within `maxDistance` Hamming distance using
 * exact-hash deduplication, multi-band pigeonhole indexing on pre-decoded 32-bit
 * halves, and bounded leader refinement for large chained components.
 */
export function clusterSimilarDHashes<T extends DHashClusterInput>(
  items: T[],
  maxDistance: number
): DHashCluster<T>[] {
  const n = items.length;
  if (n < 2) return [];
  const clampedMax = Math.max(0, Math.min(15, Math.floor(maxDistance)));

  // Deduplicate identical 64-bit hashes first so thousands of identical dHashes
  // only take O(1) slot in multi-band buckets instead of O(k^2) comparisons.
  const uniqueMap = new Map<string, number>();
  const uniqueItems: T[][] = [];
  const hiArr: number[] = [];
  const loArr: number[] = [];

  for (let i = 0; i < n; i++) {
    const item = items[i];
    const hash = item.dhash;
    if (hash.length !== 16) continue;
    let uIdx = uniqueMap.get(hash);
    if (uIdx === undefined) {
      uIdx = uniqueItems.length;
      uniqueMap.set(hash, uIdx);
      uniqueItems.push([item]);
      hiArr.push(parseInt(hash.slice(0, 8), 16) >>> 0);
      loArr.push(parseInt(hash.slice(8, 16), 16) >>> 0);
    } else {
      uniqueItems[uIdx].push(item);
    }
  }

  const m = uniqueItems.length;
  if (m === 0) return [];

  const hi = Uint32Array.from(hiArr);
  const lo = Uint32Array.from(loArr);
  const uniqueHashes = Array.from(uniqueMap.keys());

  const parent = new Int32Array(m);
  const rank = new Uint8Array(m);
  for (let i = 0; i < m; i++) parent[i] = i;

  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) {
      parent[ra] = rb;
    } else if (rank[ra] > rank[rb]) {
      parent[rb] = ra;
    } else {
      parent[rb] = ra;
      rank[ra]++;
    }
  };

  if (m > 1) {
    // Adaptive band width guarantees zero false negatives via pigeonhole principle:
    // bands > maxDistance => identical in at least one band.
    const charsPerBand = clampedMax <= 3 ? 4 : clampedMax <= 7 ? 2 : 1;
    const numBands = 16 / charsPerBand;
    const bandBuckets = Array.from({ length: numBands }, () => new Map<string, number[]>());

    for (let i = 0; i < m; i++) {
      const hash = uniqueHashes[i];
      const hiI = hi[i];
      const loI = lo[i];

      for (let b = 0; b < numBands; b++) {
        const start = b * charsPerBand;
        const key = hash.slice(start, start + charsPerBand);
        const bucket = bandBuckets[b].get(key);
        if (bucket) {
          for (let k = 0; k < bucket.length; k++) {
            const j = bucket[k];
            if (find(i) === find(j)) continue;
            const dist = popcount32(hiI ^ hi[j]) + popcount32(loI ^ lo[j]);
            if (dist <= clampedMax) {
              union(i, j);
            }
          }
          bucket.push(i);
        } else {
          bandBuckets[b].set(key, [i]);
        }
      }
    }
  }

  const componentsMap = new Map<number, number[]>();
  for (let u = 0; u < m; u++) {
    const root = find(u);
    let comp = componentsMap.get(root);
    if (!comp) {
      comp = [];
      componentsMap.set(root, comp);
    }
    comp.push(u);
  }

  // Refine large chained components via leader-centered clustering so transitive chains
  // cannot collapse unrelated photos into mega-clusters.
  const refinedGroups: number[][] = [];
  for (const comp of componentsMap.values()) {
    if (comp.length <= 4) {
      refinedGroups.push(comp);
      continue;
    }

    const ordered = [...comp].sort((a, b) => uniqueItems[b].length - uniqueItems[a].length);
    const assigned = new Uint8Array(ordered.length);
    for (let i = 0; i < ordered.length; i++) {
      if (assigned[i]) continue;
      assigned[i] = 1;
      const seedU = ordered[i];
      const seedHi = hi[seedU];
      const seedLo = lo[seedU];
      const subGroup = [seedU];
      for (let j = i + 1; j < ordered.length; j++) {
        if (assigned[j]) continue;
        const candU = ordered[j];
        const dist = popcount32(seedHi ^ hi[candU]) + popcount32(seedLo ^ lo[candU]);
        if (dist <= clampedMax) {
          assigned[j] = 1;
          subGroup.push(candU);
        }
      }
      refinedGroups.push(subGroup);
    }
  }

  const clusters: DHashCluster<T>[] = [];
  for (const subGroup of refinedGroups) {
    const group: T[] = [];
    for (let k = 0; k < subGroup.length; k++) {
      const bucketItems = uniqueItems[subGroup[k]];
      for (let t = 0; t < bucketItems.length; t++) {
        group.push(bucketItems[t]);
      }
    }
    if (group.length < 2) continue;

    // Skip groups that consist solely of identical exact binary duplicates
    const firstFileHash = group[0].fileHash;
    if (firstFileHash && group.every((item) => item.fileHash === firstFileHash)) {
      continue;
    }

    let maxPairDist = 0;
    const sampleLimit = Math.min(subGroup.length, 24);
    for (let i = 0; i < sampleLimit; i++) {
      const ui = subGroup[i];
      for (let j = i + 1; j < sampleLimit; j++) {
        const uj = subGroup[j];
        const d = popcount32(hi[ui] ^ hi[uj]) + popcount32(lo[ui] ^ lo[uj]);
        if (d > maxPairDist) maxPairDist = d;
      }
    }

    clusters.push({
      items: group,
      maxDistance: maxPairDist,
    });
  }

  return clusters;
}
