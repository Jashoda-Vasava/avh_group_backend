const express = require('express');
const authMiddleware = require('../middleware/authMiddleware');
const { requireActivePlan } = require('../middleware/authMiddleware');
const orderController = require('../controllers/orderController');

const router = express.Router();

router.use(authMiddleware);
router.use(requireActivePlan);

router.get('/', orderController.listOrders);
router.post('/bulk-upload', orderController.bulkUploadOrders);
router.post('/payment-upload', orderController.bulkUploadPayments);
router.post('/pdf-preview', orderController.previewPdfOrders);
router.post('/pdf-import', orderController.importPdfOrders);
router.delete('/month', orderController.deleteOrdersByMonth);
router.patch('/:id/approve-claim', orderController.approveClaim);

module.exports = router;
