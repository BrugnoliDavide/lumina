// Crea un account fotografo da riga di comando (utile prima di esporre il server su Internet).
// Uso: node scripts/create-user.js <email> <password> [nome]
import { db } from '../src/db.js';
import { hashPassword, newId } from '../src/util.js';

const [email, password, ...nameParts] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !password || password.length < 8) {
  console.error('Uso: node scripts/create-user.js <email> <password (min. 8 caratteri)> [nome]');
  process.exit(1);
}
if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
  console.error(`Esiste già un utente con email ${email}. Per cambiare la password usare scripts/reset-password.js`);
  process.exit(1);
}
db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
  .run(newId(), email, nameParts.join(' ').slice(0, 100), await hashPassword(password), Date.now());
console.log(`Account creato: ${email}`);
