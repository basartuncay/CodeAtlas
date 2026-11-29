import { afterEach, describe, expect, it } from 'vitest';
import { getCachedAnalysis, setCachedAnalysis, type CachedAnalysis } from '../lib/analysis-cache';

const sample = { model: {}, narrative: {}, cachedAt: '2026-01-01T00:00:00.000Z' } as unknown as CachedAnalysis;

afterEach(() => {
  (globalThis as { __codeatlasAnalysisCache?: unknown }).__codeatlasAnalysisCache = undefined;
});

describe('analysis cache', () => {
  it('is empty (null, not undefined) before any run', () => {
    expect(getCachedAnalysis()).toBeNull();
  });

  it('returns what was set, stored on globalThis so separate module graphs share it', () => {
    setCachedAnalysis(sample);
    expect(getCachedAnalysis()).toBe(sample);
    expect((globalThis as { __codeatlasAnalysisCache?: unknown }).__codeatlasAnalysisCache).toBe(sample);
  });
});
