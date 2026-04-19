export interface DocumentStorage {
  save(docId: string, bytes: Uint8Array): Promise<void>
  load(docId: string): Promise<Uint8Array | null>
  list(): Promise<string[]>
}
