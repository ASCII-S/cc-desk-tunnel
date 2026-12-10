import './zh.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { questionForm } from '../src/acp-elicitation.mjs';

const approval = {
  toolId: 'tool-1',
  questions: [
    { question: 'Choose a branch', options: ['main', 'test'] },
    { question: 'Choose checks', options: ['Unit', 'Lint'], multiSelect: true },
    { question: 'Add notes', options: [] },
  ],
};

test('ACP elicitation presents Claude choices, multi-select, and free text', () => {
  const { params, decode } = questionForm(approval, 'session-1');
  assert.equal(params.sessionId, 'session-1');
  assert.equal(params.toolCallId, 'tool-1');
  assert.equal(params.mode, 'form');
  assert.deepEqual(params.requestedSchema.required, ['question3']);
  assert.deepEqual(params.requestedSchema.properties.question1, {
    type: 'string',
    description: 'Choose a branch',
    enum: ['main', 'test'],
  });
  assert.deepEqual(params.requestedSchema.properties.question2, {
    type: 'array',
    description: 'Choose checks',
    items: { type: 'string', enum: ['Unit', 'Lint'] },
  });
  assert.equal(params.requestedSchema.properties.question1__other.type, 'string');
  assert.equal(params.requestedSchema.properties.question3.type, 'string');
  assert.deepEqual(
    decode({
      action: {
        action: 'accept',
        content: { question1: 'main', question2: ['Lint', 'Unit'], question3: ' extra ' },
      },
    }),
    {
      allowed: true,
      answers: { 'Choose a branch': 'main', 'Choose checks': 'Lint, Unit', 'Add notes': 'extra' },
    },
  );
});

test('ACP elicitation accepts custom single choices and combines multi-choice answers', () => {
  const { decode } = questionForm(approval, 'session-1');
  assert.deepEqual(
    decode({
      action: 'accept',
      content: {
        question1__other: ' feature ',
        question2: ['Lint', 'Lint'],
        question2__other: ' log warnings ',
        question3: 'details',
      },
    }),
    {
      allowed: true,
      answers: {
        'Choose a branch': 'feature',
        'Choose checks': 'Lint, log warnings',
        'Add notes': 'details',
      },
    },
  );
});

test('ACP elicitation distinguishes decline and cancel from malformed answers', () => {
  const { decode } = questionForm(approval, 'session-1');
  assert.deepEqual(decode({ action: { action: 'decline' } }), { allowed: false });
  assert.deepEqual(decode({ action: 'cancel' }), { allowed: false });
  assert.equal(decode({ action: 'accept' }), undefined);
  assert.equal(
    decode({ action: 'accept', content: { question1: 'unknown', question2: [], question3: ' ' } }),
    undefined,
  );
  assert.equal(
    decode({ action: 'accept', content: { question1: 'main', question2: [], question3: 'notes' } }),
    undefined,
  );
  assert.equal(
    decode({
      action: 'accept',
      content: { question1: 'main', question2: ['Unit'], question3: 'a'.repeat(4001) },
    }),
    undefined,
  );
});

test('ACP elicitation falls back for forms without unique answer keys', () => {
  assert.equal(questionForm({ questions: [] }, 'session-1'), undefined);
  assert.equal(
    questionForm({ questions: [approval.questions[0], approval.questions[0]] }, 'session-1'),
    undefined,
  );
});
