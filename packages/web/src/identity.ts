import type { PeerId, UserInfo } from '@scratch/core'

const PEER_KEY = 'scratch.peerId'
const NAME_KEY = 'scratch.userName'
const COLOR_KEY = 'scratch.userColor'

export function loadOrCreatePeerId(): PeerId {
  const existing = localStorage.getItem(PEER_KEY)
  if (existing) return existing
  const id = crypto.randomUUID()
  localStorage.setItem(PEER_KEY, id)
  return id
}

export function loadUserInfo(peerId: PeerId): Partial<UserInfo> {
  return {
    name: localStorage.getItem(NAME_KEY) ?? undefined,
    color: localStorage.getItem(COLOR_KEY) ?? colorFromPeerId(peerId),
  }
}

export function persistUserName(name: string): void {
  localStorage.setItem(NAME_KEY, name)
}

export function persistUserColor(color: string): void {
  localStorage.setItem(COLOR_KEY, color)
}

export function colorFromPeerId(peerId: PeerId): string {
  let hash = 0
  for (let i = 0; i < peerId.length; i++) {
    hash = (hash * 31 + peerId.charCodeAt(i)) & 0xffffff
  }
  return `#${hash.toString(16).padStart(6, '0')}`
}
