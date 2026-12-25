import { Router } from 'express'
import { randomUUID } from 'node:crypto'
import { profile } from './db.js'

const tokens = new Map()
export const routes = Router()
routes.post('/login', async (req,res) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim().normalize() : ''
  if (!/^[\p{L}\p{M}\p{N} _.-]{1,32}$/u.test(username))
    return res.status(400).json({error:'Enter 1–32 letters, numbers, spaces, dots, underscores or hyphens.'})
  const data = await profile(username)
  const token = randomUUID()
  tokens.set(token,data.user)
  setTimeout(()=>tokens.delete(token), 300000).unref()
  res.set('Cache-Control','no-store').json({...data,token})
})

export function identify(socket,next) {
  const token = socket.handshake.auth.token
  socket.data.user = tokens.get(token)
  tokens.delete(token)
  next(socket.data.user ? undefined : new Error('Log in again'))
}
