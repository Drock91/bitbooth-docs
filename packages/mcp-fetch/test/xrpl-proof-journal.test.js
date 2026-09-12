import { renameSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const WALLET_KEY = 'a'.repeat(64);
const FIRST_OPERATION = '11111111-1111-4111-8111-111111111111';
const SECOND_OPERATION = '22222222-2222-4222-8222-222222222222';
const directories = [];

async function importJournal({ unsafeAcl = false } = {}) {
  vi.resetModules();
  function FakeExecFile() {}
  FakeExecFile[Symbol.for('nodejs.util.promisify.custom')] = async (executable, args, options) => {
    if (String(executable).toLowerCase().endsWith('icacls.exe') && args.length === 1) {
      const account = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
      const principal = unsafeAcl ? 'BUILTIN\\Users:(F)' : `${account}:(F)`;
      return { stdout: `${args[0]} ${principal}\r\nSuccessfully processed 1 files`, stderr: '' };
    }
    if (String(executable).toLowerCase().endsWith('powershell.exe')) {
      renameSync(options.env.BITBOOTH_MOVE_FROM, options.env.BITBOOTH_MOVE_TO);
    }
    return { stdout: 'OK', stderr: '' };
  };
  vi.doMock('node:child_process', () => ({ execFile: FakeExecFile }));
  return import('../src/xrpl-proof-journal.js');
}

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), 'bitbooth-journal-unit-'));
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('XRPL durable state store', () => {
  it('publishes a lease without replacing an existing owner file', async () => {
    const { publishPosixLeaseNoReplace } = await importJournal();
    const directory = await temporaryDirectory();
    const temporary = join(directory, 'candidate');
    const lease = join(directory, 'lease');
    await writeFile(temporary, 'candidate-owner');
    await writeFile(lease, 'existing-owner');

    await expect(publishPosixLeaseNoReplace(temporary, lease)).rejects.toMatchObject({
      code: 'EEXIST',
    });
    await expect(readFile(lease, 'utf8')).resolves.toBe('existing-owner');
  });

  it('rejects an old operation owner from replacing a newer state transition', async () => {
    const { createXrplProofJournal } = await importJournal();
    const journal = createXrplProofJournal({
      seed: 'sEdCompareAndTransition',
      walletKey: WALLET_KEY,
      directory: await temporaryDirectory(),
    });

    await journal.withLease(async (session) => {
      const initial = await session.read();
      const first = await session.write(
        { ...initial, revision: 1, payment: { operationId: FIRST_OPERATION } },
        { revision: 0, operationId: null, transitionOwnerId: null },
      );
      const firstExpected = {
        revision: first.revision,
        operationId: first.payment.operationId,
        transitionOwnerId: first.transitionOwnerId,
      };
      const second = await session.write(
        { ...first, revision: 2, payment: { operationId: SECOND_OPERATION } },
        firstExpected,
      );

      await expect(
        session.write(
          { ...first, revision: 2, payment: { operationId: FIRST_OPERATION } },
          firstExpected,
        ),
      ).rejects.toMatchObject({ code: 'BITBOOTH_XRPL_JOURNAL_STALE' });
      await expect(session.read()).resolves.toMatchObject(second);
    });
  });

  it('fails closed when a Windows ACL readback includes a broad principal', async () => {
    const { createXrplProofJournal } = await importJournal({ unsafeAcl: true });
    const journal = createXrplProofJournal({
      seed: 'sEdUnsafeAcl',
      walletKey: WALLET_KEY,
      directory: await temporaryDirectory(),
    });

    await expect(journal.withLease(async () => undefined)).rejects.toMatchObject({
      code: 'BITBOOTH_XRPL_JOURNAL_INVALID',
    });
  });

  it('ignores an unpublished lease staging directory left by a pre-owner crash', async () => {
    const { createXrplProofJournal } = await importJournal();
    const directory = await temporaryDirectory();
    const journal = createXrplProofJournal({
      seed: 'sEdLeasePublishCrash',
      walletKey: WALLET_KEY,
      directory,
    });
    await journal.withLease(async () => undefined);
    await mkdir(join(journal.walletDirectory, '.lease.abandoned'), { recursive: true });

    await expect(journal.withLease(async (session) => session.read())).resolves.toMatchObject({
      version: 3,
      walletKey: WALLET_KEY,
    });
  });

  it('rejects symlinks, unexpected owners, and group/other POSIX mode bits', async () => {
    const { assertPrivatePosixMetadata } = await importJournal();
    const safe = {
      uid: 1000,
      mode: 0o100600,
      isSymbolicLink: () => false,
      isFile: () => true,
      isDirectory: () => false,
    };

    expect(() => assertPrivatePosixMetadata(safe, 1000)).not.toThrow();
    expect(() =>
      assertPrivatePosixMetadata({ ...safe, isSymbolicLink: () => true }, 1000),
    ).toThrow();
    expect(() => assertPrivatePosixMetadata({ ...safe, uid: 1001 }, 1000)).toThrow();
    expect(() => assertPrivatePosixMetadata({ ...safe, mode: 0o100640 }, 1000)).toThrow();
  });
});
