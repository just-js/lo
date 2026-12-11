// a type imported without the `type` keyword: fine for tsc, but stripping leaves the import in place
import { User } from './lib/types.ts'
export const user: User = { id: 1, name: 'x' }
