import type { User } from './types.ts'
import { type Id, VERSION } from './types.ts'
export type { User }
export function greet<T extends User>(user: T, id: Id = user.id): string {
  const label = `${user.name}#${id}` as string
  return `${label} (v${VERSION})`
}
export class Counter {
  private count: number = 0
  readonly step: number
  constructor (step: number) { this.step = step }
  next (): number { return (this.count += this.step) }
}
