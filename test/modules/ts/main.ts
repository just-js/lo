// imports across directories, type-only imports and exports, generics, as, satisfies, typed class fields
import { greet, Counter, type User } from './lib/util.ts'
const user = { id: 7, name: 'ada' } satisfies User
const counter = new Counter(2)
counter.next()
export const result: string = `${greet(user)} count=${counter.next()}`
