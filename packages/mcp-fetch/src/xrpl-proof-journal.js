import { execFile } from 'node:child_process';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { chmod, link, lstat, mkdir, open, readFile, rename, rm, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const CONTEXT = 'bitbooth/xrpl-wallet-document/v3';
const DOCUMENT_LIMIT = 2_500_000;

function failure(message, code = 'BITBOOTH_XRPL_JOURNAL_UNAVAILABLE') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function encryptionKey(seed, walletKey) {
  return Buffer.from(
    hkdfSync('sha256', Buffer.from(seed), Buffer.from(walletKey, 'hex'), Buffer.from(CONTEXT), 32),
  );
}

function seal(value, secret, aad) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret, iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return JSON.stringify({
    version: 3,
    algorithm: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  });
}

function openSealed(contents, secret, aad) {
  try {
    const box = JSON.parse(contents);
    if (box?.version !== 3 || box?.algorithm !== 'aes-256-gcm') throw new Error('format');
    const decipher = createDecipheriv('aes-256-gcm', secret, Buffer.from(box.iv, 'base64'));
    decipher.setAAD(Buffer.from(aad));
    decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
    return JSON.parse(
      Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()]).toString(
        'utf8',
      ),
    );
  } catch {
    throw failure(
      'Encrypted XRPL wallet document failed authentication',
      'BITBOOTH_XRPL_JOURNAL_INVALID',
    );
  }
}

function windowsIdentity() {
  const user = process.env.USERNAME;
  const domain = process.env.USERDOMAIN;
  const safe = (value) =>
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 128 &&
    [...value].every(
      (character) => character.charCodeAt(0) > 31 && !'<>:"/\\|?*'.includes(character),
    );
  if (!safe(user) || (domain && !safe(domain))) throw new Error('Windows identity unavailable');
  return domain ? `${domain}\\${user}` : user;
}

async function icacls(path, args) {
  const executable = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe');
  return run(executable, [path, ...args], {
    windowsHide: true,
    timeout: 20_000,
    maxBuffer: 65_536,
  });
}

async function privateWindowsAcl(path) {
  const account = windowsIdentity();
  await icacls(path, ['/reset', '/c', '/q']);
  await icacls(path, ['/inheritance:r', '/c', '/q']);
  await icacls(path, ['/grant:r', `${account}:(F)`, '/c', '/q']);
  const { stdout } = await icacls(path, []);
  const output = String(stdout);
  if (
    !output.toLowerCase().includes(account.toLowerCase()) ||
    !output.includes('(F)') ||
    output.includes('(I)') ||
    /Everyone|Authenticated Users|BUILTIN\\Users|S-1-1-0|S-1-5-11|S-1-5-32-545/i.test(output)
  ) {
    throw new Error('unsafe DACL');
  }
  const entries = output
    .replace(path, '')
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*([^:]+):/)?.[1]?.trim())
    .filter(Boolean);
  if (
    entries.length === 0 ||
    entries.some((entry) => entry.toLowerCase() !== account.toLowerCase())
  ) {
    throw new Error('unexpected DACL principal');
  }
}

export function assertPrivatePosixMetadata(info, expectedUid) {
  if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) {
    throw failure('XRPL state path has an unsafe type', 'BITBOOTH_XRPL_JOURNAL_INVALID');
  }
  if (expectedUid != null && info.uid !== expectedUid) {
    throw failure('XRPL state path has an unexpected owner', 'BITBOOTH_XRPL_JOURNAL_INVALID');
  }
  if ((info.mode & 0o077) !== 0) {
    throw failure('XRPL state path has unsafe permissions', 'BITBOOTH_XRPL_JOURNAL_INVALID');
  }
}

async function secure(path, directory, created = false) {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) {
      throw new Error('unsafe type');
    }
    if (process.platform === 'win32') {
      await privateWindowsAcl(path);
    } else {
      if (created) await chmod(path, directory ? 0o700 : 0o600);
      assertPrivatePosixMetadata(await lstat(path), process.getuid?.());
    }
  } catch {
    throw failure(
      'XRPL state private ownership or permissions could not be verified',
      'BITBOOTH_XRPL_JOURNAL_INVALID',
    );
  }
}

