import { randomBytes } from 'node:crypto';
import {
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { windowsProtection } from './windows-protection.js';

const directory = () => path.join(os.homedir(), '.bulk-mail');
const filename = (root, port) =>
  path.join(root, `desktop-registration-${port}.key`);
const isWindows = process.platform === 'win32';

export async function publishDesktopRegistrationKey(
  port,
  key,
  root = directory(),
) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const folder = await lstat(root);
  if (
    !folder.isDirectory() ||
    (!isWindows && (folder.uid !== process.getuid() || folder.mode & 0o077))
  ) {
    throw new Error('The desktop registration directory must be private.');
  }
  const destination = filename(root, port);
  const temporary = destination + '.' + randomBytes(12).toString('hex');
  const bytes = Buffer.from(key, 'base64url');
  const content = isWindows ? await windowsProtection('Protect', bytes) : bytes;
  await writeFile(temporary, content, { mode: 0o600, flag: 'wx' });
  try {
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function readDesktopRegistrationKey(port, root = directory()) {
  try {
    const content = await readFile(filename(root, port));
    const bytes = isWindows
      ? await windowsProtection('Unprotect', content)
      : content;
    return bytes.length === 32 ? bytes.toString('base64url') : undefined;
  } catch {
    return undefined;
  }
}
