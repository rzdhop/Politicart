// Every circuit's decor, registered at once and statically: for whoever
// builds a whole circuit in one synchronous call and so cannot wait for a
// chunk (the unit tests, through vite.config.js `test.setupFiles`; a Node
// script). The browser never imports this: it would put the five circuits
// back into one download (see index.js).
import { buildBourbon, SURFACES as BOURBON } from './bourbon.js';
import { buildElysee, SURFACES as ELYSEE } from './elysee.js';
import { registerDecor } from './index.js';
import { buildMarseille, SURFACES as MARSEILLE } from './marseille.js';
import { buildMontmartre, SURFACES as MONTMARTRE } from './montmartre.js';
import { buildVersailles, SURFACES as VERSAILLES } from './versailles.js';

registerDecor('elysee', buildElysee, ELYSEE);
registerDecor('bourbon', buildBourbon, BOURBON);
registerDecor('versailles', buildVersailles, VERSAILLES);
registerDecor('montmartre', buildMontmartre, MONTMARTRE);
registerDecor('marseille', buildMarseille, MARSEILLE);
