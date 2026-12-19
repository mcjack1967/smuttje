import { Link } from 'react-router-dom'
import { uid } from '../lib/domain/plan'
import type { BasicShoppingItem } from '../lib/storage/settings'
import { useStore } from '../store'

export function BasicItemsPage() {
  const { t, settings, updateSettings } = useStore()
  const items = settings.basicShoppingItems
  const save = (next: BasicShoppingItem[]) => updateSettings({ basicShoppingItems: next })
  const update = (id: string, patch: Partial<BasicShoppingItem>) =>
    save(items.map((item) => (item.id === id ? { ...item, ...patch } : item)))

  return (
    <div className="page settings">
      <div className="toolbar">
        <Link to="/shopping" className="btn ghost">
          ← {t('back')}
        </Link>
      </div>
      <section className="panel">
        <h2>{t('basicShoppingItems')}</h2>
        <p className="muted">{t('basicShoppingItemsHint')}</p>
        {items.map((item) => (
          <div key={item.id} className="add-row basic-item-row">
            <input
              value={item.name}
              placeholder={t('basicItemName')}
              aria-label={t('basicItemName')}
              onChange={(e) => update(item.id, { name: e.target.value })}
            />
            <input
              type="number"
              min="0"
              step="any"
              value={item.quantity ?? ''}
              placeholder={t('basicItemQuantity')}
              aria-label={t('basicItemQuantity')}
              onChange={(e) => update(item.id, { quantity: e.target.value === '' ? undefined : Number(e.target.value) })}
            />
            <input
              value={item.unit ?? ''}
              placeholder={t('basicItemUnit')}
              aria-label={t('basicItemUnit')}
              onChange={(e) => update(item.id, { unit: e.target.value })}
            />
            <button className="btn danger" onClick={() => save(items.filter((other) => other.id !== item.id))}>
              {t('delete')}
            </button>
          </div>
        ))}
        <button
          className="btn"
          onClick={() => save([...items, { id: uid(), name: '', quantity: 1 }])}
        >
          + {t('addBasicItem')}
        </button>
      </section>
    </div>
  )
}
