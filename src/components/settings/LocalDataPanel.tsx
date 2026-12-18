import { useRef } from 'react'
import { useStore } from '../../store'

interface LocalDataPanelProps {
  onMessage: (message: string) => void
}

export function LocalDataPanel({ onMessage }: LocalDataPanelProps) {
  const { t, sync, importFiles, resetLocal } = useStore()
  const filesRef = useRef<HTMLInputElement>(null)
  const dirRef = useRef<HTMLInputElement>(null)
  const working = sync.status === 'syncing'

  const onImport = async (files: FileList | null) => {
    if (!files?.length) return
    const n = await importFiles(Array.from(files))
    onMessage(t('imported', { n }))
  }

  return (
    <section className="panel">
      <h2>{t('data')}</h2>
      <p className="muted">{t('importHint')}</p>
      <div className="toolbar">
        <button className="btn" onClick={() => filesRef.current?.click()}>
          {t('importFiles')}
        </button>
        <button className="btn" onClick={() => dirRef.current?.click()}>
          {t('importFolder')}
        </button>
        <button className="btn danger" disabled={working} onClick={() => confirm(t('confirmReset')) && void resetLocal()}>
          {t('resetLocal')}
        </button>
      </div>
      <input ref={filesRef} type="file" multiple accept=".md,text/markdown,image/*" hidden onChange={(e) => void onImport(e.target.files)} />
      <input
        ref={(el) => {
          dirRef.current = el
          el?.setAttribute('webkitdirectory', '')
        }}
        type="file"
        multiple
        hidden
        onChange={(e) => void onImport(e.target.files)}
      />
    </section>
  )
}
