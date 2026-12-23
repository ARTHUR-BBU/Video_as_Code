/**
 * Video-as-Code Studio - M7 Acceptance Gate Master Formal Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Real FFmpeg MP4/ProRes Production Render & Export Pipeline
 *
 * Executes all 5 M7 E2E flows via `measure_m7_render_e2e.ts`, writes SHA-identical
 * summary JSON to both `vac_studio/tests/m7_gate/m7_gate_summary.json` and
 * `tests/m7_gate/m7_gate_summary.json`, and exits 0 ONLY on full pass.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  runM7RenderE2ESuite,
  type M7RenderE2ESummary
} from './measure_m7_render_e2e.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M7GateMasterSummary {
  acceptanceGate: 'M7_REAL_FFMPEG_MP4_PRORES_RENDER_PIPELINE';
  standard: 'ISO/IEC/IEEE 29148:2018 (M7 Real Headless Chrome CDP + Real FFmpeg/FFprobe + Daemon WS/HTTP)';
  evaluatedAt: string;
  totalDurationSeconds: number;
  criteria: {
    m7RenderE2E: M7RenderE2ESummary;
  };
  overallVerdict: 'M7_GATE_PASSED' | 'M7_GATE_FAILED';
}

export async function runM7GateMasterSuite(): Promise<M7GateMasterSummary> {
  const tStart = performance.now();

  console.log('\n' + '='.repeat(84));
  console.log('VIDEO-AS-CODE STUDIO: M7 ACCEPTANCE GATE MASTER VERIFICATION SUITE');
  console.log('Standard: ISO/IEC/IEEE 29148:2018 | Real FFmpeg MP4/ProRes Render & Export Pipeline');
  console.log('='.repeat(84));

  const e2eSummary = await runM7RenderE2ESuite();
  const totalDuration = +((performance.now() - tStart) / 1000).toFixed(2);
  const passed = e2eSummary.verdict === 'PASSED';

  const masterSummary: M7GateMasterSummary = {
    acceptanceGate: 'M7_REAL_FFMPEG_MP4_PRORES_RENDER_PIPELINE',
    standard:
      'ISO/IEC/IEEE 29148:2018 (M7 Real Headless Chrome CDP + Real FFmpeg/FFprobe + Daemon WS/HTTP)',
    evaluatedAt: new Date().toISOString(),
    totalDurationSeconds: totalDuration,
    criteria: {
      m7RenderE2E: e2eSummary
    },
    overallVerdict: passed ? 'M7_GATE_PASSED' : 'M7_GATE_FAILED'
  };

  const serialized = JSON.stringify(masterSummary, null, 2) + '\n';
  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm7_gate'),
    path.resolve(__dirname, 'm7_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'm7_gate_summary.json'), serialized, 'utf-8');
  }

  console.log('\n' + '='.repeat(84));
  console.log('M7 ACCEPTANCE GATE MASTER SUMMARY:');
  console.log('------------------------------------------------------------------------------------');
  console.log(
    `Flows Passed : ${e2eSummary.passedFlows}/${e2eSummary.totalFlows} | Uncaught Errors: ${e2eSummary.uncaughtPageErrors.length} | Console Errors: ${e2eSummary.consoleErrors.length}`
  );
  if (e2eSummary.failureReason) {
    console.log(`Failure Info : ${e2eSummary.failureReason}`);
  }
  console.log('------------------------------------------------------------------------------------');
  console.log(`OVERALL GATE VERDICT: ${masterSummary.overallVerdict}`);
  console.log(`Total Verification Time: ${totalDuration}s`);
  console.log('='.repeat(84) + '\n');

  return masterSummary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runM7GateMasterSuite()
    .then((summary) => {
      if (summary.overallVerdict !== 'M7_GATE_PASSED') {
        process.exit(1);
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error('[M7-SUITE-FATAL]', err);
      process.exit(1);
    });
}
