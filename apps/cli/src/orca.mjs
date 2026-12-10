import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { t } from './i18n.mjs';

const execute = promisify(execFile);
const shellQuote = (text) => "'" + text.replaceAll("'", "'\"'\"'") + "'";
const handlePattern = /^term_[a-zA-Z0-9_-]+$/;

function executable(env) {
  for (const path of [
    env.ORCA_CLI_COMMAND,
    ...String(env.PATH ?? '')
      .split(delimiter)
      .map((dir) => join(dir, 'orca')),
  ]) {
    if (!path || !isAbsolute(path)) continue;
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {}
  }
  throw new Error(t('cli:orca.noCli'));
}

export async function orcaCoordinator(
  cwd,
  { env = process.env, invoke = execute, pause = delay } = {},
) {
  if (process.platform === 'win32') throw new Error(t('cli:orca.posix'));
  const handle = env.ORCA_TERMINAL_HANDLE;
  if (!handlePattern.test(handle ?? '')) throw new Error(t('cli:orca.noTerminal'));
  const cli = executable(env);
  const command = `${shellQuote(cli)} --environment local orchestration`;
  const check = `${command} check --terminal ${handle} --json`;
  const checkOnDevice = `ssh device ${shellQuote(check)}`;
  const guideOnDevice = `ssh device ${shellQuote(`${shellQuote(cli)} skills get orchestration`)}`;
  const startup = [
    'You are the coordinator in this Orca terminal. Use Orca workers when I ask you to delegate.',
    `Run Orca commands on this session's device through Bash and SSH. Read Orca's guide with ${guideOnDevice}.`,
    `Use the local CLI prefix ${command}. For commands with --from, pass --from ${handle}. For reads that take --terminal, pass --terminal ${handle}. Run worker-start from the project on the device (cd to ${shellQuote(cwd)} before invoking Orca). Use worker-start --spec with --agent to delegate and pass --worktree current for this workspace, or follow Orca's worktree and Task DAG guidance when needed.`,
    `When Orca has mail, read it with ${checkOnDevice}. Include --run when the Orca notice names a Run. Answer questions through orchestration reply with the same --from. Use worker_done and escalation reports to track outcomes, and summarize after the workers settle. After dispatching, end your turn so Orca can wake you when mail arrives.`,
    'Reply briefly that you are ready, then wait for my objective.',
  ].join('\n\n');
  const localEnv = { ...env };
  // Explicit terminal routing must not inherit the identity of a different Orca chat.
  delete localEnv.ORCA_AGENT_SESSION_ID;
  delete localEnv.ORCA_STRUCTURED_SESSION;
  async function run(args, signal) {
    const { stdout } = await invoke(cli, [...args, '--environment', 'local', '--json'], {
      cwd,
      env: localEnv,
      signal,
      timeout: 30_000,
      maxBuffer: 8 * 1024 * 1024,
    }).catch((error) => {
      signal?.throwIfAborted();
      if (error.stdout) return { stdout: error.stdout };
      throw error;
    });
    const response = JSON.parse(stdout);
    if (!response.ok)
      throw Object.assign(new Error(response.error?.message ?? t('cli:orca.noTerminal')), {
        code: response.error?.code,
      });
    return response.result;
  }
  await run(['terminal', 'show', '--terminal', handle]);

  let initialized;
  let notified = new Set();
  const peek = ['orchestration', 'check', '--terminal', handle, '--peek', '--full'];
  return async function coordinate({ service, sessionId, terminalId, signal }) {
    async function submit(text) {
      signal.throwIfAborted();
      try {
        await service.request({ type: 'terminal.send', sessionId, terminalId, text });
        return true;
      } catch (error) {
        if (['terminal_unready', 'terminal_waiting'].includes(error.code)) return false;
        throw error;
      }
    }

    while (initialized !== terminalId) {
      signal.throwIfAborted();
      if (await submit(startup)) {
        initialized = terminalId;
        notified = new Set();
        break;
      }
      await pause(1000, undefined, { signal });
    }

    while (!signal.aborted) {
      try {
        const { messages } = await run([...peek, '--wait', '--timeout-ms', '20000'], signal);
        if (!messages.length) {
          notified.clear();
          continue;
        }

        // Give Orca's own wake a chance to deliver, then check whether Claude read the mail.
        await pause(5000, undefined, { signal });
        const { messages: unread } = await run(peek, signal);
        const ids = unread.map(({ id }) => id);
        notified = new Set(ids.filter((id) => notified.has(id)));
        if (ids.length === notified.size) continue;
        if (
          await submit(
            `Orca has unread orchestration mail. Read it with ${checkOnDevice} and act on the messages for your Run.`,
          )
        )
          notified = new Set(ids);
      } catch (error) {
        // Binding a Run cancels any wait that started on the terminal's direct inbox.
        if (!['consumer_fenced', 'runtime_unavailable'].includes(error.code)) throw error;
        await pause(1000, undefined, { signal });
      }
    }
  };
}
