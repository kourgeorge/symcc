// The composer's slash popover: the chat's commands, symcc's commands and the skills, grouped and searchable.
import { ComposerPrimitive, type DirectiveFormatter, type TriggerAdapter, type TriggerItem } from '@assistant-ui/react'
import type { SlashItem } from '../../protocol'

const GROUP: Record<SlashItem['kind'], string> = { chat: 'This chat', symcc: 'symcc', skill: 'Skills' }
const ORDER: SlashItem['kind'][] = ['chat', 'symcc', 'skill']

export const formatter: DirectiveFormatter = {
  serialize: item => (item.type === 'chat' ? '' : `/${item.id}`),
  parse: text => [{ kind: 'text', text }],
}

export function slashAdapter(items: readonly SlashItem[]): TriggerAdapter {
  const all: TriggerItem[] = [...items]
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
    .map(c => ({ id: c.name, type: c.kind, label: `/${c.name}`, description: c.description, metadata: { ...(c.hint ? { hint: c.hint } : {}), ...(c.scope ? { scope: c.scope } : {}) } }))
  return {
    categories: () => [],
    categoryItems: () => [],
    search: query => {
      const q = query.toLowerCase()
      if (!q) return all
      const starts = all.filter(i => i.id.toLowerCase().startsWith(q))
      const has = all.filter(i => !starts.includes(i) && (i.id.toLowerCase().includes(q) || i.description?.toLowerCase().includes(q)))
      return [...starts, ...has]
    },
  }
}

export function SlashList({ items }: { items: readonly TriggerItem[] }) {
  if (!items.length) return <p className="menu-none">No command or skill by that name.</p>
  return (
    <>
      {items.map((it, i) => (
        <div key={it.id} className="slash-row">
          {(i === 0 || items[i - 1]!.type !== it.type) && <p className="menu-group">{GROUP[it.type as SlashItem['kind']] ?? it.type}</p>}
          <ComposerPrimitive.TriggerPopoverItem item={it} index={i} className="slash-item" title={it.description}>
            <code>{it.label}</code>
            {typeof it.metadata?.hint === 'string' && <span className="slash-hint">{it.metadata.hint}</span>}
            <span className="slash-what">{it.description}</span>
            {it.metadata?.scope === 'user' && <span className="slash-scope">yours</span>}
          </ComposerPrimitive.TriggerPopoverItem>
        </div>
      ))}
    </>
  )
}
