'use strict';
// Chrome match-pattern conversion, shared by main.js (content-script matching)
// and extpreload.js (chrome.tabs.query url filtering — must be synchronous).

function escapeRe(s) {
  return String(s).replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function matchPatternToRegExp(pattern) {
  const p = String(pattern);
  if (p === '<all_urls>') return /^(https?|file|ftp):\/\//;
  const m = /^(\*|https?|file|ftp):\/\/([^/]*)(\/.*)?$/.exec(p);
  if (!m) return null;
  const scheme = m[1] === '*' ? '(?:https?|ftp)' : m[1];
  const host = m[2] || '';
  let hostRe;
  if (host === '*') hostRe = '[^/]*';
  else if (host.startsWith('*.')) hostRe = '(?:[^/]+\\.)?' + escapeRe(host.slice(2));
  else hostRe = escapeRe(host);
  const pathRe = (m[3] || '/*').split('*').map(escapeRe).join('.*');
  try {
    return new RegExp(`^${scheme}://${hostRe}${pathRe}$`);
  } catch {
    return null;
  }
}

function urlMatchesPattern(pattern, url) {
  const re = matchPatternToRegExp(pattern);
  if (!re) return false;
  try {
    return re.test(String(url || ''));
  } catch {
    return false;
  }
}

module.exports = { matchPatternToRegExp, urlMatchesPattern };
