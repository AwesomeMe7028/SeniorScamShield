const HASH_SIZE = 16384;
const STRUCTURE_FEATURES = 24;
const INPUT_SIZE = HASH_SIZE + STRUCTURE_FEATURES;
const RISKY_TLDS = new Set(['top', 'xyz', 'click', 'work', 'zip', 'loan', 'gq', 'tk', 'ml', 'cf', 'icu', 'buzz', 'rest', 'fit', 'cam', 'monster', 'support']);
const SHORTENERS = new Set(['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'cutt.ly', 'rb.gy', 'buff.ly', 'rebrand.ly', 'shorturl.at']);
const TWO_PART_SUFFIXES = new Set(['co.uk', 'org.uk', 'com.au', 'co.jp', 'co.nz', 'com.br', 'co.in', 'com.cn', 'com.sg']);

function hash(value) {
  let result = 2166136261;
  for (let i = 0; i < value.length; i++) {
    result ^= value.charCodeAt(i);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function parseUrl(raw) {
  const value = String(raw).trim().slice(0, 4096);
  const candidate = value.startsWith('//') ? `http:${value}`
    : /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `http://${value}`;
  try { return { value, url: new URL(candidate) }; } catch { return { value, url: null }; }
}

function extractLinkFeatures(raw) {
  const { value, url } = parseUrl(raw);
  const lower = value.toLowerCase();
  const host = (url?.hostname || '').toLowerCase();
  const labels = host.split('.').filter(Boolean);
  const tld = labels.at(-1) || '';
  const pathAndQuery = url ? `${url.pathname} ${url.search}` : '';
  const tokens = new Set();
  const addToken = (prefix, token) => {
    if (token) tokens.add(`${prefix}:${token}`);
  };
  for (const token of lower.match(/[a-z0-9]{2,}/g)?.slice(0, 60) || []) addToken('url', token);
  for (const label of labels) addToken('host', label);
  addToken('tld', tld);
  for (const token of pathAndQuery.toLowerCase().match(/[a-z0-9]{2,}/g)?.slice(0, 40) || []) addToken('path', token);

  const compactHost = host.replace(/\./g, '');
  let ngrams = 0;
  for (const size of [3, 4]) {
    for (let i = 0; i <= compactHost.length - size && ngrams < 120; i++, ngrams++) {
      addToken(`host${size}`, compactHost.slice(i, i + size));
    }
  }

  const values = new Map();
  for (const token of tokens) values.set(hash(token) % HASH_SIZE, 1);
  const path = url?.pathname || '';
  const query = url?.search || '';
  const digitCount = (lower.match(/\d/g) || []).length;
  const hostDigitCount = (host.match(/\d/g) || []).length;
  const labelsWithDigits = labels.filter((label) => /\d/.test(label)).length;
  const features = [
    Math.min(value.length / 300, 1),
    Math.min(host.length / 100, 1),
    Math.min(path.length / 200, 1),
    Math.min(query.length / 200, 1),
    Math.min((host.match(/\./g) || []).length / 8, 1),
    Math.min((host.match(/-/g) || []).length / 8, 1),
    Math.min((value.match(/\//g) || []).length / 10, 1),
    digitCount / Math.max(lower.length, 1),
    Math.min((value.match(/%/g) || []).length / 5, 1),
    Math.min((value.match(/@/g) || []).length, 1),
    Math.min((value.match(/:/g) || []).length / 3, 1),
    Math.min((value.match(/&/g) || []).length / 8, 1),
    Math.min((value.match(/_/g) || []).length / 5, 1),
    url?.protocol === 'http:' ? 1 : 0,
    url?.protocol === 'https:' ? 1 : 0,
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ? 1 : 0,
    host.includes('xn--') ? 1 : 0,
    Math.min(Math.max(labels.length - 2, 0) / 6, 1),
    Math.min(hostDigitCount / Math.max(host.length, 1), 1),
    labels.length ? labelsWithDigits / labels.length : 0,
    SHORTENERS.has(host) ? 1 : 0,
    RISKY_TLDS.has(tld) ? 1 : 0,
    Math.min((path.match(/\//g) || []).length / 8, 1),
    url?.username || url?.password ? 1 : 0
  ];
  features.forEach((value, i) => { if (value) values.set(HASH_SIZE + i, value); });
  return [...values.entries()];
}

function getDomainKey(raw) {
  const host = parseUrl(raw).url?.hostname.toLowerCase() || '';
  const labels = host.split('.').filter(Boolean);
  if (labels.length < 2) return host || String(raw).toLowerCase().slice(0, 80);
  const lastTwo = labels.slice(-2).join('.');
  return TWO_PART_SUFFIXES.has(lastTwo) && labels.length >= 3
    ? labels.slice(-3).join('.')
    : lastTwo;
}

function getHostname(raw) {
  return parseUrl(raw).url?.hostname.toLowerCase() || '';
}

module.exports = { HASH_SIZE, INPUT_SIZE, extractLinkFeatures, getDomainKey, getHostname, hash };
