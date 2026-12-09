import { describe, expect, it } from 'vitest';
import {
  bufferToFloat32,
  clusterEmbeddingsGreedy,
  computeNormalizedCentroid,
  cosineSimilarity,
  distanceToSimilarityThreshold,
  FaceMatcherCache,
  float32ToBuffer,
} from '../electron/services/faceMatcher.ts';

function makeVec(base: number[], noise = 0): Float32Array {
  const arr = new Float32Array(base.length);
  for (let i = 0; i < base.length; i++) {
    arr[i] = base[i] + (i % 2 === 0 ? noise : -noise);
  }
  return arr;
}

describe('FaceMatcherCache & vector math', () => {
  it('round-trips Float32Array through binary buffers and computes cosine similarity', () => {
    const vec = new Float32Array([0.6, 0.8, 0.0, -0.2]);
    const buf = float32ToBuffer(vec);
    const back = bufferToFloat32(buf);

    expect(back.length).toBe(4);
    expect(cosineSimilarity(vec, back)).toBeCloseTo(1, 5);
  });

  it('prioritizes saved named profiles and detects matching unnamed clusters for merge', () => {
    const aliceVec = makeVec([1, 0, 0, 0]);
    const bobVec = makeVec([0, 1, 0, 0]);

    const cache = new FaceMatcherCache();
    cache.load([
      {
        id: 1,
        name: 'Person 1',
        isNamed: false,
        centroid: aliceVec,
        faceCount: 3,
      },
      {
        id: 2,
        name: 'Alice',
        isNamed: true,
        centroid: makeVec([0.99, 0.05, 0, 0]),
        faceCount: 2,
      },
      {
        id: 3,
        name: 'Person 2',
        isNamed: false,
        centroid: bobVec,
        faceCount: 1,
      },
    ]);

    const match = cache.findBestMatch(makeVec([0.98, 0.02, 0, 0]), 0.62);
    expect(match?.cluster.id).toBe(2);
    expect(match?.cluster.isNamed).toBe(true);

    // Unnamed cluster 1 matches Alice's centroid, cluster 3 (Bob) does not
    const toMerge = cache.findMatchingUnnamedClusters(aliceVec, 0.62);
    expect(toMerge.map((c) => c.id)).toEqual([1]);

    const combined = computeNormalizedCentroid([aliceVec, makeVec([0.95, 0.1, 0, 0])]);
    expect(cosineSimilarity(combined, aliceVec)).toBeGreaterThan(0.99);
  });

  it('converts recognition distance to similarity and clusters embeddings greedily', () => {
    expect(distanceToSimilarityThreshold(0.58)).toBeCloseTo(0.42, 4);
    expect(distanceToSimilarityThreshold(0.2)).toBeCloseTo(0.8, 4);

    const clusters = clusterEmbeddingsGreedy(
      [
        { id: 10, embedding: new Float32Array([1, 0, 0, 0]) },
        { id: 11, embedding: new Float32Array([0.96, 0.12, 0, 0]) },
        { id: 12, embedding: new Float32Array([0, 1, 0, 0]) },
      ],
      distanceToSimilarityThreshold(0.35)
    );
    expect(clusters).toHaveLength(2);
    expect(clusters[0].detectionIds).toEqual([10, 11]);
    expect(clusters[1].detectionIds).toEqual([12]);
  });
});
