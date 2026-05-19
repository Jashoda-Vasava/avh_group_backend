const express                = require('express');
const adminResourceController = require('../controllers/adminResourceController');
const authMiddleware = require('../middleware/authMiddleware');

const router = express.Router();

router.use(authMiddleware);
router.get('/stats', adminResourceController.stats);
router.get('/users', adminResourceController.users);
router.delete('/users/:id', adminResourceController.deleteUser);
router.get('/contacts', adminResourceController.contacts);
router.put('/contacts/:id/status', adminResourceController.updateContactLead);
router.get('/plan-purchases', adminResourceController.planPurchases);
router.get('/billing-download', adminResourceController.billingCsv);
router.get('/billing-pdf', adminResourceController.billingPdf);
router.get('/dashboard', adminResourceController.dashboard);
router.post('/automation/start', adminResourceController.startAutomation);
router.get('/blogs', adminResourceController.blogs);
router.post('/blogs', adminResourceController.saveBlog);
router.get('/blogs/:id', adminResourceController.getBlog);
router.put('/blogs/:id', adminResourceController.saveBlog);
router.delete('/blogs/:id', adminResourceController.deleteBlog);

// GET    /api/admin/:resource          → list with search + pagination
// POST   /api/admin/:resource/create   → create
// GET    /api/admin/:resource/:id      → get one
// PUT    /api/admin/:resource/:id      → update
// DELETE /api/admin/:resource/:id      → delete
//
// Supported resources: state, city, platform

router.get('/:resource',              adminResourceController.listResources);
router.post('/:resource/create',      adminResourceController.createResource);
router.get('/:resource/:id',          adminResourceController.getResource);
router.put('/:resource/:id',          adminResourceController.updateResource);
router.delete('/:resource/:id',       adminResourceController.deleteResource);

module.exports = router;
