// src/ui/ask/keyAnswer.js is browser ESM with no imports: evaluated from source.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'ui', 'ask', 'keyAnswer.js'), 'utf8');
const { splitKeyAnswer } = new Function(`${source.replace(/^export /gm, '')}\nreturn { splitKeyAnswer };`)();

test('splits the key answer line from the body', () => {
    assert.deepEqual(splitKeyAnswer('4 · Христофор Колумб\n\nЧетыре, а Америку открыл Колумб.'), {
        key: '4 · Христофор Колумб',
        body: 'Четыре, а Америку открыл Колумб.',
    });
});

test('works without a blank line after the key answer', () => {
    assert.deepEqual(splitKeyAnswer('O(log n)\nЯ бы сказал так: на каждом шаге отсекаем половину.'), {
        key: 'O(log n)',
        body: 'Я бы сказал так: на каждом шаге отсекаем половину.',
    });
});

test('drops emphasis markers from the key answer', () => {
    assert.equal(splitKeyAnswer('**4** · **Колумб**\nТекст').key, '4 · Колумб');
});

test('a long first sentence, code, a list or a heading stays in the body', () => {
    const sentence = 'Я не уверен, что понял вопрос, но скорее всего речь шла о сложности поиска.';
    for (const text of [sentence, '```js\nconst a = 1;\n```', '- пункт\n- ещё', '## Заголовок\nТекст', '1. Первый шаг']) {
        assert.deepEqual(splitKeyAnswer(text), { key: '', body: text });
    }
});

test('a streaming answer shows its first line as the key answer while it is short', () => {
    assert.deepEqual(splitKeyAnswer('4 · Хрис'), { key: '4 · Хрис', body: '' });
    assert.deepEqual(splitKeyAnswer(''), { key: '', body: '' });
});
