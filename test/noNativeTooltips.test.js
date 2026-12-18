const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// A `title` attribute shows a native tooltip, which macOS draws in a separate
// window of its own. Content protection covers only the BrowserWindows, so the
// tooltip shows up in a screen share while the Glass window under it doesn't
// (checked with ScreenCaptureKit on macOS 27). Use aria-label instead.
const UI_DIR = path.join(__dirname, '../src/ui');
const SKIP = new Set([path.join(UI_DIR, 'assets')]);
// " title=" as an attribute; ".title=" (a Lit property) and <title> don't match.
const TITLE_ATTRIBUTE = /\stitle\s*=\s*["'$]/;

function* uiFiles(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (SKIP.has(full)) continue;
        if (entry.isDirectory()) yield* uiFiles(full);
        else if (/\.(js|html)$/.test(entry.name)) yield full;
    }
}

test('Glass windows use no native tooltips (title attributes)', () => {
    const found = [];
    for (const file of uiFiles(UI_DIR)) {
        fs.readFileSync(file, 'utf8')
            .split('\n')
            .forEach((line, i) => {
                if (TITLE_ATTRIBUTE.test(line)) found.push(`${path.relative(UI_DIR, file)}:${i + 1}: ${line.trim()}`);
            });
    }
    assert.deepEqual(found, []);
});
