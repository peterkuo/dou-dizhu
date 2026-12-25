// Gate 4: Targeted P0/P1 Mutation Testing (12 mutants, 100% KILLED required)
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const MUTANTS = [
  { id: 'M01', file: 'dou-dizhu-core.js', name: 'Allow 2 in straights (disable both rank guards)', from: "if (n >= 5 && counts[12] === 0 && counts[13] === 0 && counts[14] === 0) {", to: "if (n >= 5 && counts[13] === 0 && counts[14] === 0) {" },
  { id: 'M02', file: 'dou-dizhu-core.js', name: 'Disable Rocket beating everything', from: "if (playCombo.type === 'rocket') return true;", to: "if (playCombo.type === 'rocket') return false;" },
  { id: 'M03', file: 'dou-dizhu-core.js', name: 'Invert bomb vs bomb rank comparison', from: 'return playCombo.mainRank > leadCombo.mainRank;', to: 'return playCombo.mainRank < leadCombo.mainRank;' },
  { id: 'M04', file: 'dou-dizhu-core.js', name: 'Break plane duplicate-rank wings (>=3 -> ===3)', from: 'if (counts[start + i] < 3) { ok = false; break; }\n        if (ok) {\n          out.push({ type: \'plane_wings_single\'', to: 'if (counts[start + i] !== 3) { ok = false; break; }\n        if (ok) {\n          out.push({ type: \'plane_wings_single\'' },
  { id: 'M05', file: 'dou-dizhu-core.js', name: 'Disable Spring detection', from: 'const isSpring = landlordWon && state.playsBySeat[farmers[0]] === 0 && state.playsBySeat[farmers[1]] === 0;', to: 'const isSpring = false;' },
  { id: 'M06', file: 'dou-dizhu-core.js', name: 'Break Anti-Spring play count threshold (1 -> 2)', from: 'const isAntiSpring = !landlordWon && state.playsBySeat[state.landlord] === 1;', to: 'const isAntiSpring = !landlordWon && state.playsBySeat[state.landlord] === 2;' },
  { id: 'M07', file: 'dou-dizhu-core.js', name: 'Violate zero-sum scoring (landlordDelta += fd)', from: 'landlordDelta -= fd;', to: 'landlordDelta += fd;' },
  { id: 'M08', file: 'dou-dizhu-core.js', name: 'Leak unrevealed bottom cards in createVisibleState', from: 'const revealedBottom = state.bottomRevealed ? state.bottom.slice() : null;', to: 'const revealedBottom = state.bottom.slice();' },
  { id: 'M09', file: 'dou-dizhu-core.js', name: 'Leak all opponent hands in createVisibleState', from: 'allHands: isFinished ? state.hands.map(h => h.slice()) : null,', to: 'allHands: state.hands.map(h => h.slice()),' },
  { id: 'M10', file: 'dou-dizhu-core.js', name: 'Allow passing on free lead', from: "if (!lead) return { ok: false, error: 'cannot_pass_lead' };", to: 'if (false && !lead) return { ok: false };' },
  { id: 'M11', file: 'dou-dizhu-core.js', name: 'Ignore capMult ceiling', from: 'const effMult = cap > 0 ? Math.min(rawMult * personal, cap) : (rawMult * personal);', to: 'const effMult = rawMult * personal;' },
  { id: 'M12', file: 'dou-dizhu-core.js', name: 'Ignore allowFourWithTwoPair variant toggle', from: 'if (n === 8 && r.allowFourWithTwoPair)', to: 'if (n === 8)' }
];

const work = mkdtempSync(join(tmpdir(), 'ddz-mut-'));
let killed = 0;
try {
  for (const m of MUTANTS) {
    const dir = join(work, m.id);
    cpSync('.', dir, { recursive: true, filter: p => !p.includes('.git') && !p.includes('node_modules') });
    const f = join(dir, m.file);
    const src = readFileSync(f, 'utf8');
    assert.ok(src.includes(m.from), `Mutant anchor missing for ${m.id}`);
    writeFileSync(f, m.id === 'M01'
      ? src.replace(m.from, m.to).replace('if (valid && start !== -1 && start + n - 1 <= 11)', 'if (valid && start !== -1 && start + n - 1 <= 12)').replace('for (let i = 0; i <= 11; i++)', 'for (let i = 0; i <= 12; i++)')
      : src.replace(m.from, m.to));

    let failed = false;
    try {
      execFileSync(process.execPath, [join(dir, 'tools/test-differential.mjs')], { cwd: dir, stdio: 'pipe', timeout: 25000 });
      execFileSync(process.execPath, [join(dir, 'tools/test-properties.mjs')], { cwd: dir, stdio: 'pipe', timeout: 25000 });
    } catch {
      failed = true;
    }
    if (failed) {
      killed++;
      console.log(`KILLED ${m.id}: ${m.name}`);
    } else {
      console.log(`SURVIVED ${m.id}: ${m.name}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

assert.equal(killed, MUTANTS.length, `Only ${killed}/${MUTANTS.length} mutants killed!`);
console.log(`PASS mutation: ${killed}/${MUTANTS.length} KILLED (100%)`);
