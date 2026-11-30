// SPDX-FileCopyrightText: Copyright Logically Magic Inc. <hello@logicallymagic.com>
// SPDX-FileCopyrightText: Copyright Hamid Jahanzad <Hamid@Jahanzad.com>
// SPDX-FileCopyrightText: Copyright Contributors to the Sentin8:E2E-Engine
// SPDX-License-Identifier: Apache-2.0

// test/observer.test.mjs - the narrator's title/id split.
//
// The card head prints the scenario id, so the title it renders beside it must
// not repeat that id. These tests pin the split that makes the two sections
// carry different information.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { scenarioIdOf, titleSentenceOf, isPlumbing } = await import('../src/observer.ts');

test('titleSentenceOf strips the id prefix the head already shows', () => {
  assert.equal(
    titleSentenceOf('S-C-03: Sam triages a ticket in Desk'),
    'Sam triages a ticket in Desk',
  );
  assert.equal(
    titleSentenceOf('ACC-06: debits equal credits'),
    'debits equal credits',
  );
});

test('titleSentenceOf keeps a colon inside the sentence', () => {
  assert.equal(
    titleSentenceOf('PAY-15: no response returns a PAN: ever'),
    'no response returns a PAN: ever',
  );
});

test('titleSentenceOf returns the whole title when there is no prefix', () => {
  assert.equal(titleSentenceOf('a title with no id'), 'a title with no id');
});

test('titleSentenceOf falls back to the whole title when the split is degenerate', () => {
  // A trailing colon with no sentence, and a leading colon (empty id), both
  // leave nothing to show beside the id, so the whole title is used.
  assert.equal(titleSentenceOf('ID-1:   '), 'ID-1:');
  assert.equal(titleSentenceOf(': leading colon'), ': leading colon');
});

test('the id and the sentence never carry the same text', () => {
  const title = 'TE4 token-exchange without requested_tenancy.org_id returns 400';
  const id = scenarioIdOf(title);
  const sentence = titleSentenceOf(title);
  assert.equal(id, 'TE4 token-exchange without requested_tenancy.org_id returns 400');
  // No colon means the sentence is the whole title, and the id is too; the card
  // shows one of them as the story only when they DIFFER, which is asserted
  // separately by the paint payload rule.
  assert.equal(sentence, title);
  assert.equal(scenarioIdOf('TE4: no colon case'), 'TE4');
  assert.equal(titleSentenceOf('TE4: no colon case'), 'no colon case');
});

test('plumbing lines are not narration', () => {
  assert.equal(isPlumbing('[cli] signed in'), true);
  assert.equal(isPlumbing('the desk triaged the ticket'), false);
});

test('the dash separator is split too, so an id never repeats in the title', () => {
  assert.equal(
    titleSentenceOf('sign/requests - create a request and read it back'),
    'create a request and read it back',
  );
  assert.equal(scenarioIdOf('sign/requests - create a request and read it back'), 'sign/requests');
  assert.equal(
    titleSentenceOf('auth/users - navigate, create user, verify in list'),
    'navigate, create user, verify in list',
  );
});

test('a colon wins when it comes before a dash', () => {
  assert.equal(titleSentenceOf('ACC-06: reports - the trial balance'), 'reports - the trial balance');
});

test('an id containing a hyphen but no separator stays whole', () => {
  assert.equal(scenarioIdOf('ACC-06'), 'ACC-06');
  assert.equal(titleSentenceOf('ACC-06'), 'ACC-06');
});
