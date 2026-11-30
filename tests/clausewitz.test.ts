import { describe, expect, it } from 'vitest';
import { get, getAll, indexBlock, indexChildren, items, num, parse, str } from '../src/main/saves/clausewitz';

describe('clausewitz parser', () => {
  it('parses scalars, quoted strings and nested blocks', () => {
    const b = parse('a=1 b="hello world" c={ d=2.5 e={ f=yes } }');
    expect(str(get(b, 'a'))).toBe('1');
    expect(str(get(b, 'b'))).toBe('hello world');
    expect(num(get(get(b, 'c'), 'd'))).toBe(2.5);
    expect(str(get(get(get(b, 'c'), 'e'), 'f'))).toBe('yes');
  });

  it('keeps duplicate keys and arrays', () => {
    const b = parse('army={ id=1 } army={ id=2 } list={ 1 2 3 }');
    expect(getAll(b, 'army')).toHaveLength(2);
    expect(items(get(b, 'list'))).toEqual(['1', '2', '3']);
  });

  it('handles operators, tagged blocks, comments and key{ without =', () => {
    const b = parse('# comment\nx >= 5\ncolor = rgb { 10 20 30 }\nmap_area{ k=v }\nq="esc \\"aped\\""');
    expect(str(get(b, 'x'))).toBe('5');
    const color = get(b, 'color');
    expect(typeof color === 'object' && color.tag).toBe('rgb');
    expect(items(color)).toEqual(['10', '20', '30']);
    expect(str(get(get(b, 'map_area'), 'k'))).toBe('v');
    expect(str(get(b, 'q'))).toBe('esc "aped"');
  });

  it('tolerates unbalanced closing braces at top level', () => {
    const b = parse('a=1 } b=2');
    expect(str(get(b, 'b'))).toBe('2');
  });

  it('indexes top level without parsing children and can drill in', () => {
    const text = 'player="SWE" countries={ DAN={ x=1 } SWE={ x=2 } } date=1444.11.11';
    const top = indexBlock(text);
    expect(top.map((e) => e.key)).toEqual(['player', 'countries', 'date']);
    const countries = top[1];
    const kids = indexChildren(text, countries);
    expect(kids.map((k) => k.key)).toEqual(['DAN', 'SWE']);
    expect(text.slice(kids[1].valueStart, kids[1].valueEnd)).toBe('{ x=2 }');
  });

  it('num() unwraps CK3-style wrapped values', () => {
    expect(num(parse('p={ currency=12.5 accumulated=100 }').entries[0].value)).toBe(12.5);
  });
});
