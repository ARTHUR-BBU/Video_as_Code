/**
 * Video-as-Code Studio - 287-Template Armory Sandboxed Loader & Syntax Dry-Run Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §1.1, §6 RSK-08 & §8.4 TC-TPL-01
 *
 * Independent Verification Design (Zero Engine Self-Reporting):
 * 1. Independently reads `openmotion_catalog_index.json` on disk to establish true catalog count
 *    and verifies `loader.ts` matches it and returns `targetTemplateId` in `matches`.
 * 2. Independently verifies `motionIr` fields (`version === '2.1.0'`, `fps === 60`, `id`, `durationFrames === 180`).
 * 3. Runs a negative control with syntactically broken TSX to prove `loader.ts` actually fails (`sandboxDryRunPassed === false`).
 * 4. Computes a recursive SHA-256 tree snapshot of `vac_studio/src/` before & after to prove 0-byte mutation.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface TemplateArmorySummary {
  testCaseId: 'TC-TPL-01';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §1.1, RSK-08 & §8.4)';
  evaluatedAt: string;
  workload: {
    catalogIndexFile: string;
    sampleTemplateId: string;
    legacyFixtureFile: string;
  };
  metrics: {
    independentDiskCatalogCount: number;
    catalogTemplateCount: number;
    catalogMeetsMin280: boolean;
    parseAndValidateMs: number;
    within200msBudget: boolean;
    searchMatchedTarget: boolean;
    sandboxDryRunPassed: boolean;
    negativeControlRejectedBrokenTsx: boolean;
    motionIrSchemaValid: boolean;
    generatedMotionIrScenes: number;
    srcDirectoryUntouched: boolean;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

function hashDirectoryTree(dirPath: string): string {
  const hash = crypto.createHash('sha256');
  function walk(current: string) {
    const entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      const rel = path.relative(dirPath, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        hash.update(`D:${rel}\n`);
        walk(full);
      } else {
        hash.update(`F:${rel}:`);
        hash.update(fs.readFileSync(full));
        hash.update('\n');
      }
    }
  }
  walk(dirPath);
  return hash.digest('hex');
}

export async function runTemplateArmoryBenchmark(): Promise<TemplateArmorySummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M2 GATE: 287-TEMPLATE ARMORY SANDBOX LOADER & SYNTAX TOLERANCE (TC-TPL-01)');
  console.log('Criteria: Independent count >= 280 | Parse <= 200ms | Negative control | Recursive src/ hash');
  console.log('='.repeat(80));

  const repoRoot = path.resolve(__dirname, '..', '..');
  const catalogIndexPath = path.join(repoRoot, 'openmotion_catalog_index.json');
  const legacyFixturePath = path.resolve(__dirname, 'fixtures', 'template_legacy_sample.tsx');
  const brokenFixturePath = path.resolve(__dirname, 'fixtures', 'template_broken_syntax.tmp.tsx');
  const srcDir = path.resolve(__dirname, '..', 'src');
  const targetTemplateId = 'motion-0220cd62-09db-43d7-87f7-494ec9ee0441';

  // Independent ground-truth catalog count from disk
  const rawCatalog = JSON.parse(fs.readFileSync(catalogIndexPath, 'utf-8')) as Array<{ id: string; title: string }>;
  const independentDiskCatalogCount = Array.isArray(rawCatalog) ? rawCatalog.length : 0;

  // Recursive SHA-256 snapshot of vac_studio/src/ before sandbox dry-run
  const srcTreeHashBefore = hashDirectoryTree(srcDir);

  let engineLoaded = false;
  let catalogTemplateCount = 0;
  let parseAndValidateMs = -1;
  let searchMatchedTarget = false;
  let sandboxDryRunPassed = false;
  let negativeControlRejectedBrokenTsx = false;
  let motionIrSchemaValid = false;
  let generatedMotionIrScenes = 0;

  try {
    const armoryMod = await import('../server/template_armory/loader.js').catch(() => null);
    if (armoryMod && typeof armoryMod.loadCatalogAndDryRun === 'function') {
      engineLoaded = true;
      const t0 = performance.now();
      const res = await armoryMod.loadCatalogAndDryRun({
        catalogIndexPath,
        query: 'Polymarket',
        targetTemplateId,
        legacyFixturePath
      });
      parseAndValidateMs = +(performance.now() - t0).toFixed(3);

      // Independent verification of returned matches & MotionIR contract
      catalogTemplateCount = Array.isArray(res.matches) ? res.catalogCount : 0;
      const foundInMatches = Array.isArray(res.matches) &&
        res.matches.some((m: any) => m.id === targetTemplateId && String(m.title).includes('Polymarket'));
      searchMatchedTarget = foundInMatches && catalogTemplateCount === independentDiskCatalogCount;

      sandboxDryRunPassed = res.sandboxDryRunPassed === true && res.syntaxDiagnosticsCount === 0;
      const scene0 = res.motionIr?.tracks?.scenes?.[0];
      generatedMotionIrScenes = res.motionIr?.tracks?.scenes?.length ?? 0;
      motionIrSchemaValid =
        res.motionIr?.version === '2.1.0' &&
        res.motionIr?.meta?.fps === 60 &&
        scene0?.id === targetTemplateId &&
        scene0?.durationFrames === 180;

      // Negative control: syntactically broken TSX MUST fail dry-run
      fs.writeFileSync(brokenFixturePath, 'export const Broken = ( => { return <div ;; };', 'utf-8');
      const negRes = await armoryMod.loadCatalogAndDryRun({
        catalogIndexPath,
        targetTemplateId,
        legacyFixturePath: brokenFixturePath
      });
      negativeControlRejectedBrokenTsx =
        negRes.sandboxDryRunPassed === false && negRes.syntaxDiagnosticsCount > 0;
    } else {
      console.log('[SKELETON-AUDIT] Template Armory hook registered (server/template_armory/loader.ts). Pending implementation.');
    }
  } catch (err: any) {
    console.warn('[TPL-WARN]', err.message);
  } finally {
    if (fs.existsSync(brokenFixturePath)) {
      try { fs.unlinkSync(brokenFixturePath); } catch {}
    }
  }

  const srcTreeHashAfter = hashDirectoryTree(srcDir);
  const srcDirectoryUntouched = srcTreeHashBefore === srcTreeHashAfter;

  const catalogMeetsMin280 = independentDiskCatalogCount >= 280 && catalogTemplateCount === independentDiskCatalogCount;
  const within200msBudget = parseAndValidateMs >= 0 && parseAndValidateMs <= 200;

  let passed =
    engineLoaded &&
    catalogMeetsMin280 &&
    within200msBudget &&
    searchMatchedTarget &&
    sandboxDryRunPassed &&
    negativeControlRejectedBrokenTsx &&
    motionIrSchemaValid &&
    generatedMotionIrScenes >= 1 &&
    srcDirectoryUntouched;

  let failureReason: string | undefined;
  if (!engineLoaded) {
    passed = false;
    failureReason = 'SKELETON_AUDIT_MODE: Template Armory loader not yet implemented (Pending M2)';
  } else if (!catalogMeetsMin280) {
    passed = false;
    failureReason = `Catalog count mismatch or too small: reported=${catalogTemplateCount}, disk=${independentDiskCatalogCount}`;
  } else if (!within200msBudget) {
    passed = false;
    failureReason = `Parse latency exceeded: ${parseAndValidateMs}ms > 200ms`;
  } else if (!searchMatchedTarget) {
    passed = false;
    failureReason = `Search failed to match target template ${targetTemplateId}`;
  } else if (!sandboxDryRunPassed || !motionIrSchemaValid || generatedMotionIrScenes < 1) {
    passed = false;
    failureReason = 'RSK-08 sandbox dry-run failed or produced invalid MotionIR';
  } else if (!negativeControlRejectedBrokenTsx) {
    passed = false;
    failureReason = 'Negative control failed: broken TSX was not rejected by sandbox dry-run';
  } else if (!srcDirectoryUntouched) {
    passed = false;
    failureReason = 'Isolation violation: vac_studio/src/ recursive SHA-256 changed during sandbox dry-run';
  }

  const summary: TemplateArmorySummary = {
    testCaseId: 'TC-TPL-01',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §1.1, RSK-08 & §8.4)',
    evaluatedAt: new Date().toISOString(),
    workload: {
      catalogIndexFile: 'openmotion_catalog_index.json',
      sampleTemplateId: targetTemplateId,
      legacyFixtureFile: 'tests/fixtures/template_legacy_sample.tsx'
    },
    metrics: {
      independentDiskCatalogCount,
      catalogTemplateCount,
      catalogMeetsMin280,
      parseAndValidateMs,
      within200msBudget,
      searchMatchedTarget,
      sandboxDryRunPassed,
      negativeControlRejectedBrokenTsx,
      motionIrSchemaValid,
      generatedMotionIrScenes,
      srcDirectoryUntouched
    },
    verdict: passed ? 'PASSED' : 'FAILED',
    failureReason
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm2_gate'),
    path.resolve(__dirname, 'm2_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'template_armory_summary.json'), JSON.stringify(summary, null, 2), 'utf-8');
  }

  console.log(`\n[TC-TPL-01 METRICS]`);
  console.log(`  -> Catalog Templates     : ${catalogTemplateCount} / disk ${independentDiskCatalogCount} (Budget: >= 280)`);
  console.log(`  -> Parse & Validate Time : ${parseAndValidateMs} ms (Budget: <= 200 ms)`);
  console.log(`  -> Target Search Match   : ${searchMatchedTarget ? 'YES' : 'NO'}`);
  console.log(`  -> RSK-08 Sandbox DryRun : ${sandboxDryRunPassed ? 'PASSED' : 'FAILED'}`);
  console.log(`  -> Negative Control TSX  : ${negativeControlRejectedBrokenTsx ? 'REJECTED' : 'FAILED'}`);
  console.log(`  -> MotionIR Schema Valid : ${motionIrSchemaValid ? 'YES' : 'NO'} (${generatedMotionIrScenes} scene)`);
  console.log(`  -> src/ Recursive SHA    : ${srcDirectoryUntouched ? 'UNTOUCHED' : 'TAMPERED'}`);
  console.log(`\nTC-TPL-01 VERDICT: ${summary.verdict} ${failureReason ? `(${failureReason})` : ''}`);

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runTemplateArmoryBenchmark()
    .then((s) => {
      if (s.verdict !== 'PASSED') process.exit(1);
    })
    .catch((err) => {
      console.error('[TC-TPL-01-FATAL]', err);
      process.exit(1);
    });
}
