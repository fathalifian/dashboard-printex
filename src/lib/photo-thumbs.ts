const CACHE_NAME = 'order-photo-thumbs'
const MAX_STORED = 300

type ThumbStorage = Pick<CacheStorage, 'open' | 'delete'>

/**
 * Small copies of order photos, kept on this device. A photo path never gets another picture
 * (a replacement has a new path), so a stored copy never goes stale.
 */
export function createPhotoThumbs({ load, storage, toUrl }: { load: (path: string) => Promise<Blob>; storage: () => ThumbStorage | undefined; toUrl: (photo: Blob) => string }) {
  const urls = new Map<string, Promise<string>>()
  async function read(path: string) {
    const key = `/order-photo-thumbs/${path}`
    // The device store is only a shortcut: private windows or a full disk may refuse it.
    const store = await storage()?.open(CACHE_NAME).catch(() => undefined)
    const stored = await store?.match(key).catch(() => undefined)
    if (stored) return toUrl(await stored.blob())
    const photo = await load(path)
    if (store) void store.put(key, new Response(photo)).then(async () => {
      const keys = await store.keys()
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_STORED)).map(old => store.delete(old)))
    }).catch(() => {})
    return toUrl(photo)
  }
  return {
    get(path: string) {
      const known = urls.get(path)
      if (known) return known
      const url = read(path)
      urls.set(path, url)
      url.catch(() => urls.delete(path))
      return url
    },
    async clear() { urls.clear(); await storage()?.delete(CACHE_NAME).catch(() => false) },
  }
}
