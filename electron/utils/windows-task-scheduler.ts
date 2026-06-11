import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

interface WindowsTaskParams {
  taskName: string;
  schedule: string;
  scriptPath: string;
  projectPath: string;
  command: string;
  logPath: string;
  pathEnv?: string;
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function safeTaskName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-');
}

function runSchtasks(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('schtasks.exe', args, {
      windowsHide: true,
      stdio: 'ignore',
    });
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`schtasks.exe ${args.join(' ')} failed with code ${code}`));
    });
    proc.on('error', reject);
  });
}

function dayOfWeekToTaskScheduler(day: string): string {
  const names = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  if (day === '7') return 'SUN';
  const num = Number(day);
  return Number.isInteger(num) && num >= 0 && num <= 6 ? names[num] : day.toUpperCase();
}

function expandDayOfWeek(field: string): string {
  if (field.includes('-')) {
    const [start, end] = field.split('-').map(Number);
    if (Number.isInteger(start) && Number.isInteger(end)) {
      const days: string[] = [];
      for (let day = start; day <= end; day++) {
        days.push(dayOfWeekToTaskScheduler(String(day)));
      }
      return days.join(',');
    }
  }
  return field.split(',').map((day) => dayOfWeekToTaskScheduler(day.trim())).join(',');
}

export function cronToWindowsTaskArgs(cron: string): string[] {
  const [minute, hour, dayOfMonth, month, dayOfWeek] = cron.trim().split(/\s+/);
  if (!minute || !hour || !dayOfMonth || !month || !dayOfWeek) {
    throw new Error(`Unsupported schedule: ${cron}`);
  }

  if (month !== '*') {
    throw new Error(`Windows Task Scheduler month-specific cron is not supported: ${cron}`);
  }

  const time = (h: string, m: string) =>
    `${String(Number(h)).padStart(2, '0')}:${String(Number(m)).padStart(2, '0')}`;

  if (dayOfMonth === '*' && dayOfWeek === '*') {
    if (hour === '*') {
      if (minute === '*') return ['/SC', 'MINUTE', '/MO', '1'];
      if (minute.startsWith('*/')) return ['/SC', 'MINUTE', '/MO', minute.slice(2)];
      return ['/SC', 'HOURLY', '/MO', '1', '/ST', time('0', minute)];
    }

    if (hour.startsWith('*/') && minute !== '*') {
      return ['/SC', 'HOURLY', '/MO', hour.slice(2), '/ST', time('0', minute)];
    }

    if (!hour.includes(',') && !hour.includes('-') && !minute.includes(',') && !minute.includes('-') && !minute.startsWith('*/')) {
      return ['/SC', 'DAILY', '/ST', time(hour, minute)];
    }
  }

  if (dayOfMonth === '*' && dayOfWeek !== '*' && hour !== '*' && minute !== '*') {
    return ['/SC', 'WEEKLY', '/D', expandDayOfWeek(dayOfWeek), '/ST', time(hour, minute)];
  }

  if (dayOfMonth !== '*' && dayOfWeek === '*' && hour !== '*' && minute !== '*') {
    return ['/SC', 'MONTHLY', '/D', dayOfMonth, '/ST', time(hour, minute)];
  }

  throw new Error(`Unsupported Windows Task Scheduler cron pattern: ${cron}`);
}

export async function createWindowsScheduledTask(params: WindowsTaskParams): Promise<void> {
  const taskName = `\\Dorothy\\${safeTaskName(params.taskName)}`;
  const scheduleArgs = cronToWindowsTaskArgs(params.schedule);
  const scriptDir = path.dirname(params.scriptPath);
  const logDir = path.dirname(params.logPath);
  fs.mkdirSync(scriptDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });

  const scriptContent = [
    '$ErrorActionPreference = "Continue"',
    `$env:HOME = ${psQuote(os.homedir())}`,
    params.pathEnv ? `$env:Path = ${psQuote(params.pathEnv)}` : undefined,
    `New-Item -ItemType Directory -Force -Path ${psQuote(logDir)} | Out-Null`,
    `Add-Content -LiteralPath ${psQuote(params.logPath)} -Value "=== Task started at $(Get-Date -Format o) ==="`,
    `Set-Location -LiteralPath ${psQuote(params.projectPath)}`,
    `${params.command} *>> ${psQuote(params.logPath)}`,
    '$exitCode = if ($LASTEXITCODE -ne $null) { $LASTEXITCODE } else { 0 }',
    `Add-Content -LiteralPath ${psQuote(params.logPath)} -Value "=== Task completed at $(Get-Date -Format o) ==="`,
    'exit $exitCode',
    '',
  ].filter((line): line is string => Boolean(line)).join('\r\n');

  fs.writeFileSync(params.scriptPath, scriptContent, 'utf-8');

  await deleteWindowsScheduledTask(params.taskName).catch(() => undefined);
  await runSchtasks([
    '/Create',
    '/TN',
    taskName,
    '/TR',
    `powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "${params.scriptPath}"`,
    ...scheduleArgs,
    '/F',
  ]);
}

export async function deleteWindowsScheduledTask(taskName: string): Promise<void> {
  await runSchtasks(['/Delete', '/TN', `\\Dorothy\\${safeTaskName(taskName)}`, '/F']);
}
