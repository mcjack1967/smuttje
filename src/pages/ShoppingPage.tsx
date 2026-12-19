import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatItem, prettifyUnit, toBaseUnit } from '../lib/domain/ingredients'
import { addBasicShoppingItems, addDays, fromISODate, itemInRange, startOfWeek, toISODate, uid } from '../lib/domain/plan'
import { useStore } from '../store'

export function ShoppingPage() {
  const { shopping, updateShopping, prunePastShopping, t, settings } = useStore()
  const [input, setInput] = useState('')
  const [manualQuantity, setManualQuantity] = useState('')
  const [manualUnit, setManualUnit] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [basicOpen, setBasicOpen] = useState(false)
  const [basicWeek, setBasicWeek] = useState(() =>
    toISODate(startOfWeek(new Date(), settings.weekStartsOn)))
  const [basicSelected, setBasicSelected] = useState<string[]>([])
  const [basicQuantities, setBasicQuantities] = useState<Record<string, string>>({})
  const [basicUnits, setBasicUnits] = useState<Record<string, string>>({})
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
    const parsedQuantity = manualQuantity === '' ? undefined : Number(manualQuantity)
    if (parsedQuantity !== undefined && !Number.isFinite(parsedQuantity)) return
    const base = toBaseUnit(parsedQuantity, manualUnit.trim() || undefined)
    updateShopping((s) => ({
      ...s,
      items: [...s.items, { id: uid(), name, quantity: base.quantity, unit: base.unit, checked: false, sources: [], manual: true }],
    }))
    setInput('')
    setManualQuantity('')
    setManualUnit('')
  }

  const openBasicItems = () => {
    const configured = settings.basicShoppingItems.filter((item) => item.name.trim())
    setBasicSelected(configured.map((item) => item.id))
    setBasicQuantities(Object.fromEntries(configured.map((item) => [item.id, item.quantity?.toString() ?? ''])))
    setBasicUnits(Object.fromEntries(configured.map((item) => [item.id, item.unit ?? ''])))
    setBasicWeek(toISODate(startOfWeek(new Date(), settings.weekStartsOn)))
    setBasicOpen(true)
  }

  const addBasicItems = () => {
    const selections = settings.basicShoppingItems
      .filter((item) => basicSelected.includes(item.id) && item.name.trim())
      .map((item) => ({
        id: item.id,
        name: item.name.trim(),
        quantity: basicQuantities[item.id] === '' ? undefined : Number(basicQuantities[item.id]),
        unit: basicUnits[item.id]?.trim() || undefined,
      }))
      .filter((item) => item.quantity === undefined || Number.isFinite(item.quantity))
    const weekEnd = toISODate(addDays(startOfWeek(fromISODate(basicWeek), settings.weekStartsOn), 6))
    updateShopping((list) => addBasicShoppingItems(list, selections, weekEnd, 'Basic'))
    setBasicOpen(false)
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
        className="add-row basic-item-row"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          value={input}
          placeholder={t('addItem')}
          aria-label={t('basicItemName')}
          onChange={(e) => setInput(e.target.value)}
        />
        <input
          type="number"
          min="0"
          step="any"
          value={manualQuantity}
          placeholder={t('basicItemQuantity')}
          aria-label={t('basicItemQuantity')}
          onChange={(e) => setManualQuantity(e.target.value)}
        />
        <input
          value={manualUnit}
          placeholder={t('basicItemUnit')}
          aria-label={t('basicItemUnit')}
          onChange={(e) => setManualUnit(e.target.value)}
        />
        <button className="btn primary" type="submit">
          {t('add')}
        </button>
      </form>
      <div className="toolbar">
        <button className="btn" onClick={openBasicItems}>{t('addBasicItems')}</button>
        <Link to="/shopping/basic" className="btn ghost">{t('editBasicItems')}</Link>
      </div>

      {basicOpen && (
        <div className="modal-backdrop" onClick={() => setBasicOpen(false)}>
          <form
            className="modal basic-items-modal"
            role="dialog"
            aria-modal="true"
            aria-label={t('basicItemsTitle')}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => { if (event.key === 'Escape') setBasicOpen(false) }}
            onSubmit={(event) => { event.preventDefault(); addBasicItems() }}
          >
            <div className="modal-header"><h2>{t('basicItemsTitle')}</h2></div>
            <p className="muted">{t('basicItemsHint')}</p>
            <label className="field">
              {t('selectedWeek')}
              <input type="date" value={basicWeek} onChange={(e) => setBasicWeek(e.target.value)} />
            </label>
            {settings.basicShoppingItems.filter((item) => item.name.trim()).map((item) => (
              <div key={item.id} className="basic-item-choice">
                <label>
                  <input
                    type="checkbox"
                    checked={basicSelected.includes(item.id)}
                    onChange={(event) => setBasicSelected((selected) =>
                      event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))}
                  />
                  <span>{item.name}</span>
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={basicQuantities[item.id] ?? ''}
                  aria-label={t('basicItemQuantity')}
                  onChange={(event) => setBasicQuantities((values) => ({ ...values, [item.id]: event.target.value }))}
                />
                <input
                  value={basicUnits[item.id] ?? ''}
                  aria-label={t('basicItemUnit')}
                  onChange={(event) => setBasicUnits((values) => ({ ...values, [item.id]: event.target.value }))}
                />
              </div>
            ))}
            {settings.basicShoppingItems.filter((item) => item.name.trim()).length === 0 && (
              <p className="empty muted">{t('basicItemsEmpty')}</p>
            )}
            <div className="toolbar">
              <button type="submit" className="btn primary" disabled={basicSelected.length === 0}>{t('add')}</button>
              <button type="button" className="btn" onClick={() => setBasicOpen(false)}>{t('cancel')}</button>
            </div>
          </form>
        </div>
      )}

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
