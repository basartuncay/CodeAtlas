import { createHash, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { analyzeRepository } from '@codeatlas/engine';
import { synthesizeFindings, validateFindings } from '@codeatlas/llm-synthesis';
import { getCachedAnalysis, setCachedAnalysis, type CachedAnalysis } from '@/lib/analysis-cache';

// The analyzed repo is fixed by the server, never by the request body:
// accepting a path from the client would be an arbitrary filesystem read /
// git-in-any-directory primitive on a public deployment.
// CODEATLAS_REPO_PATH overrides the default (this monorepo, which assumes
// cwd = packages/web as with `next start` via the workspace script).
const REPO_PATH = process.env.CODEATLAS_REPO_PATH
  ? path.resolve(process.env.CODEATLAS_REPO_PATH)
  : path.resolve(process.cwd(), '..', '..');

// Each POST makes a paid Claude call. On a public deployment that must be
// bounded: at most one run per cooldown window, and never two at once.
// Empty or non-numeric falls back to 600 instead of silently disabling the limit.
const cooldownSeconds = Number(process.env.CODEATLAS_ANALYZE_COOLDOWN_SECONDS);
const COOLDOWN_MS = (Number.isFinite(cooldownSeconds) && cooldownSeconds > 0 ? cooldownSeconds : 600) * 1000;

// Optional shared secret: when set, POST and GET need a matching x-codeatlas-token header.
const ANALYZE_TOKEN = process.env.CODEATLAS_ANALYZE_TOKEN;
const sha256 = (value: string) => createHash('sha256').update(value).digest();
const isUnauthorized = (request: Request) =>
  !!ANALYZE_TOKEN && !timingSafeEqual(sha256(request.headers.get('x-codeatlas-token') ?? ''), sha256(ANALYZE_TOKEN));

const globalForRun = globalThis as typeof globalThis & {
  __codeatlasAnalysisInFlight?: Promise<CachedAnalysis> | null;
  // Set when a run starts, so a failed run (whose LLM call may already be paid) also starts the cooldown.
  __codeatlasLastAttemptAt?: number;
};

async function runAnalysis(): Promise<CachedAnalysis> {
  const model = await analyzeRepository(REPO_PATH);
  const rawOutput = await synthesizeFindings(model);
  const narrative = validateFindings(rawOutput, model);
  const cached = { model, narrative, cachedAt: new Date().toISOString() };
  setCachedAnalysis(cached);
  return cached;
}

/**
 * Runs the full pipeline once — analyzeRepository (engine) ->
 * synthesizeFindings (live Claude API call) -> validateFindings (grounding)
 * — and caches the combined result. Concurrent callers share one in-flight
 * run; within the cooldown the cached result is returned with 429.
 */
export async function POST(request: Request): Promise<Response> {
  if (isUnauthorized(request)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  const inFlight = globalForRun.__codeatlasAnalysisInFlight;
  if (inFlight) {
    return Response.json(await inFlight);
  }

  const lastAttemptAt = globalForRun.__codeatlasLastAttemptAt;
  const ageMs = lastAttemptAt === undefined ? Infinity : Date.now() - lastAttemptAt;
  if (ageMs < COOLDOWN_MS) {
    const headers = { 'Retry-After': String(Math.ceil((COOLDOWN_MS - ageMs) / 1000)) };
    const previous = getCachedAnalysis();
    return previous
      ? Response.json(previous, { status: 429, headers })
      : Response.json({ error: 'Analysis ran recently. Try again later.' }, { status: 429, headers });
  }

  globalForRun.__codeatlasLastAttemptAt = Date.now();
  const run = runAnalysis();
  globalForRun.__codeatlasAnalysisInFlight = run;
  try {
    return Response.json(await run);
  } catch (error) {
    console.error('analysis failed', error);
    return Response.json({ error: 'Analysis failed.' }, { status: 500 });
  } finally {
    globalForRun.__codeatlasAnalysisInFlight = null;
  }
}

/** Cheap: returns whatever the last POST computed, without re-running anything. */
export async function GET(request: Request): Promise<Response> {
  if (isUnauthorized(request)) {
    return Response.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  const cached = getCachedAnalysis();
  if (!cached) {
    return Response.json(
      { error: 'No analysis has been run yet. POST to /api/analyze first.' },
      { status: 404 },
    );
  }
  return Response.json(cached);
}
