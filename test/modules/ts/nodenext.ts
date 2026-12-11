// TypeScript's NodeNext convention: the source file imported under its output name
import { greet } from './lib/util.js'
export const result: string = greet({ id: 3, name: 'bob' })
