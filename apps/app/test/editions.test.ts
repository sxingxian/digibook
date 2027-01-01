// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { asked, keep } from '../src/lib/asked';
import { linksText } from '../src/lib/editions';

describe('links from an author', () => {
  beforeEach(() => sessionStorage.clear());
  it('puts one link on each line, with the code where no server sees it', () => {
    expect(linksText(['a', 'b'])).toBe(`${location.origin}/claim#a\n${location.origin}/claim#b\n`);
  });
  it('is kept through signing in', () => {
    history.replaceState(null, '', '/claim#abc');
    keep('/claim');
    history.replaceState(null, '', '/sign-in');
    expect(asked()).toBe('/claim#abc');
    keep(null);
    expect(asked()).toBeNull();
  });
});
