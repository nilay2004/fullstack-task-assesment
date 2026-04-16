const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'backend', 'notes-api', 'notes.db');
const db = new Database(dbPath);

console.log("\n--- REGISTERED USERS ---");
const users = db.prepare('SELECT id, name, email, lastLogin FROM users').all();
if (users.length === 0) {
    console.log("No users found.");
} else {
    console.table(users);
}

console.log("\n--- LOGIN HISTORY ---");
const history = db.prepare(`
    SELECT h.id, u.name, u.email, h.loginTime 
    FROM login_history h 
    JOIN users u ON h.userId = u.id 
    ORDER BY h.loginTime DESC 
    LIMIT 20
`).all();

if (history.length === 0) {
    console.log("No login history found.");
} else {
    console.table(history);
}

console.log("\n--- ALL NOTES ---");
const notes = db.prepare(`
    SELECT n.id, u.name as owner, n.title, n.tags, n.isPinned, n.updatedAt
    FROM notes n
    JOIN users u ON n.userId = u.id
    ORDER BY n.isPinned DESC, n.updatedAt DESC
`).all();

if (notes.length === 0) {
    console.log("No notes found.");
} else {
    console.table(notes);
}

db.close();
