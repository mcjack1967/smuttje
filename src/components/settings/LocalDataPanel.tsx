import { Capacitor } from '@capacitor/core'
import { useRef, useState } from 'react'
import {
  isBackupDestination,
  isBackupFrequency,
  isLocalBackupFolderPickable,
  normalizeRetention,
} from '../../lib/storage/backup'
import { isDesktop } from '../../lib/sync/desktopAuth'
import { useStore } from '../../store'

interface LocalDataPanelProps {
  onMessage: (message: string) => void
}

export function LocalDataPanel({ onMessage }: LocalDataPanelProps) {
  const {
    t,
    settings,
    updateSettings,
    sync,
    importFiles,
    exportRecipes,
    runBackup,
    pickBackupFolder,
    resetLocal,
  } = useStore()
  const filesRef = useRef<HTMLInputElement>(null)
  const dirRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [localPathInput, setLocalPathInput] = useState(settings.backupLocalPath)
  const [retentionInput, setRetentionInput] = useState(String(settings.backupRetention))

  const working = busy || sync.status === 'syncing'
  const desktop = isDesktop()
  const native = Capacitor.isNativePlatform()
  const canPickFolder = isLocalBackupFolderPickable()

  const onImport = async (files: FileList | null) => {
    if (!files?.length) return
    const n = await importFiles(Array.from(files))
    onMessage(t('imported', { n }))
  }

  const onExport = async () => {
    onMessage('')
    setBusy(true)
    try {
      const { filename, recipeCount } = await exportRecipes()
      onMessage(t('exportedRecipes', { n: recipeCount, file: filename }))
    } catch (e) {
      onMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const onBackupNow = async () => {
    onMessage('')
    setBusy(true)
    try {
      if (desktop && localPathInput.trim() !== settings.backupLocalPath) {
        updateSettings({ backupLocalPath: localPathInput.trim() })
      }
      const res = await runBackup()
      if (res) {
        onMessage(
          res.pruned > 0
            ? t('backupCreatedPruned', { file: res.filename, n: res.pruned })
            : t('backupCreated', { file: res.filename }),
        )
      }
    } catch (e) {
      onMessage(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section className="panel">
        <h2>{t('data')}</h2>
        <p className="muted">{t('importHint')}</p>
        <div className="toolbar">
          <button className="btn" disabled={working} onClick={() => filesRef.current?.click()}>
            {t('importFiles')}
          </button>
          <button className="btn" disabled={working} onClick={() => dirRef.current?.click()}>
            {t('importFolder')}
          </button>
          <button className="btn" disabled={working} onClick={() => void onExport()}>
            {t('exportRecipes')}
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

      <section className="panel">
        <h2>{t('backupTitle')}</h2>
        <p className="muted">{t('backupHint')}</p>

        <label className="field">
          {t('backupFrequency')}
          <select
            disabled={working}
            value={settings.backupFrequency}
            onChange={(e) => {
              if (isBackupFrequency(e.target.value)) updateSettings({ backupFrequency: e.target.value })
            }}
          >
            <option value="off">{t('backupOff')}</option>
            <option value="daily">{t('backupDaily')}</option>
            <option value="weekly">{t('backupWeekly')}</option>
            <option value="monthly">{t('backupMonthly')}</option>
          </select>
        </label>

        <label className="field">
          {t('backupRetention')}
          <input
            type="number"
            min={1}
            max={365}
            disabled={working}
            value={retentionInput}
            onChange={(e) => setRetentionInput(e.target.value)}
            onBlur={() => {
              const normalized = normalizeRetention(retentionInput, settings.backupRetention)
              setRetentionInput(String(normalized))
              if (normalized !== settings.backupRetention) updateSettings({ backupRetention: normalized })
            }}
          />
          <small className="muted">{t('backupRetentionHint')}</small>
        </label>

        <label className="field">
          {t('backupDestination')}
          <select
            disabled={working}
            value={settings.backupDestination}
            onChange={(e) => {
              if (isBackupDestination(e.target.value)) updateSettings({ backupDestination: e.target.value })
            }}
          >
            <option value="local">{t('backupDestLocal')}</option>
            <option value="sync">{t('backupDestSync')}</option>
          </select>
        </label>

        {settings.backupDestination === 'local' ? (
          desktop ? (
            <label className="field">
              {t('backupLocalPath')}
              <div className="add-row">
                <input
                  placeholder={t('backupLocalPathPlaceholder')}
                  disabled={working}
                  value={localPathInput}
                  onChange={(e) => setLocalPathInput(e.target.value)}
                  onBlur={() => {
                    const trimmed = localPathInput.trim()
                    if (trimmed !== settings.backupLocalPath) updateSettings({ backupLocalPath: trimmed })
                  }}
                />
                <button
                  className="btn"
                  type="button"
                  disabled={working}
                  onClick={async () => {
                    const picked = await pickBackupFolder()
                    if (picked) setLocalPathInput(picked)
                  }}
                >
                  {t('backupChooseFolder')}
                </button>
              </div>
            </label>
          ) : native ? (
            <p className="muted">{t('backupLocalNativeHint')}</p>
          ) : (
            <div className="field">
              <small className="muted">
                {settings.backupLocalPath ? t('currentFolder', { name: settings.backupLocalPath }) : t('backupLocalWebHint')}
              </small>
              {canPickFolder && (
                <div className="toolbar">
                  <button
                    className="btn"
                    type="button"
                    disabled={working}
                    onClick={async () => {
                      const picked = await pickBackupFolder()
                      if (picked) setLocalPathInput(picked)
                    }}
                  >
                    {t('backupChooseFolder')}
                  </button>
                </div>
              )}
            </div>
          )
        ) : (
          <p className="muted">{t('backupSyncHint')}</p>
        )}

        <p className="muted">
          {settings.lastBackupAt
            ? t('backupLast', { time: new Date(settings.lastBackupAt).toLocaleString(settings.language) })
            : t('backupNever')}
        </p>

        <div className="toolbar">
          <button className="btn primary" type="button" disabled={working} onClick={() => void onBackupNow()}>
            {t('backupNow')}
          </button>
        </div>
      </section>
    </>
  )
}
