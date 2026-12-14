// lo on mac: makes lo.core (Core) the mac type. Add this file to tsconfig "files"
// (or "types": ["@beardsoft/lo-types/mac"]) for a program that only runs on mac.
/// <reference path="../globals.d.ts" />
interface LoPlatform { os: 'mac' }