const MOVE_SCRIPT =
  "$ErrorActionPreference='Stop';if (-not ('BBMove' -as [type])) { Add-Type -TypeDefinition 'using System.Runtime.InteropServices;public static class BBMove{[DllImport(\"kernel32.dll\",CharSet=CharSet.Unicode,SetLastError=true)]public static extern bool MoveFileEx(string a,string b,uint f);}' };$f=[uint32]$env:BITBOOTH_MOVE_FLAGS;if(-not [BBMove]::MoveFileEx($env:BITBOOTH_MOVE_FROM,$env:BITBOOTH_MOVE_TO,$f)){throw 'durable move'};'OK'";

async function durableRename(from, to, replace = true) {
  if (process.platform !== 'win32') {
    await rename(from, to);
    return;
  }
  const executable = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const { stdout } = await run(
    executable,
    ['-NoProfile', '-NonInteractive', '-Command', MOVE_SCRIPT],
    {
      windowsHide: true,
      timeout: 20_000,
      maxBuffer: 4096,
      env: {
        ...process.env,
        BITBOOTH_MOVE_FROM: from,
        BITBOOTH_MOVE_TO: to,
        BITBOOTH_MOVE_FLAGS: replace ? '9' : '8',
      },
    },
  );
  if (!String(stdout).includes('OK')) throw new Error('durable rename failed');
}

export async function publishPosixLeaseNoReplace(temporary, leasePath) {
  await link(temporary, leasePath);
}

