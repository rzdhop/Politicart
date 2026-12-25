// The one door to three.js for the engine (client and headless server alike).
//
// r152+ converts every `new Color(hex)` from sRGB to linear unless colour
// management is switched off, and it has to be off before the first module
// level Color is built: so every engine module imports THREE from here.
// Compatibility mode (docs/PLAN.md 3.4, step 2): the race keeps r128's look;
// the stage does its own conversions (stagelook.js linear()).
import { ColorManagement } from 'three';

ColorManagement.enabled = false;

export * from 'three';
