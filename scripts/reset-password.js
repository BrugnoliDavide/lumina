// Uso: node scripts/reset-password.js <email> <nuova-password>
import { db } from '../src/db.js';
import { hashPassword } from '../src/util.js';

const [email, password] = process.argv.slice(2);
if (!email || !password || password.length < 8) {
  console.error('Uso: node scripts/reset-password.js <email> <nuova-password (min. 8 caratteri)>');
  process.exit(1);
}
const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
if (!user) {
  console.error(`Nessun utente con email ${email}`);
  process.exit(1);
}
db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(password), user.id);
db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
console.log(`Password aggiornata per ${email}. Tutte le sessioni attive sono state chiuse.`);
