// lo on linux: makes lo.core (Core) the linux type. Add this file to tsconfig "files"
// (or "types": ["@beardsoft/lo-types/linux"]) for a program that only runs on linux.
/// <reference path="../globals.d.ts" />
interface LoPlatform { os: 'linux' }
