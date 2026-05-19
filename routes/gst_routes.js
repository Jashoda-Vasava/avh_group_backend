const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const { requireActivePlan } = require('../middleware/authMiddleware');
const gstController = require('../controllers/gstController');

const router = express.Router();

router.use(authMiddleware);
router.use(requireActivePlan);

router.get('/summary', gstController.emptySummary);
router.post('/upload', gstController.uploadGstReport);

module.exports = router;