async function flushDirectory(path) {
  if (process.platform === 'win32') return;
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function ensureDirectory(path) {
  let created = false;
  try {
    await lstat(path);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    await mkdir(path, { recursive: true, mode: 0o700 });
    created = true;
  }
  await secure(path, true, created);
}

async function removeFile(path) {
  try {
    await unlink(path);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

function encryptedDocument(path, directory, secret, aad, fault) {
  async function read({ missingIsInvalid = true } = {}) {
    try {
      await secure(path, false);
      const contents = await readFile(path, 'utf8');
      if (Buffer.byteLength(contents) > DOCUMENT_LIMIT) {
        throw failure(
          'Encrypted XRPL wallet document is oversized',
          'BITBOOTH_XRPL_JOURNAL_INVALID',
        );
      }
      return openSealed(contents, secret, aad);
    } catch (error) {
      if (error?.code === 'ENOENT' && !missingIsInvalid) return null;
      if (error?.code === 'ENOENT') {
        throw failure(
          'Initialized XRPL wallet document is missing',
          'BITBOOTH_XRPL_JOURNAL_INVALID',
        );
      }
      throw error;
    }
  }

  async function write(value) {
    const contents = seal(value, secret, aad);
    if (Buffer.byteLength(contents) > DOCUMENT_LIMIT) {
      throw failure('Encrypted XRPL wallet document exceeds its durable bound');
    }
    const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(contents);
      await handle.sync();
      await handle.close();
      handle = null;
      await secure(temporary, false, true);
      await fault?.('after-temp-fsync', path);
      await durableRename(temporary, path);
      await fault?.('after-rename', path);
      await flushDirectory(directory);
      await fault?.('after-directory-fsync', path);
      await secure(path, false);
    } finally {
      if (handle) await handle.close();
      await removeFile(temporary);
    }
  }

  return { read, write };
}

function alive(pid) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export function createXrplProofJournal({ seed, walletKey, directory, fault } = {}) {
  const root = resolve(
    directory ??
      process.env.BITBOOTH_XRPL_JOURNAL_DIR ??
      join(homedir(), '.bitbooth', 'mcp-fetch', 'xrpl-state'),
  );
  const walletDirectory = join(root, walletKey);
  const path = join(walletDirectory, 'wallet.state');
  const leasePath = join(walletDirectory, 'recovery.lease');
  const secret = encryptionKey(seed, walletKey);
  const aad = `${CONTEXT}/${walletKey}`;
  const documentFile = encryptedDocument(path, walletDirectory, secret, aad, fault);

  async function initializeWallet() {
    await ensureDirectory(root);
    let exists = true;
    try {
      await lstat(walletDirectory);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      exists = false;
    }
    if (exists) {
      await secure(walletDirectory, true);
      await documentFile.read();
      return;
    }

    const staging = join(root, `.${walletKey}.initialize.${randomUUID()}`);
    try {
      await mkdir(staging, { mode: 0o700 });
      await secure(staging, true, true);
      const stagedPath = join(staging, 'wallet.state');
      const stagedFile = encryptedDocument(stagedPath, staging, secret, aad, fault);
      await stagedFile.write({
        version: 3,
        walletKey,
        revision: 0,
        transitionOwnerId: null,
        payment: null,
        explicitResult: null,
        spend: [],
      });
      await flushDirectory(staging);
      try {
        await durableRename(staging, walletDirectory, false);
        await flushDirectory(root);
      } catch {
        await secure(walletDirectory, true);
      }
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    await secure(walletDirectory, true);
    await documentFile.read();
  }

  async function publishedOwner() {
    await secure(leasePath, false);
    try {
      return JSON.parse(await readFile(leasePath, 'utf8'));
    } catch {
      throw failure('XRPL recovery lease owner is malformed', 'BITBOOTH_XRPL_RECOVERY_BUSY');
    }
  }

  async function acquire(ownerId) {
    const temporary = join(walletDirectory, `.lease.${ownerId}.tmp`);
    let handle;
    try {
      handle = await open(temporary, 'wx', 0o600);
      await handle.writeFile(JSON.stringify({ ownerId, pid: process.pid }));
      await handle.sync();
      await handle.close();
      handle = null;
      await secure(temporary, false, true);
      try {
        if (process.platform === 'win32') {
          await durableRename(temporary, leasePath, false);
        } else {
          await publishPosixLeaseNoReplace(temporary, leasePath);
          await removeFile(temporary);
        }
        await flushDirectory(walletDirectory);
        return;
      } catch (publishError) {
        await removeFile(temporary);
        try {
          await lstat(leasePath);
        } catch (error) {
          if (error?.code === 'ENOENT') throw publishError;
          throw error;
        }
      }
    } catch (error) {
      if (handle) await handle.close();
      await removeFile(temporary);
      throw error;
    }

    const current = await publishedOwner();
    if (alive(current?.pid)) {
      throw failure('Another process owns the XRPL recovery lease', 'BITBOOTH_XRPL_RECOVERY_BUSY');
    }
    const stale = `${leasePath}.stale.${randomUUID()}`;
    try {
      await durableRename(leasePath, stale, false);
    } catch {
      return acquire(ownerId);
    }
    await flushDirectory(walletDirectory);
    await rm(stale, { recursive: true, force: true });
    await flushDirectory(walletDirectory);
    return acquire(ownerId);
  }

  async function assertOwner(ownerId) {
    const current = await publishedOwner();
    if (current.ownerId !== ownerId || current.pid !== process.pid) {
      throw failure('XRPL recovery lease ownership changed', 'BITBOOTH_XRPL_RECOVERY_BUSY');
    }
  }

  async function release(ownerId) {
    await assertOwner(ownerId);
    const released = `${leasePath}.released.${ownerId}`;
    await durableRename(leasePath, released, false);
    await flushDirectory(walletDirectory);
    await removeFile(released);
    await flushDirectory(walletDirectory);
  }

  function assertExpected(current, expected) {
    if (
      !expected ||
      current.revision !== expected.revision ||
      (current.payment?.operationId ?? current.explicitResult?.operationId ?? null) !==
        (expected.operationId ?? null) ||
      current.transitionOwnerId !== (expected.transitionOwnerId ?? null)
    ) {
      throw failure(
        'XRPL wallet document transition lost ownership',
        'BITBOOTH_XRPL_JOURNAL_STALE',
      );
    }
  }

  async function withLease(task) {
    await initializeWallet();
    const ownerId = randomUUID();
    await acquire(ownerId);
    try {
      return await task({
        ownerId,
        read: async () => {
          await assertOwner(ownerId);
          return documentFile.read();
        },
        write: async (value, expected) => {
          await assertOwner(ownerId);
          const current = await documentFile.read();
          assertExpected(current, expected);
          const next = { ...value, transitionOwnerId: ownerId };
          await documentFile.write(next);
          await assertOwner(ownerId);
          return next;
        },
      });
    } finally {
      await release(ownerId);
    }
  }

  return { path, walletDirectory, withLease };
}
