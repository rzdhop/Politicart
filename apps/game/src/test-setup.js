// What every unit test starts with (vite.config.js test.setupFiles): every
// circuit's decor, registered (engine/decor/all.js). The browser fetches a
// circuit's decor on demand; a test builds a whole circuit in one synchronous
// call and cannot wait for it.
//
// The race engine behind its gate (engine/racegate.js) is NOT loaded here: a
// module imported by a setup file is cached before a test file's vi.mock can
// replace it, and the UI tests mock race.js. The two test files that drive
// the store (ui/App.test.tsx, ui/Lobby.test.tsx) load it themselves, after
// their mocks, with `beforeAll(() => loadRace())`.
import './engine/decor/all.js';
