import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const WIN_LAUNCH_TIMEOUT_MS = 8_000;

const BLOCKED_DIRECT_EXEC_EXTS = new Set([
  // Windows executables & scripts
  '.exe',
  '.com',
  '.bat',
  '.cmd',
  '.ps1',
  '.psm1',
  '.psd1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.mjs',
  '.cjs',
  '.wsf',
  '.wsh',
  '.msi',
  '.msp',
  '.scr',
  '.hta',
  '.reg',
  '.lnk',
  '.cpl',
  '.dll',
  '.sys',
  '.pif',
  '.application',
  '.gadget',
  '.msc',
  '.jar',
  // Unix / macOS shell scripts & app bundles
  '.sh',
  '.bash',
  '.zsh',
  '.csh',
  '.ksh',
  '.command',
  '.run',
  '.appimage',
]);

function spawnDetached(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: env ? { ...process.env, ...env } : process.env,
    });
    child.once('error', (err) => reject(err));
    child.unref();
    setImmediate(() => resolve());
  });
}

function execPowerShellLaunch(script: string, env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script],
      {
        timeout: WIN_LAUNCH_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 512 * 1024,
        env: { ...process.env, ...env },
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || stdout || err.message || '').trim();
          reject(new Error(detail || err.message));
          return;
        }
        resolve();
      },
    );
  });
}

export async function revealInFileManager(targetPath: string): Promise<{ ok: boolean; message: string }> {
  const absPath = path.resolve(targetPath);
  const stat = await fs.stat(absPath);

  if (process.platform === 'win32') {
    const script = stat.isDirectory()
      ? '$q = [char]34; $psi = New-Object System.Diagnostics.ProcessStartInfo; $psi.FileName = \'explorer.exe\'; $psi.Arguments = $q + $env:DC_TARGET_PATH + $q; $psi.UseShellExecute = $true; [void][System.Diagnostics.Process]::Start($psi)'
      : '$q = [char]34; $psi = New-Object System.Diagnostics.ProcessStartInfo; $psi.FileName = \'explorer.exe\'; $psi.Arguments = \'/select,\' + $q + $env:DC_TARGET_PATH + $q; $psi.UseShellExecute = $true; [void][System.Diagnostics.Process]::Start($psi)';
    await execPowerShellLaunch(script, { DC_TARGET_PATH: absPath });
    return { ok: true, message: '已在资源管理器中定位' };
  }

  if (process.platform === 'darwin') {
    await spawnDetached('open', stat.isDirectory() ? [absPath] : ['-R', absPath]);
    return { ok: true, message: '已在 Finder 中定位' };
  }

  const folder = stat.isDirectory() ? absPath : path.dirname(absPath);
  await spawnDetached('xdg-open', [folder]);
  return { ok: true, message: '已在文件管理器中打开所在目录' };
}

export async function openWithSystemDefault(
  targetPath: string,
): Promise<{ ok: boolean; message: string; fallbackRevealed?: boolean }> {
  const absPath = path.resolve(targetPath);
  const stat = await fs.stat(absPath);

  if (stat.isDirectory()) {
    return revealInFileManager(absPath);
  }

  const ext = path.extname(absPath).toLowerCase();
  if (BLOCKED_DIRECT_EXEC_EXTS.has(ext)) {
    await revealInFileManager(absPath);
    return {
      ok: true,
      fallbackRevealed: true,
      message: `出于安全考虑，${ext} 脚本/可执行文件不直接运行，已为你定位到文件管理器`,
    };
  }

  if (process.platform === 'win32') {
    try {
      await execPowerShellLaunch(
        '$psi = New-Object System.Diagnostics.ProcessStartInfo; $psi.FileName = $env:DC_TARGET_PATH; $psi.UseShellExecute = $true; [void][System.Diagnostics.Process]::Start($psi)',
        { DC_TARGET_PATH: absPath },
      );
      return { ok: true, message: '已使用系统默认应用打开' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/no application is associated/i.test(msg) || /没有应用程序与此操作的指定文件有关联/.test(msg)) {
        await revealInFileManager(absPath);
        return {
          ok: true,
          fallbackRevealed: true,
          message: '未找到默认打开程序，已在资源管理器中定位',
        };
      }
      throw err;
    }
  }

  if (process.platform === 'darwin') {
    await spawnDetached('open', [absPath]);
    return { ok: true, message: '已使用系统默认应用打开' };
  }

  await spawnDetached('xdg-open', [absPath]);
  return { ok: true, message: '已使用系统默认应用打开' };
}
