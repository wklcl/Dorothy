import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const isWindows = process.platform === 'win32';

type EnvLike = Record<string, string | undefined>;

export function getPathEnvKey(env: EnvLike = process.env): string {
  return Object.keys(env).find((key) => key.toLowerCase() === 'path') || 'PATH';
}

export function getPathEnv(env: EnvLike = process.env): string {
  return env[getPathEnvKey(env)] || '';
}

export function withPathEnv(
  env: EnvLike,
  fullPath: string,
): NodeJS.ProcessEnv {
  return {
    ...env,
    [getPathEnvKey(env)]: fullPath,
  } as NodeJS.ProcessEnv;
}

export function getLoginShell(): string {
  if (isWindows) {
    return process.env.DOROTHY_SHELL || 'powershell.exe';
  }
  return process.env.SHELL || '/bin/zsh';
}

export function getInteractiveShellArgs(): string[] {
  if (isWindows) {
    return ['-NoLogo'];
  }
  return ['-l'];
}

export function getShellCommandArgs(command: string, options: { skipProfile?: boolean } = {}): string[] {
  if (isWindows) {
    return [
      '-NoLogo',
      ...(options.skipProfile ? ['-NoProfile'] : []),
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      command,
    ];
  }

  const shell = path.basename(getLoginShell());
  if (options.skipProfile && shell.includes('zsh')) {
    return ['--no-rcs', '-c', command];
  }
  return ['-l', '-c', command];
}

export function shellQuote(value: string): string {
  if (isWindows) {
    return `'${value.replace(/'/g, "''")}'`;
  }
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function commandPath(value: string): string {
  return isWindows ? `& ${shellQuote(value)}` : shellQuote(value);
}

export function buildChangeDirectoryCommand(cwd: string, command: string): string {
  if (isWindows) {
    return `Set-Location -LiteralPath ${shellQuote(cwd)}; ${command}`;
  }
  return `cd ${shellQuote(cwd)} && ${command}`;
}

export function createTempCommandScript(name: string, command: string): { filePath: string; invocation: string } {
  const safeName = name.replace(/[^a-zA-Z0-9._-]/g, '-');
  if (isWindows) {
    const filePath = path.join(os.tmpdir(), `${safeName}.ps1`);
    fs.writeFileSync(filePath, `${command}\r\n`, 'utf-8');
    return {
      filePath,
      invocation: `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File ${shellQuote(filePath)}`,
    };
  }

  const filePath = path.join(os.tmpdir(), `${safeName}.sh`);
  fs.writeFileSync(filePath, `#!/bin/bash\n${command}\n`, { mode: 0o755 });
  return {
    filePath,
    invocation: `bash ${shellQuote(filePath)}`,
  };
}

function executableNames(binaryName: string): string[] {
  if (!isWindows || path.extname(binaryName)) {
    return [binaryName];
  }
  return [`${binaryName}.cmd`, `${binaryName}.exe`, `${binaryName}.bat`, `${binaryName}.ps1`, binaryName];
}

export function getDefaultCliSearchDirs(homeDir = os.homedir()): string[] {
  const dirs = isWindows
    ? [
        path.join(homeDir, 'AppData', 'Roaming', 'npm'),
        path.join(homeDir, 'AppData', 'Local', 'Programs'),
        path.join(homeDir, '.local', 'bin'),
      ]
    : [
        '/opt/homebrew/bin',
        '/usr/local/bin',
        path.join(homeDir, '.local/bin'),
        path.join(homeDir, 'Library/pnpm'),
        path.join(homeDir, '.yarn/bin'),
      ];

  const nvmDir = path.join(homeDir, '.nvm/versions/node');
  if (fs.existsSync(nvmDir)) {
    try {
      for (const version of fs.readdirSync(nvmDir)) {
        dirs.push(path.join(nvmDir, version, 'bin'));
      }
    } catch {
      // Ignore unreadable nvm directories.
    }
  }

  for (const dir of getPathEnv().split(path.delimiter)) {
    if (dir) dirs.push(dir);
  }

  return Array.from(new Set(dirs.filter(Boolean)));
}

export async function findExecutable(binaryName: string, extraDirs: string[] = []): Promise<string> {
  const dirs = Array.from(new Set([...extraDirs.filter(Boolean), ...getDefaultCliSearchDirs()]));
  for (const dir of dirs) {
    for (const name of executableNames(binaryName)) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  try {
    const lookup = isWindows ? 'where.exe' : 'which';
    const childProcess = await import('child_process') as typeof import('child_process') & {
      execFile?: typeof import('child_process').execFile;
      default?: Partial<typeof import('child_process')>;
    };
    const execFileFn = childProcess.execFile || childProcess.default?.execFile;
    const execFn = childProcess.exec || childProcess.default?.exec;
    const stdout = await new Promise<string>((resolve, reject) => {
      const callback = (err: Error | null, out: string | Buffer | { stdout?: string | Buffer }) => {
        if (err) {
          reject(err);
          return;
        }
        if (out && typeof out === 'object' && 'stdout' in out) {
          resolve(String(out.stdout || ''));
          return;
        }
        resolve(String(out || ''));
      };

      const env = withPathEnv(process.env, dirs.join(path.delimiter));
      if (typeof execFileFn === 'function') {
        execFileFn(lookup, [binaryName], {
          env,
          timeout: 5000,
          windowsHide: true,
        }, callback);
      } else if (typeof execFn === 'function') {
        execFn(`${lookup} ${binaryName}`, {
          env,
          timeout: 5000,
          windowsHide: true,
        }, callback);
      } else {
        reject(new Error('child_process.exec is unavailable'));
      }
    });
    const first = stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (first) return first;
  } catch {
    // Fall through to the binary name and let the caller try PATH resolution.
  }

  return binaryName;
}

export function scriptExtension(): '.ps1' | '.sh' {
  return isWindows ? '.ps1' : '.sh';
}
