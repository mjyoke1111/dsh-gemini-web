import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGoogleCookieInput } from '../src/cookies.mjs';

test('parses raw Cookie header with all key cookies cleanly', () => {
  const raw = 'Cookie: SID=abc; __Secure-1PSID=psid123; __Secure-1PSIDTS=ts456; OSID=osid789; SAPISID=sapi000';
  const res = parseGoogleCookieInput(raw);
  assert.equal(res.ok, true);
  assert.equal(res.format, 'header');
  assert.equal(res.count, 5);
  assert.deepEqual(res.warnings, []);
  assert.match(res.cookie, /__Secure-1PSID=psid123/);
  assert.match(res.cookie, /OSID=osid789/);
});

test('extracts cookies from Chrome/Firefox Copy-as-cURL', () => {
  const curl = [
    "curl 'https://gemini.google.com/app' \\",
    "  -H 'accept: text/html' \\",
    "  -H 'cookie: __Secure-1PSID=foo; __Secure-1PSIDTS=bar; OSID=baz' \\",
    "  -H 'user-agent: Mozilla/5.0'",
  ].join('\n');
  const res = parseGoogleCookieInput(curl);
  assert.equal(res.ok, true);
  assert.equal(res.format, 'curl');
  assert.equal(res.count, 3);
  assert.deepEqual(res.warnings, []);
});

test('extracts cookies from Cookie-Editor JSON array', () => {
  const json = JSON.stringify([
    { name: '__Secure-1PSID', value: 'p1', domain: '.google.com' },
    { name: '__Secure-1PSIDTS', value: 't1', domain: '.google.com' },
    { name: 'OSID', value: 'o1', domain: 'gemini.google.com' },
  ]);
  const res = parseGoogleCookieInput(json);
  assert.equal(res.ok, true);
  assert.equal(res.format, 'json');
  assert.equal(res.count, 3);
});

test('extracts cookies from Netscape cookies.txt', () => {
  const netscape = [
    '# Netscape HTTP Cookie File',
    '.google.com\tTRUE\t/\tTRUE\t1999999999\t__Secure-1PSID\tnet1',
    '.google.com\tTRUE\t/\tTRUE\t1999999999\t__Secure-1PSIDTS\tnet2',
    'gemini.google.com\tFALSE\t/\tTRUE\t1999999999\tOSID\tnet3',
  ].join('\n');
  const res = parseGoogleCookieInput(netscape);
  assert.equal(res.ok, true);
  assert.equal(res.format, 'netscape');
  assert.equal(res.count, 3);
});

test('extracts #HttpOnly_ cookies and prioritizes gemini.google.com in Netscape cookies.txt', () => {
  const netscape = [
    '# Netscape HTTP Cookie File',
    '#HttpOnly_.google.com\tTRUE\t/\tTRUE\t1999999999\t__Secure-1PSID\thttp_psid',
    '#HttpOnly_.google.com\tTRUE\t/\tTRUE\t1999999999\t__Secure-1PSIDTS\thttp_ts',
    '#HttpOnly_gemini.google.com\tFALSE\t/\tTRUE\t1999999999\tOSID\tgemini_osid',
    '#HttpOnly_mail.google.com\tFALSE\t/\tTRUE\t1999999999\tOSID\tmail_osid',
    'example.com\tFALSE\t/\tTRUE\t1999999999\tTRACKER\tignore_me',
  ].join('\n');
  const res = parseGoogleCookieInput(netscape);
  assert.equal(res.ok, true);
  assert.equal(res.format, 'netscape');
  assert.equal(res.count, 3);
  assert.match(res.cookie, /__Secure-1PSID=http_psid/);
  assert.match(res.cookie, /__Secure-1PSIDTS=http_ts/);
  assert.match(res.cookie, /OSID=gemini_osid/);
  assert.doesNotMatch(res.cookie, /TRACKER=/);
  assert.doesNotMatch(res.cookie, /mail_osid/);
});

test('rejects input missing __Secure-1PSID and warns when OSID is absent', () => {
  const bad = parseGoogleCookieInput('PREF=123; NID=456');
  assert.equal(bad.ok, false);
  assert.match(bad.error, /__Secure-1PSID/);

  const partial = parseGoogleCookieInput('__Secure-1PSID=only1');
  assert.equal(partial.ok, true);
  assert.equal(partial.warnings.length, 2);
});

test('recovers key cookies from truncated JSON or gives actionable truncation guidance', () => {
  const truncatedWithKeys =
    '[{"domain":".google.com","name":"__Secure-1PSID","value":"p_trunc"},' +
    '{"domain":".google.com","name":"__Secure-1PSIDTS","value":"ts_trunc"},' +
    '{"domain":"gemini.google.com","name":"OSID","value":"os_trunc"},' +
    '{"domain":".google.com","name":"NID","value":"cut_off_here';
  const ok = parseGoogleCookieInput(truncatedWithKeys);
  assert.equal(ok.ok, true);
  assert.equal(ok.format, 'json-partial');
  assert.match(ok.cookie, /__Secure-1PSID=p_trunc/);
  assert.match(ok.cookie, /OSID=os_trunc/);

  const truncatedWithoutKeys =
    '[{"domain":".google.com","name":"NID","value":"abc"},{"domain":".google.com","name":"AEC","value":"cut';
  const err = parseGoogleCookieInput(truncatedWithoutKeys);
  assert.equal(err.ok, false);
  assert.match(err.error, /truncated/i);
  assert.match(err.error, /\+ -> Cookie/i);
});
