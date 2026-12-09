export function normalizeVector(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return new Float32Array(vec.length);
  const out = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

export function float32ToBuffer(vec: Float32Array | number[]): Buffer {
  const arr = vec instanceof Float32Array ? vec : new Float32Array(vec);
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
}

export function bufferToFloat32(blob: Uint8Array | Buffer): Float32Array {
  if (blob.byteOffset % 4 === 0 && blob.byteLength % 4 === 0) {
    return new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4);
  }
  const copy = new Uint8Array(blob.byteLength);
  copy.set(blob);
  return new Float32Array(copy.buffer);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function computeNormalizedCentroid(vectors: Float32Array[]): Float32Array {
  if (vectors.length === 0) return new Float32Array(0);
  const dim = vectors[0].length;
  const sum = new Float32Array(dim);
  for (const vec of vectors) {
    for (let i = 0; i < dim; i++) {
      sum[i] += vec[i];
    }
  }
  return normalizeVector(sum);
}

export function updateRunningCentroid(
  currentCentroid: Float32Array,
  currentCount: number,
  nextVec: Float32Array
): Float32Array {
  const dim = nextVec.length;
  if (currentCount <= 0 || currentCentroid.length !== dim) {
    return normalizeVector(nextVec);
  }
  const combined = new Float32Array(dim);
  const weight = Math.min(currentCount, 50);
  for (let i = 0; i < dim; i++) {
    combined[i] = currentCentroid[i] * weight + nextVec[i];
  }
  return normalizeVector(combined);
}

export interface PersonClusterEntry {
  id: number;
  name: string;
  isNamed: boolean;
  centroid: Float32Array;
  faceCount: number;
  coverDetectionId?: number;
}

export class FaceMatcherCache {
  private clusters = new Map<number, PersonClusterEntry>();

  load(entries: PersonClusterEntry[]): void {
    this.clusters.clear();
    for (const entry of entries) {
      this.clusters.set(entry.id, {
        ...entry,
        centroid: normalizeVector(entry.centroid),
      });
    }
  }

  getAll(): PersonClusterEntry[] {
    return [...this.clusters.values()];
  }

  get(id: number): PersonClusterEntry | undefined {
    return this.clusters.get(id);
  }

  upsert(entry: PersonClusterEntry): void {
    this.clusters.set(entry.id, {
      ...entry,
      centroid: normalizeVector(entry.centroid),
    });
  }

  remove(id: number): void {
    this.clusters.delete(id);
  }

  /**
   * Matches an embedding against saved named profiles first, then unnamed clusters.
   */
  findBestMatch(
    rawEmbedding: Float32Array,
    threshold = 0.62
  ): { cluster: PersonClusterEntry; similarity: number } | null {
    const embedding = normalizeVector(rawEmbedding);
    let bestNamed: { cluster: PersonClusterEntry; similarity: number } | null = null;
    let bestUnnamed: { cluster: PersonClusterEntry; similarity: number } | null = null;

    for (const cluster of this.clusters.values()) {
      const sim = cosineSimilarity(embedding, cluster.centroid);
      if (sim < threshold) continue;
      if (cluster.isNamed) {
        if (!bestNamed || sim > bestNamed.similarity) {
          bestNamed = { cluster, similarity: sim };
        }
      } else {
        if (!bestUnnamed || sim > bestUnnamed.similarity) {
          bestUnnamed = { cluster, similarity: sim };
        }
      }
    }

    return bestNamed ?? bestUnnamed;
  }

  /**
   * Finds all unnamed clusters whose centroid matches the saved profile centroid.
   */
  findMatchingUnnamedClusters(
    profileCentroid: Float32Array,
    threshold = 0.62,
    excludeIds?: Set<number>
  ): PersonClusterEntry[] {
    const normProfile = normalizeVector(profileCentroid);
    const matches: PersonClusterEntry[] = [];
    for (const cluster of this.clusters.values()) {
      if (cluster.isNamed) continue;
      if (excludeIds?.has(cluster.id)) continue;
      const sim = cosineSimilarity(normProfile, cluster.centroid);
      if (sim >= threshold) {
        matches.push(cluster);
      }
    }
    return matches;
  }

  recordAssignment(clusterId: number, rawEmbedding: Float32Array): PersonClusterEntry | null {
    const existing = this.clusters.get(clusterId);
    if (!existing) return null;
    const normVec = normalizeVector(rawEmbedding);
    existing.centroid = updateRunningCentroid(
      existing.centroid,
      existing.faceCount,
      normVec
    );
    existing.faceCount += 1;
    return existing;
  }
}

/**
 * Converts cosine recognition distance (1 - cosineSimilarity) to similarity threshold.
 */
export function distanceToSimilarityThreshold(maxDistance: number): number {
  const clampedDist = Math.max(0.05, Math.min(0.95, maxDistance));
  return Number((1 - clampedDist).toFixed(4));
}

export interface EmbeddingClusterItem {
  id: number;
  embedding: Float32Array;
}

export interface EmbeddingClusterGroup {
  centroid: Float32Array;
  detectionIds: number[];
}

/**
 * Clusters embeddings greedily using running normalized centroids within
 * `similarityThreshold`, producing deterministic face groups without re-inference.
 */
export function clusterEmbeddingsGreedy(
  items: EmbeddingClusterItem[],
  similarityThreshold: number
): EmbeddingClusterGroup[] {
  const clusters: Array<{ centroid: Float32Array; count: number; detectionIds: number[] }> =
    [];

  for (const item of items) {
    const normEmb = normalizeVector(item.embedding);
    let bestIdx = -1;
    let bestSim = similarityThreshold;

    for (let i = 0; i < clusters.length; i++) {
      const sim = cosineSimilarity(normEmb, clusters[i].centroid);
      if (sim >= bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      const target = clusters[bestIdx];
      target.centroid = updateRunningCentroid(target.centroid, target.count, normEmb);
      target.count += 1;
      target.detectionIds.push(item.id);
    } else {
      clusters.push({
        centroid: normEmb,
        count: 1,
        detectionIds: [item.id],
      });
    }
  }

  return clusters.map((c) => ({
    centroid: c.centroid,
    detectionIds: c.detectionIds,
  }));
}
