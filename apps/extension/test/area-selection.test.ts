import { describe, expect, it } from 'vitest';
import { chooseAreaElements, normaliseRect, rectContains } from '../src/content/area-selection';
import { inspectableOrigin, originPattern } from '../src/shared/origin';

describe('area geometry', () => {
  it('normalises a drag in any direction', () => {
    expect(normaliseRect(100, 50, 10, 200)).toEqual({ left: 10, top: 50, right: 100, bottom: 200 });
  });

  it('requires full containment', () => {
    const area = { left: 0, top: 0, right: 100, bottom: 100 };
    expect(rectContains(area, { left: 10, top: 10, right: 90, bottom: 90 })).toBe(true);
    expect(rectContains(area, { left: 10, top: 10, right: 101, bottom: 90 })).toBe(false);
  });
});

describe('chooseAreaElements', () => {
  const c = (item: string, interactive: boolean, containsOtherCandidate: boolean) => ({
    item,
    interactive,
    containsOtherCandidate,
  });

  it('prefers interactive elements when present', () => {
    expect(
      chooseAreaElements(
        [c('form', false, true), c('input', true, false), c('button', true, false)],
        25,
      ),
    ).toEqual(['input', 'button']);
  });

  it('falls back to leaf elements', () => {
    expect(
      chooseAreaElements(
        [c('div', false, true), c('span', false, false), c('p', false, false)],
        25,
      ),
    ).toEqual(['span', 'p']);
  });

  it('caps the result', () => {
    const many = Array.from({ length: 40 }, (_, i) => c(`b${i}`, true, false));
    expect(chooseAreaElements(many, 25)).toHaveLength(25);
  });
});

describe('origin helpers', () => {
  it('builds port-less permission patterns', () => {
    expect(originPattern('http://127.0.0.1:8080')).toBe('http://127.0.0.1/*');
  });

  it.each([
    ['https://a.example/x?y#z', 'https://a.example'],
    ['http://localhost:3000/', 'http://localhost:3000'],
    ['file:///C:/x.html', null],
    ['chrome://extensions', null],
    ['https://chromewebstore.google.com/', null],
    ['not a url', null],
    [undefined, null],
  ])('inspectableOrigin(%s) = %s', (url, expected) => {
    expect(inspectableOrigin(url)).toBe(expected);
  });
});
