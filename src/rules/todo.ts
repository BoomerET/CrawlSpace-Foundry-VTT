/**
 * The GM's To Do list: notes the GM adds, and tasks the system leaves (a race to create for a mob a Changeling
 * touched). Kept in a world setting; these helpers change a copy of the list.
 */

export type TodoEntry = {
  id: string
  text: string
  done: boolean
  /** In-game note kinds the list can act on: "race" reopens the race prompt for the mob. */
  kind?: string
  data?: Record<string, unknown>
  created: number
}

export const cleanTodos = (value: unknown): TodoEntry[] =>
  (Array.isArray(value) ? value : [])
    .filter((entry) => entry && typeof entry === 'object' && String(entry.id ?? '') && String(entry.text ?? '').trim())
    .map((entry) => ({ ...entry, id: String(entry.id), text: String(entry.text).trim(), done: !!entry.done, created: Number(entry.created) || 0 }))

export const addTodo = (list: TodoEntry[], entry: Omit<TodoEntry, 'done' | 'created'> & Partial<TodoEntry>, now = Date.now()): TodoEntry[] =>
  String(entry.text ?? '').trim() ? [...list, { done: false, created: now, ...entry, text: String(entry.text).trim() }] : list

export const removeTodo = (list: TodoEntry[], id: string) => list.filter((entry) => entry.id !== id)

export const toggleTodo = (list: TodoEntry[], id: string) => list.map((entry) => (entry.id === id ? { ...entry, done: !entry.done } : entry))

/** Entries still to do: what the login reminder counts. */
export const openTodos = (list: TodoEntry[]) => list.filter((entry) => !entry.done)

/** Whether a task of this kind for the same thing is already on the list (one entry per mob). */
export const hasTodo = (list: TodoEntry[], kind: string, key: string) => list.some((entry) => entry.kind === kind && entry.data?.key === key && !entry.done)
