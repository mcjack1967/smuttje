import { useEffect, useState } from 'react'
import { formatItem, prettifyUnit } from '../lib/ingredients'
import { fromISODate, itemInRange, uid } from '../lib/plan'
import { useStore } from '../store'

export function ShoppingPage() {
  const { shopping, updateShopping, generateShopping, prunePastShopping, t, settings } = useStore()
  const [input, setInput] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const decimal = settings.language === 'de' ? ',' : '.'
  const fmtDate = (s: string) =>
    fromISODate(s).toLocaleDateString(settings.language, { weekday: 'short', day: '2-digit', month: '2-digit' })

  useEffect(() => prunePastShopping(), [shopping, prunePastShopping])

  const toggle = (id: string) =>
    updateShopping((s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, checked: !i.checked } : i)) }))
  const remove = (id: string) => updateShopping((s) => ({ ...s, items: s.items.filter((i) => i.id !== id) }))
  const add = () => {
    const name = input.trim()
    if (!name) return
    updateShopping((s) => ({ ...s, items: [...s.items, { id: uid(), name, checked: false, sources: [], manual: true }] }))
    setInput('')
  }

  const filtered = !!(from || to)
  const visible = shopping.items
    .map((item) => ({ item, ...itemInRange(item, from, to) }))
    .filter((v) => !filtered || v.item.sources.length === 0 || v.sources.length > 0)
  const open = visible.filter((v) => !v.item.checked)
  const done = visible.filter((v) => v.item.checked)

  const row = ({ item: i, quantity, sources }: (typeof visible)[number]) => (
    <li key={i.id} className={i.checked ? 'checked' : ''}>
      <label>
        <input type="checkbox" checked={i.checked} onChange={() => toggle(i.id)} />
        <span>
          {formatItem(prettifyUnit({ ...i, quantity }), decimal)}
          {sources.length > 0 && (
            <small>{sources.map((s) => (s.date ? `${s.recipe} (${fmtDate(s.date)})` : s.recipe)).join(', ')}</small>
          )}
        </span>
      </label>
      <button className="icon-btn" onClick={() => remove(i.id)} aria-label={t('delete')}>
        ✕
      </button>
    </li>
  )

  return (
    <div className="page shopping">
      <form
        className="add-row"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input value={input} placeholder={t('addItem')} onChange={(e) => setInput(e.target.value)} />
        <button className="btn primary" type="submit">
          {t('add')}
        </button>
      </form>

      <div className="toolbar shopping-filter">
        <label>
          {t('filterFrom')}
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          {t('filterTo')}
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        {filtered && (
          <button
            className="icon-btn"
            onClick={() => {
              setFrom('')
              setTo('')
            }}
            aria-label={t('resetFilter')}
            title={t('resetFilter')}
          >
            ✕
          </button>
        )}
        <div className="spacer" />
        <button className="btn ghost" onClick={() => generateShopping()}>
          {t('regenerate')}
        </button>
      </div>

      {visible.length === 0 && <p className="empty muted">{t('shoppingEmpty')}</p>}
      <ul className="shopping-list">{open.map(row)}</ul>
      {done.length > 0 && (
        <>
          <h3 className="muted">{t('done')}</h3>
          <ul className="shopping-list">{done.map(row)}</ul>
        </>
      )}

      {shopping.items.length > 0 && (
        <div className="toolbar">
          <button
            className="btn"
            disabled={done.length === 0}
            onClick={() => {
              const ids = new Set(done.map((v) => v.item.id))
              updateShopping((s) => ({ ...s, items: s.items.filter((i) => !ids.has(i.id)) }))
            }}
          >
            {t('clearChecked')}
          </button>
          <button
            className="btn danger"
            onClick={() => confirm(t('confirmClearAll')) && updateShopping(() => ({ items: [], addedEntries: [] }))}
          >
            {t('clearAll')}
          </button>
        </div>
      )}
    </div>
  )
}
