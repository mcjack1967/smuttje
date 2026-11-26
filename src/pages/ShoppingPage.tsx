import { useState } from 'react'
import { formatItem } from '../lib/ingredients'
import { fromISODate, uid, type ShoppingItem } from '../lib/plan'
import { useStore } from '../store'

export function ShoppingPage() {
  const { shopping, updateShopping, generateShopping, t, settings } = useStore()
  const [input, setInput] = useState('')
  const decimal = settings.language === 'de' ? ',' : '.'
  const fmtDate = (s: string) => fromISODate(s).toLocaleDateString(settings.language, { day: '2-digit', month: '2-digit' })

  const toggle = (id: string) =>
    updateShopping((s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, checked: !i.checked } : i)) }))
  const remove = (id: string) => updateShopping((s) => ({ ...s, items: s.items.filter((i) => i.id !== id) }))
  const add = () => {
    const name = input.trim()
    if (!name) return
    updateShopping((s) => ({ ...s, items: [...s.items, { id: uid(), name, checked: false, sources: [], manual: true }] }))
    setInput('')
  }

  const open = shopping.items.filter((i) => !i.checked)
  const done = shopping.items.filter((i) => i.checked)

  const row = (i: ShoppingItem) => (
    <li key={i.id} className={i.checked ? 'checked' : ''}>
      <label>
        <input type="checkbox" checked={i.checked} onChange={() => toggle(i.id)} />
        <span>
          {formatItem(i, decimal)}
          {i.sources.length > 0 && <small>{i.sources.join(', ')}</small>}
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

      {shopping.from && shopping.to && (
        <div className="toolbar">
          <small className="muted">{t('shoppingRange', { from: fmtDate(shopping.from), to: fmtDate(shopping.to) })}</small>
          <div className="spacer" />
          <button className="btn ghost" onClick={() => generateShopping(shopping.from!, shopping.to!)}>
            {t('regenerate')}
          </button>
        </div>
      )}

      {shopping.items.length === 0 && <p className="empty muted">{t('shoppingEmpty')}</p>}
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
            onClick={() => updateShopping((s) => ({ ...s, items: s.items.filter((i) => !i.checked) }))}
          >
            {t('clearChecked')}
          </button>
          <button
            className="btn danger"
            onClick={() => confirm(t('confirmClearAll')) && updateShopping(() => ({ items: [] }))}
          >
            {t('clearAll')}
          </button>
        </div>
      )}
    </div>
  )
}
