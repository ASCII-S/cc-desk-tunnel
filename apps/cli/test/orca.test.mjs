import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orcaCoordinator } from '../src/orca.mjs';

test(
  'the Orca coordinator rechecks a newly bound Run and wakes on unread mail without consuming it',
  {
    skip: process.platform === 'win32',
  },
  async () => {
    const handle = 'term_ccdt-test';
    const stopped = new AbortController();
    const results = [
      { ok: true, result: {} },
      { ok: false, error: { code: 'consumer_fenced', message: 'Inbox moved to a Run' } },
      { ok: true, result: { messages: [{ id: 'report' }] } },
      { ok: true, result: { messages: [{ id: 'report' }] } },
    ];
    const commands = [];
    const start = await orcaCoordinator(process.cwd(), {
      env: {
        ORCA_TERMINAL_HANDLE: handle,
        ORCA_CLI_COMMAND: process.execPath,
        ORCA_AGENT_SESSION_ID: 'other',
      },
      invoke: async (_file, args, { env }) => {
        assert.equal(env.ORCA_AGENT_SESSION_ID, undefined);
        commands.push(args);
        return { stdout: JSON.stringify(results.shift()) };
      },
      pause: async () => {},
    });
    const prompts = [];
    await start({
      service: {
        async request(command) {
          assert.equal(command.type, 'terminal.send');
          assert.equal(command.terminalId, 'terminal');
          prompts.push(command.text);
          if (prompts.length === 2) stopped.abort();
        },
      },
      sessionId: 'session',
      terminalId: 'terminal',
      signal: stopped.signal,
    });
    assert.deepEqual(
      commands.map((args) => args.slice(0, 2)),
      [
        ['terminal', 'show'],
        ['orchestration', 'check'],
        ['orchestration', 'check'],
        ['orchestration', 'check'],
      ],
    );
    assert.ok(commands.slice(1).every((args) => args.includes('--peek') && args.includes(handle)));
    assert.ok(commands[2].includes('--wait'));
    assert.ok(!commands[3].includes('--wait'));
    assert.match(prompts[0], /--from term_ccdt-test/);
    assert.match(prompts[1], /unread orchestration mail/);
  },
);
