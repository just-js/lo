// lo on win: makes lo.core (Core) the win type. Add this file to tsconfig "files"
// (or "types": ["@beardsoft/lo-types/win"]) for a program that only runs on win.
/// <reference path="../globals.d.ts" />
interface LoPlatform { os: 'win' }
