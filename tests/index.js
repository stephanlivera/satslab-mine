// Recent Node versions read `node --test tests/` as "run the module tests/",
// so this loads every suite. Plain `node --test` finds the files by itself.
import "./engine.test.mjs";
import "./balance.test.mjs";
import "./daily.test.mjs";
import "./static.test.mjs";
