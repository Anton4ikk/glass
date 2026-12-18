// The Ask prompt asks for the bare key answers ("4 · Христофор Колумб") on the
// first line, shown in large type above the rest. Models often skip the blank
// line after it, so the line is split off here rather than left to markdown.
// No imports: test/keyAnswer.test.js evaluates this file as plain source.

// Longer than this, the first line is a sentence rather than a key answer.
export const KEY_ANSWER_MAX_LENGTH = 60;

// A first line that starts a code block, heading, list, quote or table is
// part of the body.
const BODY_START = /^(`|#|[-*+>|]\s|\d+[.)]\s)/;

/**
 * Splits an answer (complete or still streaming) into the key answer line and
 * the markdown body. key is '' when the first line is not a key answer.
 */
export function splitKeyAnswer(text) {
    const answer = (text || '').replace(/^\s+/, '');
    const newline = answer.indexOf('\n');
    const firstLine = (newline === -1 ? answer : answer.slice(0, newline)).trim();
    if (!firstLine || firstLine.length > KEY_ANSWER_MAX_LENGTH || BODY_START.test(firstLine)) {
        return { key: '', body: answer };
    }
    return {
        // Shown as plain text: drop the emphasis markers a model may add.
        key: firstLine.replace(/\*\*|__|\*|`/g, '').trim(),
        body: newline === -1 ? '' : answer.slice(newline + 1).replace(/^\s+/, ''),
    };
}
