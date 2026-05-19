const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const { requireActivePlan } = require('../middleware/authMiddleware');
const analyticsController = require('../controllers/analyticsController');

const router = express.Router();

router.use(authMiddleware);
router.use(requireActivePlan);

router.get('/overview', analyticsController.overview);

module.exports = router;
