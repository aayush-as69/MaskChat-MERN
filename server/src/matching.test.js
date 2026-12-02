import test from 'node:test';
import assert from 'node:assert/strict';
import { rankMentors, scoreMentor } from './matching.js';

const mentor = { user: { institution: 'Campus A' }, available: true, expertise: ['Data Structures'], sessionFormats: ['individual'], ratingAverage: 4.5, ratingCount: 20 };
test('matching ranks expertise fit and explains the reason', () => {
  const result = rankMentors([mentor], { topic: 'Data Structures', institution: 'Campus A', format: 'individual' });
  assert.equal(result.length, 1);
  assert.ok(result[0].score > 10);
  assert.ok(result[0].reasons.includes('Expertise matches your topic'));
});
test('matching excludes unavailable mentors and other institutions', () => {
  assert.equal(scoreMentor({ ...mentor, available: false }, { institution: 'Campus A' }), -Infinity);
  assert.equal(scoreMentor(mentor, { institution: 'Campus B' }), -Infinity);
});

test('matching boosts compatible language and preferred-time windows', () => {
  const flexible = { ...mentor, languages: ['English'], availabilityWindows: ['Weekday evenings'] };
  const result = rankMentors([mentor, flexible], { topic: 'Databases', institution: 'Campus A', format: 'individual', languages: ['English'], preferredTimes: ['Weekday evenings'] });
  assert.equal(result[0].mentor, flexible);
  assert.ok(result[0].reasons.includes('Language preference matches'));
  assert.ok(result[0].reasons.includes('Preferred time matches'));
});

test('structured weekly slots add a bonus when they overlap and a penalty when both sides gave slots but none overlap', async () => {
  const { scoreMentor, slotOverlapMinutes, rankMentors } = await import('./matching.js');
  const mentor = (slots) => ({ available: true, sessionFormats: ['individual'], user: { institution: 'A' }, expertise: ['dsa'], availabilitySlots: slots });
  const prefs = (slots) => ({ topic: 'dsa', institution: 'A', format: 'individual', preferredSlots: slots });
  const mon = (start, end) => ({ day: 1, start, end });
  assert.equal(slotOverlapMinutes([mon(600, 720)], [mon(660, 780)]), 60);
  assert.equal(slotOverlapMinutes([mon(600, 720)], [{ day: 2, start: 600, end: 720 }]), 0);
  assert.equal(slotOverlapMinutes([{ day: 1, start: 700, end: 600 }, null], [mon(0, 1440)]), 0);
  const base = scoreMentor(mentor([]), prefs([]));
  assert.ok(scoreMentor(mentor([mon(600, 720)]), prefs([mon(600, 720)])) > base);
  assert.ok(scoreMentor(mentor([mon(600, 720)]), prefs([{ day: 3, start: 600, end: 720 }])) < base);
  const ranked = rankMentors([mentor([mon(600, 720)])], prefs([mon(630, 700)]));
  assert.ok(ranked[0].reasons.includes('Weekly availability overlaps'));
});
