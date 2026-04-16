const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');

const app = express();
const PORT = 5000;
const SECRET_KEY = 'your-secret-key'; // In a real app, use an environment variable

// Database Setup
const db = new Database(path.join(__dirname, 'notes.db'));

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name TEXT NOT NULL,
    lastLogin TEXT
  );

  CREATE TABLE IF NOT EXISTS login_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    loginTime TEXT NOT NULL,
    FOREIGN KEY (userId) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    tags TEXT DEFAULT '',
    isPinned INTEGER DEFAULT 0,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    FOREIGN KEY (userId) REFERENCES users(id)
  );
`);

// Check if columns exist and add them if not (for migration)
try {
  db.prepare("ALTER TABLE notes ADD COLUMN tags TEXT DEFAULT ''").run();
} catch (e) {}
try {
  db.prepare("ALTER TABLE notes ADD COLUMN isPinned INTEGER DEFAULT 0").run();
} catch (e) {}
try {
  db.prepare("ALTER TABLE users ADD COLUMN lastLogin TEXT").run();
} catch (e) {}

app.use(cors());
app.use(bodyParser.json());

// Auth Middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ message: 'Authentication required' });

  jwt.verify(token, SECRET_KEY, (err, user) => {
    if (err) return res.status(403).json({ message: 'Invalid or expired token' });
    req.user = user;
    next();
  });
};

// --- AUTH ENDPOINTS ---

// Register
app.post('/register', (req, res) => {
  const { email, password, name } = req.body;

  if (!email || !password || !name) {
    return res.status(400).json({ message: 'All fields are required' });
  }

  try {
    const hashedPassword = bcrypt.hashSync(password, 10);
    const stmt = db.prepare('INSERT INTO users (email, password, name) VALUES (?, ?, ?)');
    const info = stmt.run(email, hashedPassword, name);
    res.status(201).json({ id: info.lastInsertRowid, message: 'User registered successfully' });
  } catch (err) {
    if (err.message.includes('UNIQUE constraint failed')) {
      return res.status(400).json({ message: 'Email already exists' });
    }
    res.status(500).json({ message: 'Registration failed' });
  }
});

// Login
app.post('/login', (req, res) => {
  const { email, password } = req.body;

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ message: 'Invalid email or password' });
  }

  const token = jwt.sign({ id: user.id, email: user.email, name: user.name }, SECRET_KEY, { expiresIn: '24h' });
  
  // Log login
  const now = new Date().toISOString();
  db.prepare('UPDATE users SET lastLogin = ? WHERE id = ?').run(now, user.id);
  db.prepare('INSERT INTO login_history (userId, loginTime) VALUES (?, ?)').run(user.id, now);

  res.json({ token, user: { id: user.id, email: user.email, name: user.name } });
});

// --- NOTES ENDPOINTS (Protected) ---

// GET /notes - Get notes for current user
app.get('/notes', authenticateToken, (req, res) => {
  const { search, tag } = req.query;
  let notes;

  if (search || tag) {
    let queryStr = 'SELECT * FROM notes WHERE userId = ?';
    const params = [req.user.id];

    if (search) {
      queryStr += ' AND (title LIKE ? OR content LIKE ? OR tags LIKE ?)';
      const likeParam = `%${search}%`;
      params.push(likeParam, likeParam, likeParam);
    }

    if (tag) {
      queryStr += ' AND tags LIKE ?';
      params.push(`%${tag}%`);
    }

    queryStr += ' ORDER BY isPinned DESC, updatedAt DESC';
    notes = db.prepare(queryStr).all(...params);
  } else {
    notes = db.prepare('SELECT * FROM notes WHERE userId = ? ORDER BY isPinned DESC, updatedAt DESC')
      .all(req.user.id);
  }

  res.json(notes);
});

// GET /tags - Get all unique tags for user
app.get('/tags', authenticateToken, (req, res) => {
  const notes = db.prepare('SELECT tags FROM notes WHERE userId = ?').all(req.user.id);
  const tags = new Set();
  notes.forEach(n => {
    if (n.tags) {
      n.tags.split(',').map(t => t.trim()).filter(t => t).forEach(t => tags.add(t));
    }
  });
  res.json(Array.from(tags));
});

// GET /notes/:id - Get a specific note
app.get('/notes/:id', authenticateToken, (req, res) => {
  const note = db.prepare('SELECT * FROM notes WHERE id = ? AND userId = ?').get(req.params.id, req.user.id);
  if (note) {
    res.json(note);
  } else {
    res.status(404).json({ message: 'Note not found' });
  }
});

// POST /notes - Create a new note
app.post('/notes', authenticateToken, (req, res) => {
  const { title, content, tags, isPinned } = req.body;
  if (!title || title.trim() === '') {
    return res.status(400).json({ message: 'Title must not be empty' });
  }

  const now = new Date().toISOString();
  const stmt = db.prepare('INSERT INTO notes (userId, title, content, tags, isPinned, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const info = stmt.run(req.user.id, title.trim(), content || '', tags || '', isPinned ? 1 : 0, now, now);

  res.status(201).json({ id: info.lastInsertRowid, title, content, tags, isPinned, createdAt: now, updatedAt: now });
});

// PUT /notes/:id - Update an existing note
app.put('/notes/:id', authenticateToken, (req, res) => {
    const { title, content, tags, isPinned } = req.body;
    
    if (title !== undefined && title.trim() === '') {
        return res.status(400).json({ message: 'Title must not be empty' });
    }

    const now = new Date().toISOString();
    const stmt = db.prepare(`
        UPDATE notes 
        SET title = COALESCE(?, title), 
            content = COALESCE(?, content), 
            tags = COALESCE(?, tags),
            isPinned = COALESCE(?, isPinned),
            updatedAt = ? 
        WHERE id = ? AND userId = ?
    `);
    
    const info = stmt.run(title, content, tags, isPinned !== undefined ? (isPinned ? 1 : 0) : null, now, req.params.id, req.user.id);

    if (info.changes > 0) {
        const updatedNote = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id);
        res.json(updatedNote);
    } else {
        res.status(404).json({ message: 'Note not found' });
    }
});

// DELETE /notes/:id - Delete a note
app.delete('/notes/:id', authenticateToken, (req, res) => {
    const info = db.prepare('DELETE FROM notes WHERE id = ? AND userId = ?').run(req.params.id, req.user.id);
    
    if (info.changes > 0) {
        res.json({ message: 'Note deleted successfully' });
    } else {
        res.status(404).json({ message: 'Note not found' });
    }
});

app.listen(PORT, () => {
    console.log(`Server is running on http://localhost:${PORT}`);
});
