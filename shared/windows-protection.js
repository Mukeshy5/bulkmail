import { execFile } from 'node:child_process';
import path from 'node:path';

export function windowsProtection(method, bytes) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
    '$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$result = [System.Security.Cryptography.ProtectedData]::' +
      method +
      '($bytes, $null, $scope)',
    '[Console]::Out.Write([Convert]::ToBase64String($result))',
  ].join('; ');
  const powershell = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  return new Promise((resolve, reject) => {
    const child = execFile(
      powershell,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', windowsHide: true, timeout: 15000 },
      (error, output) => {
        if (error) reject(error);
        else resolve(Buffer.from(output.trim(), 'base64'));
      },
    );
    // execFile reports child-process failures even when stdin closes early.
    child.stdin.on('error', () => {});
    child.stdin.end(bytes.toString('base64'));
  });
}
