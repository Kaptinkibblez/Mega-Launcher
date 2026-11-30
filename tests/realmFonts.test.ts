import { describe, expect, it } from 'vitest';
import { cultureOf, pickRealmFont, REALM_FONTS } from '../src/shared/realmFonts';

describe('realm fonts', () => {
  it('reads culture from tags, CK3 title keys and names', () => {
    expect(cultureOf('SWE', 'Sweden')).toBe('nordic');
    expect(cultureOf('k_denmark', 'Kingdom of Denmark')).toBe('nordic');
    expect(cultureOf('k_ireland', '')).toBe('gaelic');
    expect(cultureOf('e_byzantium', 'Byzantine Empire')).toBe('greek');
    expect(cultureOf('d_rum', 'Sultanate of Rum')).toBe('islamic');
    expect(cultureOf('Z01', 'German Empire')).toBe('germanic'); // converter tag, name decides
    expect(cultureOf('GER', 'German Reich')).toBe('germanic');
    expect(cultureOf('SOV', '')).toBe('slavic');
    expect(cultureOf('', 'Republic of Three Rivers')).toBe('other');
    expect(cultureOf('ROM', 'Kingdom of Romania')).toBe('other'); // not Rûm, not Byzantium
  });

  it('chooses period lettering per era and culture', () => {
    const f = (game: Parameters<typeof pickRealmFont>[0], tag: string, name = '') => pickRealmFont(game, tag, name).font.id;
    expect(f('ck3', 'k_bavaria', 'Duchy of Bavaria')).toBe('textura');
    expect(f('ck3', 'k_ireland', 'Kingdom of Ireland')).toBe('uncial');
    expect(f('ck3', 'k_italy')).toBe('romanCapitals');
    expect(f('eu4', 'ENG')).toBe('fell');
    expect(f('eu4', 'PRU')).toBe('fraktur');
    expect(f('eu4', 'TUR')).toBe('ruqaa');
    expect(f('vic3', 'USA')).toBe('frontier');
    expect(f('vic3', 'GBR')).toBe('didone');
    expect(f('hoi4', 'SOV')).toBe('constructivist');
    expect(f('hoi4', 'FRA')).toBe('deco');
    expect(f('hoi4', 'XXX', 'Free Territory')).toBe('poster'); // era default
  });

  it('honours a manual override and ignores unknown ones', () => {
    expect(pickRealmFont('eu4', 'SWE', 'Sweden', 'deco')).toMatchObject({ automatic: false, font: { id: 'deco' } });
    expect(pickRealmFont('eu4', 'SWE', 'Sweden', 'nope').automatic).toBe(true);
    for (const f of Object.values(REALM_FONTS)) expect(f.family).toMatch(/serif|sans-serif/);
  });
});
