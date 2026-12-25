import { describe, expect, it } from 'vitest';
import { newTokenUrl, parseRepoUrl } from './repoUrl';

describe('parseRepoUrl', () => {
  it.each([
    'https://github.com/my-org/api.tests',
    '  github.com/my-org/api.tests/ ',
    'https://www.github.com/my-org/api.tests.git',
    'https://someone@github.com/my-org/api.tests.git',
    'git@github.com:my-org/api.tests.git',
    'ssh://git@github.com/my-org/api.tests.git',
    'https://github.com/my-org/api.tests/pulls?q=is%3Aopen',
    'https://github.com/my-org/api.tests#readme',
    'https://github.com/my-org/api.tests/tree/feature/x',
  ])('%s', url => {
    expect(parseRepoUrl(url)).toEqual({ owner: 'my-org', repo: 'api.tests' });
  });

  it('takes the branch only when there is no doubt about it', () => {
    expect(parseRepoUrl('https://github.com/o/r/tree/dev')).toEqual({ owner: 'o', repo: 'r', branch: 'dev' });
  });

  it.each(['', 'my-repo', 'https://github.com/only-owner', 'https://gitlab.com/o/r', 'https://evil.com/github.com/o/r'])('not one: "%s"', url => {
    expect(parseRepoUrl(url)).toBeNull();
  });
});

it('newTokenUrl asks for write access to contents, for the owner of the repository', () => {
  expect(newTokenUrl(' my-org ')).toBe(
    'https://github.com/settings/personal-access-tokens/new?name=DevFlow+Sync&contents=write&target_name=my-org'
  );
  expect(newTokenUrl('')).not.toContain('target_name');
});
