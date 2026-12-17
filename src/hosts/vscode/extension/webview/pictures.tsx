// Picture attachments of the lead chat's composer: the assistant-ui adapter that reads (and shrinks) a picture, the
// picture's data URL as the image the lead gets, and one picture's preview in the composer.
import { useEffect, useState } from 'react'
import { useAui, useAuiState, type AttachmentAdapter } from '@assistant-ui/react'
import type { ChatImage } from '../../protocol'
import { Icon } from './parts'

const readUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })

/** A picture as a data URL, made smaller (at most 1600px a side, as JPEG) when it is big. */
async function shrink(file: File): Promise<string> {
  const url = await readUrl(file)
  if (file.size <= 1_500_000) return url
  const img = new Image()
  await new Promise<void>((resolve, reject) => ((img.onload = () => resolve()), (img.onerror = () => reject(new Error("couldn't read the picture"))), (img.src = url)))
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(img.naturalWidth * scale)
  canvas.height = Math.round(img.naturalHeight * scale)
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.85)
}

export function imageOf(url: string): ChatImage | undefined {
  const m = /^data:(image\/[\w.+-]+);base64,(.*)$/s.exec(url)
  return m ? { mimeType: m[1]!, data: m[2]! } : undefined
}

export const pictures: AttachmentAdapter = {
  accept: 'image/png,image/jpeg,image/gif,image/webp',
  async add({ file }) {
    return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, type: 'image', name: file.name || 'picture', contentType: file.type, file, status: { type: 'requires-action', reason: 'composer-send' } }
  },
  async send(a) {
    return { ...a, status: { type: 'complete' }, content: [{ type: 'image', image: await shrink(a.file) }] }
  },
  async remove() {},
}

export function Picture() {
  const file = useAuiState(s => s.attachment.file)
  const name = useAuiState(s => s.attachment.name)
  const [src, setSrc] = useState('')
  useEffect(() => void (file ? readUrl(file).then(setSrc, () => undefined) : undefined), [file])
  const aui = useAui()
  return (
    <div className="picture">
      {src ? <img src={src} alt={name} /> : <Icon name="file-media" />}
      <button type="button" className="picture-remove" aria-label={`Remove ${name}`} title="Remove" onClick={() => void aui.attachment().remove()}>
        <Icon name="close" />
      </button>
    </div>
  )
}
