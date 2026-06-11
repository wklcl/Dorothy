import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const isWindows = process.platform === 'win32';

const bin = (name) => isWindows ? `${name}.cmd` : name;

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || repoRoot,
      env: options.env || process.env,
      stdio: 'inherit',
      shell: isWindows,
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} ${args.join(' ')} exited with code ${code}`));
      }
    });
    child.on('error', reject);
  });
}

const moves = [
  {
    from: path.join(repoRoot, 'src', 'app', 'api'),
    to: path.join(repoRoot, 'src', 'app', '_api_backup'),
    optional: false,
  },
  {
    from: path.join(repoRoot, 'src', 'app', 'icon.tsx'),
    to: path.join(repoRoot, 'src', 'app', '_icon_backup.tsx'),
    optional: true,
  },
];

function moveAside({ from, to, optional }) {
  if (!fs.existsSync(from)) {
    if (optional) return;
    throw new Error(`Required path not found: ${from}`);
  }
  if (fs.existsSync(to)) {
    throw new Error(`Backup path already exists: ${to}. Restore or remove it before building.`);
  }
  fs.renameSync(from, to);
}

function restoreMoves() {
  for (const { from, to } of [...moves].reverse()) {
    if (fs.existsSync(to) && !fs.existsSync(from)) {
      fs.renameSync(to, from);
    }
  }
}

async function main() {
  try {
    for (const move of moves) {
      moveAside(move);
    }

    await run(bin('npx'), ['next', 'build'], {
      env: {
        ...process.env,
        ELECTRON_BUILD: '1',
      },
    });
  } finally {
    restoreMoves();
  }

  await run(bin('npx'), ['tsc', '-p', 'electron/tsconfig.json']);

  for (const pkg of [
    'mcp-orchestrator',
    'mcp-telegram',
    'mcp-kanban',
    'mcp-vault',
    'mcp-socialdata',
    'mcp-x',
    'mcp-world',
  ]) {
    const cwd = path.join(repoRoot, pkg);
    await run(bin('npm'), ['install'], { cwd });
    await run(bin('npm'), ['run', 'build'], { cwd });
  }
}

main().catch((err) => {
  restoreMoves();
  console.error(err);
  process.exit(1);
});
