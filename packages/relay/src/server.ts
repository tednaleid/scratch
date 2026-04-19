import { createServer, type Server as HttpServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocket, WebSocketServer } from 'ws'

export const RELAY_NAME = '@scratch/relay'

export type RelayOptions = {
  port?: number
  host?: string
  maxMessageBytes?: number
  maxRoomSize?: number
  onStart?: (url: string) => void
}

const DEFAULT_MAX_MESSAGE_BYTES = 512 * 1024
const DEFAULT_MAX_ROOM_SIZE = 32
const ROOM_ID_RE = /^[A-Za-z0-9_-]{8,32}$/

export type RelayHandle = {
  url: string
  port: number
  http: HttpServer
  stop: () => Promise<void>
  roomCount: () => number
  peerCountFor: (roomId: string) => number
  // Test hook: simulate a network blip by abruptly closing every socket in a
  // room. The relay keeps running; peers should reconnect on their own.
  // Returns the number of sockets closed.
  dropPeersIn: (roomId: string) => number
}

export async function startRelay(opts: RelayOptions = {}): Promise<RelayHandle> {
  const maxMessageBytes = opts.maxMessageBytes ?? DEFAULT_MAX_MESSAGE_BYTES
  const maxRoomSize = opts.maxRoomSize ?? DEFAULT_MAX_ROOM_SIZE
  const rooms = new Map<string, Set<WebSocket>>()
  const socketRoom = new WeakMap<WebSocket, string>()

  const http = createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('ok')
      return
    }
    res.writeHead(404)
    res.end()
  })

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxMessageBytes,
  })

  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const roomId = url.pathname.slice(1)
    if (!ROOM_ID_RE.test(roomId)) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      let room = rooms.get(roomId)
      if (!room) {
        room = new Set()
        rooms.set(roomId, room)
      }
      if (room.size >= maxRoomSize) {
        ws.close(1008, 'room full')
        return
      }
      room.add(ws)
      socketRoom.set(ws, roomId)
      console.log(`[relay] open room=${roomId} size=${room.size}`)

      ws.on('error', (err) => {
        console.warn(`[relay] socket error in room=${roomId}: ${err.message}`)
      })

      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          ws.close(1003, 'binary only')
          return
        }
        const bytes = data as Buffer
        if (bytes.byteLength > maxMessageBytes) {
          ws.close(1009, 'too large')
          return
        }
        for (const peer of room!) {
          if (peer !== ws && peer.readyState === WebSocket.OPEN) {
            peer.send(bytes, { binary: true })
          }
        }
      })

      ws.on('close', () => {
        const r = rooms.get(roomId)
        if (!r) return
        r.delete(ws)
        console.log(`[relay] close room=${roomId} size=${r.size}`)
        if (r.size === 0) rooms.delete(roomId)
      })
    })
  })

  const host = opts.host ?? '127.0.0.1'
  await new Promise<void>((resolve) => {
    http.listen(opts.port ?? 0, host, () => resolve())
  })
  const address = http.address() as AddressInfo
  const port = address.port
  const url = `ws://${host}:${port}`
  opts.onStart?.(url)

  return {
    url,
    port,
    http,
    stop: async () => {
      for (const ws of wss.clients) ws.terminate()
      await new Promise<void>((resolve) => wss.close(() => resolve()))
      await new Promise<void>((resolve) => http.close(() => resolve()))
    },
    roomCount: () => rooms.size,
    peerCountFor: (roomId) => rooms.get(roomId)?.size ?? 0,
    dropPeersIn: (roomId) => {
      const room = rooms.get(roomId)
      if (!room) return 0
      let n = 0
      for (const ws of room) {
        ws.terminate()
        n++
      }
      return n
    },
  }
}

if (import.meta.url.endsWith(process.argv[1] ?? '')) {
  const port = Number(process.env.PORT ?? 8787)
  startRelay({ port, host: '0.0.0.0' })
    .then((r) => console.log(`[relay] listening on ${r.url}`))
    .catch((err) => {
      console.error('[relay] failed to start:', err)
      process.exit(1)
    })
}
