import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, X } from 'lucide-react'
import { cn } from '@/lib/utils'

const ACCEPT = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 5 * 1024 * 1024

interface Props {
  id: string
  files: File[]
  onChange: (files: File[]) => void
  max: number
  label: string
}

export function FileDropzone({ id, files, onChange, max, label }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string>()
  const [drag, setDrag] = useState(false)
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
  useEffect(() => () => previews.forEach(URL.revokeObjectURL), [previews])

  const add = (incoming: FileList | File[]) => {
    const next = [...files]
    let err: string | undefined
    for (const f of Array.from(incoming)) {
      if (!ACCEPT.includes(f.type)) { err = `${f.name}: only JPG, PNG or WebP images are allowed`; continue }
      if (f.size > MAX_BYTES) { err = `${f.name}: file is larger than 5 MB`; continue }
      if (next.length >= max) { err = `You can add up to ${max} file${max > 1 ? 's' : ''}`; break }
      next.push(f)
    }
    setError(err)
    onChange(next)
    if (inputRef.current) inputRef.current.value = ''
  }

  return (
    <div>
      <button type="button" id={id} aria-label={label}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files) }}
        className={cn('flex w-full cursor-pointer flex-col items-center gap-1 rounded-xl border border-dashed border-border bg-surface-2/40 px-4 py-5 text-sm text-muted transition hover:border-brand-blue/60', drag && 'border-brand-cyan bg-brand-cyan/5')}>
        <ImagePlus className="h-5 w-5 text-brand-cyan" />
        <span>Click to upload or drag & drop</span>
        <span className="text-xs">JPG, PNG or WebP · max 5 MB{max > 1 ? ` · up to ${max} files` : ''}</span>
      </button>
      <input ref={inputRef} type="file" accept={ACCEPT.join(',')} multiple={max > 1} hidden onChange={(e) => e.target.files && add(e.target.files)} />
      {error && <p role="alert" className="mt-1.5 text-xs text-danger">{error}</p>}
      {files.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="relative">
              <img src={previews[i]} alt={f.name} className="h-16 w-16 rounded-lg border border-border object-cover" />
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(files.filter((_, j) => j !== i))}
                className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-danger text-white cursor-pointer"><X className="h-3 w-3" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
