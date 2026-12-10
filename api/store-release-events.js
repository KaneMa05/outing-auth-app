'use strict';
module.exports = require('../lib/store-release-events.cjs').createHandler();
module.exports.config = { api: { bodyParser: false } };
