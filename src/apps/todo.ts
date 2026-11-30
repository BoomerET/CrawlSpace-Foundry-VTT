/**
 * The GM's To Do list (rules/todo.ts): a window opened from the Journal Notes tools, where the GM adds, ticks off and
 * removes notes, and where tasks the system leaves (a race to create for a mob) can be acted on. When the list has
 * something on it, a small reminder shows when the GM logs in; it closes with a click.
 */
import { addTodo, cleanTodos, openTodos, removeTodo, toggleTodo, type TodoEntry } from '../rules/todo'

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api
const SETTING = 'gmTodo'
const t = (key: string, data?: Record<string, unknown>) => (data ? game.i18n.format(`CRAWLSPACE.Todo.${key}`, data) : game.i18n.localize(`CRAWLSPACE.Todo.${key}`))

/** What the list's "Do it" button does for each kind of system task. */
const HANDLERS: Record<string, (entry: TodoEntry) => Promise<boolean | void>> = {}
export const registerTodoHandler = (kind: string, handler: (entry: TodoEntry) => Promise<boolean | void>) => {
  HANDLERS[kind] = handler
}

export const todos = (): TodoEntry[] => cleanTodos(game.settings.get('crawlspace', SETTING))
const save = (list: TodoEntry[]) => game.settings.set('crawlspace', SETTING, list)

/** Add an entry (GM only: the setting is the world's). */
export async function addTodoEntry(entry: { text: string; kind?: string; data?: Record<string, unknown> }) {
  if (!game.user.isGM) return
  await save(addTodo(todos(), { id: foundry.utils.randomID(), ...entry }))
}

export async function removeTodoEntry(id: string) {
  if (game.user.isGM) await save(removeTodo(todos(), id))
}

export class TodoApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS: any = {
    id: 'crawl-todo',
    classes: ['crawlspace', 'crawl-todo'],
    position: { width: 420, height: 'auto' },
    window: { title: 'CRAWLSPACE.Todo.Title', icon: 'fa-solid fa-list-check', resizable: true },
    actions: { toggle: TodoApp.#onToggle, remove: TodoApp.#onRemove, act: TodoApp.#onAct, clearDone: TodoApp.#onClearDone },
  }

  static PARTS = { main: { template: 'systems/crawlspace/templates/apps/todo.hbs' } }

  static open() {
    if (!game.user.isGM) return
    const app = (foundry.applications.instances.get('crawl-todo') as TodoApp | undefined) ?? new TodoApp()
    return app.render({ force: true })
  }

  async _prepareContext() {
    const list = todos()
    return {
      entries: list.map((entry) => ({ ...entry, actionable: !!entry.kind && !!HANDLERS[entry.kind] && !entry.done })),
      anyDone: list.some((entry) => entry.done),
    }
  }

  _onRender(context: any, options: any) {
    super._onRender?.(context, options)
    const input: HTMLInputElement | null = (this.element as HTMLElement).querySelector('input[name="text"]')
    const add = async () => {
      const text = input?.value.trim()
      if (!text) return
      await addTodoEntry({ text })
    }
    input?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return
      event.preventDefault()
      void add()
    })
    this.element.querySelector('[data-add]')?.addEventListener('click', () => void add())
  }

  static async #onToggle(this: TodoApp, _event: Event, target: HTMLElement) {
    const id = target.closest<HTMLElement>('[data-entry]')?.dataset.entry ?? ''
    await save(toggleTodo(todos(), id))
  }

  static async #onRemove(this: TodoApp, _event: Event, target: HTMLElement) {
    await removeTodoEntry(target.closest<HTMLElement>('[data-entry]')?.dataset.entry ?? '')
  }

  /** A system task's button: its handler does it, and a done task leaves the list. */
  static async #onAct(this: TodoApp, _event: Event, target: HTMLElement) {
    const entry = todos().find((item) => item.id === target.closest<HTMLElement>('[data-entry]')?.dataset.entry)
    const handler = entry?.kind ? HANDLERS[entry.kind] : null
    if (entry && handler && (await handler(entry))) await removeTodoEntry(entry.id)
  }

  static async #onClearDone(this: TodoApp) {
    await save(todos().filter((entry) => !entry.done))
  }
}

/** The login reminder: how many things are on the list, Open, and a close button. */
function showReminder() {
  document.getElementById('crawl-todo-reminder')?.remove()
  const count = openTodos(todos()).length
  if (!count) return
  const box = document.createElement('aside')
  box.id = 'crawl-todo-reminder'
  box.className = 'crawlspace'
  box.innerHTML = `<i class="fa-solid fa-list-check"></i><span>${foundry.utils.escapeHTML(t(count === 1 ? 'ReminderOne' : 'Reminder', { count }))}</span>
    <button type="button" data-open>${foundry.utils.escapeHTML(t('Open'))}</button>
    <button type="button" class="icon" data-dismiss aria-label="${foundry.utils.escapeHTML(t('Dismiss'))}" data-tooltip="${foundry.utils.escapeHTML(t('Dismiss'))}"><i class="fa-solid fa-xmark"></i></button>`
  box.querySelector('[data-open]')?.addEventListener('click', () => {
    box.remove()
    TodoApp.open()
  })
  box.querySelector('[data-dismiss]')?.addEventListener('click', () => box.remove())
  document.body.append(box)
}

export function registerTodo() {
  game.settings.register('crawlspace', SETTING, {
    scope: 'world',
    config: false,
    type: Array,
    default: [],
    onChange: () => foundry.applications.instances.get('crawl-todo')?.render(),
  })
  // A To Do button in the Journal Notes tools (GM only).
  Hooks.on('getSceneControlButtons', (controls: any) => {
    const notes = controls.notes
    if (!notes?.tools || !game.user.isGM) return
    notes.tools.crawlTodo = {
      name: 'crawlTodo',
      order: Object.keys(notes.tools).length + 1,
      title: 'CRAWLSPACE.Todo.Title',
      icon: 'fa-solid fa-list-check',
      button: true,
      visible: true,
      onChange: () => TodoApp.open(),
    }
  })
  Hooks.once('ready', () => {
    if (game.user.isGM) showReminder()
  })
}
