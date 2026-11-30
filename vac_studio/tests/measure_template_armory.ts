/**
 * Video-as-Code Studio - 287-Template Armory Sandboxed Loader & Syntax Dry-Run Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §1.1, §6 RSK-08 & §8.4 TC-TPL-01
 *
 * SPECIFICATION (TC-TPL-01 验收条款):
 * 1. 加载本地 287 套实战模板元数据索引 (openmotion_catalog_index.json)，解析校验耗时 <= 200ms;
 * 2. 支持关键词检索与按 ID 精准装配，模板总数 >= 280;
 * 3. 对含历史语法的模板夹具执行语法沙盒试跑检测 (RSK-08 Dry-Run)，无未捕获异常并产出合规 MotionIR 轨道;
 * 4. 隔离验证: 试跑与暂存装配严禁污染 vac_studio/src/ 目录 (独立文件数校验).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
    catalogTemplateCount: number;
    catalogMeetsMin280: boolean;
    parseAndValidateMs: number;
    within200msBudget: boolean;
    searchMatchedTarget: boolean;
    sandboxDryRunPassed: boolean;
    generatedMotionIrScenes: number;
    srcDirectoryUntouched: boolean;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

export async function runTemplateArmoryBenchmark(): Promise<TemplateArmorySummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M2 GATE: 287-TEMPLATE ARMORY SANDBOX LOADER & SYNTAX TOLERANCE (TC-TPL-01)');
  console.log('Criteria: Catalog >= 280 | Parse <= 200ms | RSK-08 Dry-Run PASS | MotionIR Scene >= 1');
  console.log('='.repeat(80));

  const repoRoot = path.resolve(__dirname, '..', '..');
  const catalogIndexPath = path.join(repoRoot, 'openmotion_catalog_index.json');
  const legacyFixturePath = path.resolve(__dirname, 'fixtures', 'template_legacy_sample.tsx');
  const srcDir = path.resolve(__dirname, '..', 'src');
  const targetTemplateId = 'motion-0220cd62-09db-43d7-87f7-494ec9ee0441';

  const srcFilesBefore = fs.readdirSync(srcDir).sort().join(',');

  let engineLoaded = false;
  let catalogTemplateCount = 0;
  let parseAndValidateMs = -1;
  let searchMatchedTarget = false;
  let sandboxDryRunPassed = false;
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
      catalogTemplateCount = res.catalogCount ?? 0;
      searchMatchedTarget = Boolean(res.searchMatchedTarget);
      sandboxDryRunPassed = Boolean(res.sandboxDryRunPassed);
      generatedMotionIrScenes = res.motionIr?.tracks?.scenes?.length ?? 0;
    } else {
      console.log('[SKELETON-AUDIT] Template Armory hook registered (server/template_armory/loader.ts). Pending implementation.');
    }
  } catch (err: any) {
    console.warn('[TPL-WARN]', err.message);
  }

  const srcFilesAfter = fs.readdirSync(srcDir).sort().join(',');
  const srcDirectoryUntouched = srcFilesBefore === srcFilesAfter;

  const catalogMeetsMin280 = catalogTemplateCount >= 280;
  const within200msBudget = parseAndValidateMs >= 0 && parseAndValidateMs <= 200;

  let passed =
    engineLoaded &&
    catalogMeetsMin280 &&
    within200msBudget &&
    searchMatchedTarget &&
    sandboxDryRunPassed &&
    generatedMotionIrScenes >= 1 &&
    srcDirectoryUntouched;

  let failureReason: string | undefined;
  if (!engineLoaded) {
    passed = false;
    failureReason = 'SKELETON_AUDIT_MODE: Template Armory loader not yet implemented (Pending M2)';
  } else if (!catalogMeetsMin280) {
    passed = false;
    failureReason = `Catalog count too small: ${catalogTemplateCount} (Expected >= 280)`;
  } else if (!within200msBudget) {
    passed = false;
    failureReason = `Parse latency exceeded: ${parseAndValidateMs}ms > 200ms`;
  } else if (!sandboxDryRunPassed || generatedMotionIrScenes < 1) {
    passed = false;
    failureReason = 'RSK-08 sandbox dry-run failed or produced 0 MotionIR scenes';
  } else if (!srcDirectoryUntouched) {
    passed = false;
    failureReason = 'Isolation violation: vac_studio/src/ was mutated during sandbox dry-run';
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
      catalogTemplateCount,
      catalogMeetsMin280,
      parseAndValidateMs,
      within200msBudget,
      searchMatchedTarget,
      sandboxDryRunPassed,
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
  console.log(`  -> Catalog Templates     : ${catalogTemplateCount} (Budget: >= 280)`);
  console.log(`  -> Parse & Validate Time : ${parseAndValidateMs} ms (Budget: <= 200 ms)`);
  console.log(`  -> Target Search Match   : ${searchMatchedTarget ? 'YES' : 'NO'}`);
  console.log(`  -> RSK-08 Sandbox DryRun : ${sandboxDryRunPassed ? 'PASSED' : 'FAILED'}`);
  console.log(`  -> MotionIR Scenes Out   : ${generatedMotionIrScenes} (Budget: >= 1)`);
  console.log(`  -> src/ Isolation Guard  : ${srcDirectoryUntouched ? 'UNTOUCHED' : 'TAMPERED'}`);
  console.log(`\nTC-TPL-01 VERDICT: ${summary.verdict} ${failureReason ? `(${failureReason})` : ''}`);

  return summary;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  runTemplateArmoryBenchmark()
    .then((s) => {
      if (s.verdict !== 'PASSED') process.exit(1);
    })
    .catch((err) => {
      console.error('[TC-TPL-01-FATAL]', err);
      process.exit(1);
    });
}
