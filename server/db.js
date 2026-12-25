import 'dotenv/config'
import pg from 'pg'

const pool = process.env.DATABASE_URL ? new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 8000
}) : null
pool?.on('error', err => console.error('Idle database connection', err.message))
const local = new Map()

export async function initDB() {
  if (!pool) return console.warn('No DATABASE_URL. Local demo stats reset on restart.')
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY, username VARCHAR(32) UNIQUE,
      total_kills INT DEFAULT 0, booyahs INT DEFAULT 0,
      matches_played INT DEFAULT 0, created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS matches (
      id SERIAL PRIMARY KEY, user_id INT REFERENCES users(id),
      passcode VARCHAR(10), placement INT, kills INT,
      survival_seconds INT, played_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS matches_recent ON matches(user_id, played_at DESC, id DESC);
  `)
}

export async function profile(username) {
  if (!pool) {
    if (!local.has(username)) local.set(username, {
      user: { id:local.size+1, username, total_kills:0, booyahs:0, matches_played:0, created_at:new Date() },
      history:[]
    })
    return local.get(username)
  }
  await pool.query('INSERT INTO users(username) VALUES($1) ON CONFLICT(username) DO NOTHING',[username])
  const {rows:[user]} = await pool.query('SELECT * FROM users WHERE username=$1',[username])
  const {rows:history} = await pool.query(
    'SELECT * FROM matches WHERE user_id=$1 ORDER BY played_at DESC,id DESC LIMIT 10',[user.id])
  return {user,history}
}

export async function saveMatch(passcode, results) {
  if (!pool) {
    for (const {username,placement,kills,survival_seconds} of results) {
      const {user,history} = local.get(username)
      user.matches_played++
      user.total_kills += kills
      user.booyahs += Number(placement === 1)
      history.unshift({placement,kills,survival_seconds,passcode,played_at:new Date()})
      history.splice(10)
    }
    return
  }
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    for (const p of [...results].sort((a,b)=>a.userId-b.userId)) {
      await db.query('INSERT INTO matches(user_id,passcode,placement,kills,survival_seconds) VALUES($1,$2,$3,$4,$5)',
        [p.userId,passcode,p.placement,p.kills,p.survival_seconds])
      await db.query('UPDATE users SET matches_played=matches_played+1,total_kills=total_kills+$1,booyahs=booyahs+$2 WHERE id=$3',
        [p.kills,Number(p.placement===1),p.userId])
    }
    await db.query('COMMIT')
  } catch (err) {
    await db.query('ROLLBACK')
    throw err
  } finally { db.release() }
}
