const db = require('./database');

const email = process.argv[2]?.trim().toLowerCase();

if (!email) {
  console.error(
    'Run node make-admin.js your-email@example.com'
  );
  process.exit(1);
}

const result = db.prepare(`
  UPDATE users
  SET role = 'admin'
  WHERE email = ?
`).run(email);

db.close();

if (result.changes === 0) {
  console.error(
    'Account not found. Register this email first.'
  );
  process.exit(1);
}

console.log(
  'Administrator access enabled for this account.'
);