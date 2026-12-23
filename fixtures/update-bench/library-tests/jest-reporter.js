'use strict';

const fs = require('fs');

// Writes what library-tests.js reads. Jest's --json can't write an error that contains
// itself, and then there's no result at all.
module.exports = class {
  onRunComplete(contexts, {testResults}) {
    const files = testResults.map(file => ({
      name: file.testFilePath,
      status: file.testExecError ? 'failed' : 'passed',
      message: file.failureMessage,
      assertionResults: file.testResults.map(test => ({
        fullName: test.fullName,
        status: test.status,
        duration: test.duration,
        failureMessages: test.failureMessages.map(String),
      })),
    }));
    fs.writeFileSync('/tmp/result.json', JSON.stringify({testResults: files}));
  }
};
