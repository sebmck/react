'use strict';

module.exports = {
  rules: {
    'no-internal-field-names': require('./no-internal-field-names'),
    'no-primitive-constructors': require('./no-primitive-constructors'),
    'warning-args': require('./warning-args'),
    'prod-error-codes': require('./prod-error-codes'),
    'no-production-logging': require('./no-production-logging'),
    'safe-string-coercion': require('./safe-string-coercion'),
  },
};
