import { pathToFileURL } from 'node:url';
import path from 'node:path';
import {
  createVacTempDir,
  markVacTempDirCompleted,
  releaseVacTempDir,
  resolveVacTempRoot,
  sweepVacTemp
} from '../src/utils/vacTemp.js';

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function main(): void {
  const cmd = process.argv[2] || 'help';
  const rootArg = getArg('--root');

  switch (cmd) {
    case 'root': {
      const root = resolveVacTempRoot(rootArg);
      console.log(JSON.stringify({ root }));
      return;
    }
    case 'alloc': {
      const category = getArg('--category') || 'general';
      const label = getArg('--label');
      const runId = getArg('--run-id');
      const skipSweep = process.argv.includes('--skip-sweep');
      const handle = createVacTempDir(category, { root: rootArg, label, runId, skipSweep });
      console.log(
        JSON.stringify({
          dir: handle.dir,
          root: handle.root,
          category: handle.category,
          runId: handle.runId
        })
      );
      return;
    }
    case 'complete': {
      const dir = getArg('--dir');
      if (!dir) throw new Error('Missing --dir');
      markVacTempDirCompleted(dir, rootArg);
      console.log(JSON.stringify({ dir: path.resolve(dir), completed: true }));
      return;
    }
    case 'release': {
      const dir = getArg('--dir');
      if (!dir) throw new Error('Missing --dir');
      const deleted = releaseVacTempDir(dir, rootArg);
      console.log(JSON.stringify({ dir: path.resolve(dir), deleted }));
      return;
    }
    case 'sweep': {
      const res = sweepVacTemp({ root: rootArg });
      console.log(JSON.stringify(res));
      return;
    }
    default: {
      console.error('Usage: vac_temp_cli.ts <root|alloc|complete|release|sweep> [--category <name>] [--label <name>] [--run-id <id>] [--dir <path>] [--root <path>]');
      process.exit(1);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
