/**
 * Minimal test runner for the role-ability-correctness engine suite.
 *
 * Usage: node test.js [--run]
 *
 * Discovers test files matching `*.test.js` in the project root (and a
 * `tests/` directory if present), runs each file, and exits nonzero if any
 * test fails. Designed to run headless via `npm test`.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname);

// Minimal assertion helpers exposed globally to test files.
let currentFailures = [];

global.testContext = {
    describeCount: 0,
    testCount: 0,
    failedCount: 0,
};

global.describe = function describe(name, fn) {
    global.testContext.describeCount++;
    console.log(`\n# ${name}`);
    fn();
};

global.it = function it(name, fn) {
    global.testContext.testCount++;
    try {
        fn();
        console.log(`  ok - ${name}`);
    } catch (err) {
        global.testContext.failedCount++;
        currentFailures.push(`${name}: ${err && err.message}`);
        console.error(`  FAIL - ${name}`);
        console.error(`    ${err && err.stack ? err.stack : err}`);
    }
};

global.assert = Object.assign(
    function assert(value, message) {
        if (!value) {
            throw new Error(message || 'assertion failed');
        }
    },
    {
        equal(actual, expected, message) {
            if (actual !== expected) {
                throw new Error(
                    (message || 'assert.equal failed') +
                        `: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
                );
            }
        },
        deepEqual(actual, expected, message) {
            const a = JSON.stringify(actual);
            const b = JSON.stringify(expected);
            if (a !== b) {
                throw new Error(
                    (message || 'assert.deepEqual failed') +
                        `: expected ${b}, got ${a}`
                );
            }
        },
        notEqual(actual, expected, message) {
            if (actual === expected) {
                throw new Error(
                    (message || 'assert.notEqual failed') +
                        `: expected a value different from ${JSON.stringify(expected)}`
                );
            }
        },
        ok(value, message) {
            if (!value) throw new Error(message || 'assert.ok failed');
        },
    }
);

// Collect test files: tests/*.test.js then *.test.js in root.
const testFiles = [];
const testsDir = path.join(root, 'tests');
if (fs.existsSync(testsDir)) {
    for (const f of fs.readdirSync(testsDir).sort()) {
        if (f.endsWith('.test.js')) testFiles.push(path.join(testsDir, f));
    }
}
for (const f of fs.readdirSync(root).sort()) {
    if (f.endsWith('.test.js')) testFiles.push(path.join(root, f));
}

console.log('=== BOtCT Autohost test runner ===');
console.log(`Found ${testFiles.length} test file(s).`);

for (const file of testFiles) {
    console.log(`\nRunning ${path.relative(root, file)} ...`);
    try {
        require(file);
    } catch (err) {
        global.testContext.failedCount++;
        console.error(`  FAIL - file threw: ${err && err.stack ? err.stack : err}`);
    }
}

console.log('\n=== Summary ===');
console.log(
    `${global.testContext.testCount} test(s), ` +
        `${global.testContext.testCount - global.testContext.failedCount} passed, ` +
        `${global.testContext.failedCount} failed`
);

if (global.testContext.failedCount > 0) {
    process.exitCode = 1;
} else if (testFiles.length === 0) {
    // No tests registered yet — that is a failure so CI catches a broken discovery.
    console.error('No test files found.');
    process.exitCode = 1;
} else {
    process.exitCode = 0;
}
