import test from 'node:test';
import assert from 'node:assert/strict';
import { containsContactDetails, assertNoContactDetails } from './pii.js';
import { isCurrentToken } from './auth.js';
import { scoreMentor } from './matching.js';

test('contact filter catches plain and lightly obfuscated details', () => {
  for (const bad of ['mail me at a.b@gmail.com', 'name at gmail dot com', 'name [at] gmail [dot] com', 'call +91 98765 43210', 'my insta: @someone', 'https://example.com/me', 'whatsapp: 9876543210']) {
    assert.equal(containsContactDetails(bad), true, bad);
  }
});
test('contact filter allows ordinary study text', () => {
  for (const ok of ['Help with DSA, trees and graphs', 'I scored 95 in 2024 and 3rd year at 9am', 'Chapter 12.3 of the book']) assert.equal(containsContactDetails(ok), false, ok);
});
test('assertNoContactDetails throws an exposable 400 error', () => {
  assert.throws(() => assertNoContactDetails('ok', 'x@y.com'), (e) => e.status === 400 && e.expose === true);
});
test('token version mismatch invalidates a session', () => {
  assert.equal(isCurrentToken({ tv: 0 }, { tokenVersion: 0 }), true);
  assert.equal(isCurrentToken({}, { tokenVersion: undefined }), true);
  assert.equal(isCurrentToken({ tv: 0 }, { tokenVersion: 1 }), false);
});
test('empty availability windows do not match every requested time', () => {
  const base = { available: true, sessionFormats: ['individual'], user: { institution: 'X' }, expertise: [], languages: [] };
  const withEmpty = scoreMentor({ ...base, availabilityWindows: [''] }, { institution: 'X', preferredTimes: ['saturday'] });
  const none = scoreMentor({ ...base, availabilityWindows: [] }, { institution: 'X', preferredTimes: ['saturday'] });
  assert.equal(withEmpty, none);
});

test('ordinary sentences are not flagged as contact details', async () => {
  const { containsContactDetails } = await import('./pii.js');
  for (const ok of ['I will arrive at school. Then we can talk.', 'Meet at the library at 5. Thanks', 'Exam is in 2025-2026 term']) assert.equal(containsContactDetails(ok), false, ok);
  for (const bad of ['mail me at bob at gmail dot com', 'bob@gmail.com', 'bob [at] gmail [dot] com']) assert.equal(containsContactDetails(bad), true, bad);
});
