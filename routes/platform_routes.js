const express = require('express');
const platformController = require('../controllers/platformController');

const router = express.Router();

router.get('/', platformController.listPlatforms);

module.exports = router;
