import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readRepoUrl } from '../../src/analyze/analyze-repository';

describe('readRepoUrl', () => {
  let repo: string;
  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'codeatlas-remote-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
  });
  afterEach(() => rmSync(repo, { recursive: true, force: true }));

  const withOrigin = (url: string) => {
    execFileSync('git', ['remote', 'add', 'origin', url], { cwd: repo });
    return readRepoUrl(repo);
  };

  it('strips credentials from an https remote', () => {
    expect(withOrigin('https://user:token@host/r.git')).toBe('https://host/r.git');
  });

  it('strips a token from the query string and the fragment', () => {
    expect(withOrigin('https://host/r.git?access_token=SECRET#frag')).toBe('https://host/r.git');
  });

  it('leaves a credential-free https remote unchanged', () => {
    expect(withOrigin('https://host/r.git')).toBe('https://host/r.git');
  });

  it('returns scp-style remotes unchanged', () => {
    expect(withOrigin('git@github.com:o/r.git')).toBe('git@github.com:o/r.git');
  });

  it('returns null without an origin remote', () => {
    expect(readRepoUrl(repo)).toBeNull();
  });
});
