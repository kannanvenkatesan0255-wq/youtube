/**
 * Premium Courses Routes (/api/courses)
 */
const { Router } = require('express');
const { requireAuth, optionalAuthenticate } = require('../middleware/auth.middleware');
const {
  listCourses,
  getCourseDetail,
  createCourse
} = require('../controllers/course.controller');

const router = Router();

router.get('/', optionalAuthenticate, listCourses);
router.get('/:courseId', optionalAuthenticate, getCourseDetail);
router.post('/', requireAuth, createCourse);

module.exports = router;
