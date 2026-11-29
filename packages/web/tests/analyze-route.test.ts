import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const analyzeRepository = vi.fn();
const synthesizeFindings = vi.fn();
const validateFindings = vi.fn();
vi.mock('@codeatlas/engine', () => ({ analyzeRepository }));
vi.mock('@codeatlas/llm-synthesis', () => ({ synthesizeFindings, validateFindings }));

async function loadRoute(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  return import('../app/api/analyze/route');
}
const post = (headers: Record<string, string> = {}) =>
  new Request('http://x/api/analyze', { method: 'POST', headers });

beforeEach(() => {
  analyzeRepository.mockReset().mockResolvedValue({ m: 1 });
  synthesizeFindings.mockReset().mockResolvedValue('raw');
  validateFindings.mockReset().mockReturnValue({ ok: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  const g = globalThis as Record<string, unknown>;
  g.__codeatlasAnalysisCache = undefined;
  g.__codeatlasAnalysisInFlight = undefined;
});

describe('GET /api/analyze', () => {
  it('404s before any run', async () => {
    const { GET } = await loadRoute();
    expect((await GET()).status).toBe(404);
  });
});

describe('POST /api/analyze', () => {
  it('runs the pipeline, validates against the model, and GET then returns it', async () => {
    const { POST, GET } = await loadRoute();
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(validateFindings).toHaveBeenCalledWith('raw', { m: 1 });
    const body = await res.json();
    expect(body).toMatchObject({ model: { m: 1 }, narrative: { ok: true } });
    expect(await (await GET()).json()).toEqual(body);
  });

  it('rejects a missing or wrong token without calling the LLM, accepts the right one', async () => {
    const { POST } = await loadRoute({ CODEATLAS_ANALYZE_TOKEN: 's3cret' });
    expect((await POST(post())).status).toBe(401);
    expect((await POST(post({ 'x-codeatlas-token': 'nope' }))).status).toBe(401);
    expect(synthesizeFindings).not.toHaveBeenCalled();
    expect((await POST(post({ 'x-codeatlas-token': 's3cret' }))).status).toBe(200);
  });

  it('returns cached result with 429 + Retry-After inside the cooldown, without a second LLM call', async () => {
    const { POST } = await loadRoute({ CODEATLAS_ANALYZE_COOLDOWN_SECONDS: '600' });
    await POST(post());
    const res = await POST(post());
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(synthesizeFindings).toHaveBeenCalledTimes(1);
  });

  it('runs again once the cooldown is zero', async () => {
    const { POST } = await loadRoute({ CODEATLAS_ANALYZE_COOLDOWN_SECONDS: '0' });
    await POST(post());
    expect((await POST(post())).status).toBe(200);
    expect(synthesizeFindings).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight run between concurrent callers', async () => {
    const { POST } = await loadRoute();
    const [a, b] = await Promise.all([POST(post()), POST(post())]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(synthesizeFindings).toHaveBeenCalledTimes(1);
  });

  it('returns a generic 500 (no error details leaked) and clears the in-flight lock on failure', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    synthesizeFindings.mockRejectedValueOnce(new Error('sk-secret-key leaked'));
    const { POST } = await loadRoute();
    const res = await POST(post());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Analysis failed.' });
    expect((await POST(post())).status).toBe(200);
    spy.mockRestore();
  });
});
