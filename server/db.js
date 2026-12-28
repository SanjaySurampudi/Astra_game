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
  if (!pool) {
    if(process.env.RENDER || process.env.NODE_ENV==='production')throw Error('DATABASE_URL required')
    return console.warn('No DATABASE_URL. Local demo stats reset on restart.')
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS rooms (
      code varchar(4) PRIMARY KEY, members jsonb NOT NULL, banned jsonb NOT NULL
    );
    ALTER TABLE rooms ADD COLUMN IF NOT EXISTS rules jsonb NOT NULL DEFAULT '{}'::jsonb;
    ALTER TABLE rooms ENABLE ROW LEVEL SECURITY;
    UPDATE rooms SET banned='[]'::jsonb WHERE banned<>'[]'::jsonb;
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY, username VARCHAR(32) UNIQUE,
      total_kills INT DEFAULT 0, booyahs INT DEFAULT 0,
      matches_played INT DEFAULT 0, created_at TIMESTAMP DEFAULT NOW()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS settings JSONB NOT NULL DEFAULT '{}'::jsonb;
    CREATE TABLE IF NOT EXISTS matches (
      id SERIAL PRIMARY KEY, user_id INT REFERENCES users(id),
      passcode VARCHAR(10), placement INT, kills INT,
      survival_seconds INT, played_at TIMESTAMP DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS matches_recent ON matches(user_id, played_at DESC, id DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS users_name_ci ON users(lower(username));
    CREATE TABLE IF NOT EXISTS credentials (
      user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      password_hash TEXT NOT NULL
    );
    ALTER TABLE credentials ENABLE ROW LEVEL SECURITY;
    ALTER TABLE credentials ADD COLUMN IF NOT EXISTS recovery_email text, ADD COLUMN IF NOT EXISTS auth_id uuid;
    CREATE UNIQUE INDEX IF NOT EXISTS verified_email ON credentials(recovery_email);
    CREATE UNIQUE INDEX IF NOT EXISTS verified_identity ON credentials(auth_id);
  `)
}

export async function readRooms(){
  return pool?(await pool.query('SELECT code,members,banned,rules FROM rooms')).rows:[]
}
export async function persistRoom(code,members,banned,rules={}){
  if(!pool)return
  if(!members.length)return pool.query('DELETE FROM rooms WHERE code=$1',[code])
  const list=members.map(({id,userId,username,team})=>({id,userId,username,team}))
  await pool.query(`INSERT INTO rooms(code,members,banned,rules) VALUES($1,$2,$3,$4)
    ON CONFLICT(code) DO UPDATE SET members=excluded.members,banned=excluded.banned,rules=excluded.rules`,
    [code,JSON.stringify(list),JSON.stringify(banned),JSON.stringify(rules)])
}

export async function register(username,hash) {
  if (!pool) {
    if([...local.keys()].some(n=>n.toLowerCase()===username.toLowerCase()))return null
    local.set(username, {
      user: { id:local.size+1, username, total_kills:0, booyahs:0, matches_played:0, created_at:new Date() },
      history:[],hash,settings:{}
    })
    return local.get(username).user.id
  }
  const {rows}=await pool.query(`
    WITH account AS (INSERT INTO users(username) VALUES($1) ON CONFLICT DO NOTHING RETURNING id)
    INSERT INTO credentials(user_id,password_hash) SELECT id,$2 FROM account RETURNING user_id`,[username,hash])
  return rows[0]?.user_id
}

export async function credential(username){
  if(!pool){
    const row=[...local.values()].find(r=>r.user.username.toLowerCase()===username.toLowerCase())
    return row && {id:row.user.id,hash:row.hash}
  }
  const {rows}=await pool.query('SELECT id,password_hash AS hash FROM users JOIN credentials ON user_id=id WHERE lower(username)=lower($1)',[username])
  return rows[0]
}

export async function profile(id) {
  if(!pool){
    const {user,history,settings}=[...local.values()].find(r=>r.user.id===id)
    return {user,history,settings}
  }
  const {rows:[{settings,...user}]} = await pool.query('SELECT id,username,total_kills,booyahs,matches_played,created_at,settings,auth_id IS NOT NULL AS verified FROM users JOIN credentials ON user_id=id WHERE id=$1',[id])
  const {rows:history} = await pool.query(
    'SELECT * FROM matches WHERE user_id=$1 ORDER BY played_at DESC,id DESC LIMIT 10',[user.id])
  return {user,history,settings}
}

export async function saveSettings(id,patch){
  if(!pool){
    const row=[...local.values()].find(r=>r.user.id===id)
    return Object.assign(row.settings,patch)
  }
  const {rows}=await pool.query('UPDATE users SET settings=settings || $2::jsonb WHERE id=$1 RETURNING settings',[id,JSON.stringify(patch)])
  return rows[0].settings
}

export async function recoveryUser(email){
  if(!pool)return [...local.values()].find(r=>r.email===email)?.user.id
  const {rows}=await pool.query('SELECT user_id FROM credentials WHERE recovery_email=$1',[email])
  return rows[0]?.user_id
}
export async function verifyAddress(id,email,uid){
  if(!pool){
    const r=[...local.values()].find(r=>r.user.id===id)
    if(!r||r.uid||await recoveryUser(email))return false
    Object.assign(r,{uid,email})
    r.user.verified=true
    return true
  }
  try{
    return (await pool.query('UPDATE credentials SET recovery_email=$2,auth_id=$3 WHERE user_id=$1 AND auth_id IS NULL',[id,email,uid])).rowCount===1
  }catch(err){if(err.code==='23505')return false;throw err}
}
export async function changePassword(id,email,uid,hash){
  if(!pool){
    const r=[...local.values()].find(r=>r.user.id===id&&r.uid===uid&&r.email===email)
    if(r)r.hash=hash
    return !!r
  }
  return (await pool.query('UPDATE credentials SET password_hash=$4 WHERE user_id=$1 AND recovery_email=$2 AND auth_id=$3',[id,email,uid,hash])).rowCount===1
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
