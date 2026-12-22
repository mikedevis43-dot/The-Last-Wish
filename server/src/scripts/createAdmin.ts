import { pool } from '../db.js';
import { hashPassword } from '../crypto.js';
import { migrate } from '../migrate.js';

// Usage: ADMIN_EMAIL=.. ADMIN_NAME=.. ADMIN_PASSWORD=.. ADMIN_ROLE=owner node dist/scripts/createAdmin.js
const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const name = process.env.ADMIN_NAME?.trim() || 'Admin';
const password = process.env.ADMIN_PASSWORD ?? '';
const role = process.env.ADMIN_ROLE ?? 'owner';
if (!email || password.length < 12) {
  console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (at least 12 characters).');
  process.exit(1);
}
await migrate();
await pool.query(
  `INSERT INTO admin_users(name, email, password_hash, role) VALUES ($1,$2,$3,$4)
   ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash, role=EXCLUDED.role, name=EXCLUDED.name, status='active'`,
  [name, email, await hashPassword(password), role]);
await pool.query("INSERT INTO admin_audit_logs(action, entity_type, entity_id) VALUES ('admin.create_or_reset', 'admin_user', $1)", [email]);
console.log(`Admin ${email} (${role}) ready.`);
await pool.end();
