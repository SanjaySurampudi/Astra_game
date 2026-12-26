import express from 'express'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { Server } from 'socket.io'
import { initDB } from './db.js'
import { routes, identify } from './authRoutes.js'
import { manageRooms } from './roomManager.js'

await initDB()
const app = express()
if(process.env.RENDER)app.set('trust proxy',1)
app.use(express.json({limit:'6kb'}))
app.use('/api', routes)
app.get('/health', (_,res)=>res.json({ok:true}))
app.use(express.static(fileURLToPath(new URL('../public/',import.meta.url))))
app.use((err,req,res,next)=>{
  console.error(err.message)
  res.status(err.status || 500).json({error:'Request failed'})
})
const server = createServer(app)
const io = new Server(server,{maxHttpBufferSize:4096})
io.use(identify)
await manageRooms(io)
const port = process.env.PORT || 3000
server.listen(port,()=>console.log('Astra Island listening on',port))
