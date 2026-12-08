'use client'

import { useEffect } from 'react'

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

/** The browser's own validation bubbles follow its language; this gives every form Indonesian messages. */
export function validationMessage(field: Field) {
  const v = field.validity
  if (v.valueMissing) return field instanceof HTMLSelectElement ? 'Pilih salah satu opsi.' : field.type === 'file' ? 'Pilih file terlebih dahulu.' : 'Kolom ini wajib diisi.'
  if (v.typeMismatch) return field.type === 'email' ? 'Masukkan alamat email yang valid, misalnya nama@perusahaan.com.' : field.type === 'url' ? 'Masukkan link yang valid, diawali https://.' : 'Format isian tidak sesuai.'
  if (v.tooShort) return `Minimal ${(field as HTMLInputElement).minLength} karakter.`
  if (v.tooLong) return `Maksimal ${(field as HTMLInputElement).maxLength} karakter.`
  if (v.rangeUnderflow) return `Nilai minimal ${(field as HTMLInputElement).min}.`
  if (v.rangeOverflow) return `Nilai maksimal ${(field as HTMLInputElement).max}.`
  if (v.stepMismatch) return 'Angka tidak sesuai kelipatan yang diizinkan.'
  if (v.badInput) return field.type === 'number' ? 'Masukkan angka.' : 'Isian tidak valid.'
  if (v.patternMismatch) return field.title || 'Format isian tidak sesuai.'
  return ''
}

export default function FormValidation() {
  useEffect(() => {
    const onInvalid = (event: Event) => {
      const field = event.target as Field
      if (!('validity' in field) || field.validity.customError) return
      const message = validationMessage(field)
      if (message) field.setCustomValidity(message)
    }
    // A custom message blocks submission until it is cleared, so clear it on every edit.
    const onInput = (event: Event) => {
      const field = event.target as Field
      if ('setCustomValidity' in field) field.setCustomValidity('')
    }
    document.addEventListener('invalid', onInvalid, true)
    document.addEventListener('input', onInput, true)
    document.addEventListener('change', onInput, true)
    return () => {
      document.removeEventListener('invalid', onInvalid, true)
      document.removeEventListener('input', onInput, true)
      document.removeEventListener('change', onInput, true)
    }
  }, [])
  return null
}
