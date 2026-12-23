'use client'

import { getOrderPhotoUrl, invalidateOrderPhotoUrl } from './order-photo-url'
import { createPhotoThumbs } from './photo-thumbs'

// Twice the width of a board card, so it stays sharp on high-density screens.
const THUMB_WIDTH = 480

async function shrink(photo: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(photo)
  const canvas = document.createElement('canvas')
  try {
    if (bitmap.width <= THUMB_WIDTH) return photo
    canvas.width = THUMB_WIDTH; canvas.height = Math.max(1, Math.round(bitmap.height * THUMB_WIDTH / bitmap.width))
    const context = canvas.getContext('2d')
    if (!context) return photo
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob ?? photo), 'image/webp', 0.8))
  } finally { bitmap.close(); canvas.width = 0; canvas.height = 0 }
}

const thumbs = createPhotoThumbs({
  async load(path) {
    const { url } = await getOrderPhotoUrl(path)
    const response = await fetch(url)
    if (!response.ok) { invalidateOrderPhotoUrl(path); throw new Error('Foto belum dapat dimuat.') }
    return shrink(await response.blob())
  },
  // Only available on https and localhost; without it every visit downloads the photo again.
  storage: () => typeof caches === 'undefined' ? undefined : caches,
  toUrl: photo => URL.createObjectURL(photo),
})
export const getOrderPhotoThumb = thumbs.get
/** Called on logout: a shared computer keeps no photos of the previous account. */
export const clearOrderPhotoThumbs = thumbs.clear
