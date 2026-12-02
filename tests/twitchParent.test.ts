import { describe, expect, it } from 'vitest';
import { canEmbedOn, cleanParent, cleanParents } from '../shared/twitchParent';

describe('cleanParent', () => {
  it('keeps bare domains and localhost', () => {
    expect(cleanParent('bracket-night.onrender.com')).toBe('bracket-night.onrender.com');
    expect(cleanParent('localhost')).toBe('localhost');
  });
  it('strips scheme, port, path and case', () => {
    expect(cleanParent(' https://Bracket-Night.onrender.com:443/x?y ')).toBe('bracket-night.onrender.com');
    expect(cleanParent('http://localhost:5173/')).toBe('localhost');
  });
  it('drops IP addresses and junk', () => {
    expect(cleanParent('127.0.0.1')).toBeNull();
    expect(cleanParent('192.168.1.20')).toBeNull();
    expect(cleanParent('[::1]')).toBeNull();
    expect(cleanParent('not a host')).toBeNull();
    expect(cleanParent('')).toBeNull();
  });
});

describe('cleanParents', () => {
  it('dedupes after cleaning', () => {
    expect(cleanParents(['https://a.example.com/', 'a.example.com', '127.0.0.1', 'localhost'])).toEqual(['a.example.com', 'localhost']);
  });
});

describe('canEmbedOn', () => {
  it('needs a domain over https, except localhost', () => {
    expect(canEmbedOn('bracket-night.onrender.com', 'https:')).toBe(true);
    expect(canEmbedOn('localhost', 'http:')).toBe(true);
    expect(canEmbedOn('bracket-night.onrender.com', 'http:')).toBe(false);
    expect(canEmbedOn('127.0.0.1', 'http:')).toBe(false);
    expect(canEmbedOn('192.168.1.20', 'http:')).toBe(false);
  });
});
