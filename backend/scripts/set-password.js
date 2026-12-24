// Usage: npm run set-password        (interactive)
// Creates/updates backend/data/auth.json with the operator username and a scrypt password hash.
import readline from 'node:readline';
import { setCredentials } from '../services/auth.js';
import { DATA_DIR } from '../config.js';

function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => rl.output.write(s.startsWith(q) ? s : s.replace(/[^\r\n]/g, '*'));
    }
    rl.question(q, (a) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(a);
    });
  });
}

console.log('\n  STRUCTURE X — set operator login\n');
const username = (await ask('  Username: ')).trim();
const p1 = await ask('  Password (min 8 chars): ', true);
const p2 = await ask('  Repeat password: ', true);
if (p1 !== p2) {
  console.error('\n  Passwords do not match. Nothing changed.\n');
  process.exit(1);
}
try {
  setCredentials(username, p1);
  console.log(`\n  Saved. Login is now required.\n  Stored in ${DATA_DIR}/auth.json (password is hashed). Restart not required.\n`);
} catch (e) {
  console.error(`\n  ${e.message}\n`);
  process.exit(1);
}
